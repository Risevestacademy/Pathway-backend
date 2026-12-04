import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { randomBytes } from 'node:crypto';
import { EnvironmentVariables } from '../config';
import { NotificationService } from '../notifications';
import { PrismaService } from '../prisma';
import { hashToken } from '../auth/utils/hashToken';
import { DataExportBuilder } from '../users/data-export.builder';

const TOKEN_BYTES = 32;
const CLAIM_LIMIT = 10;

@Injectable()
export class ExportBuilderJob {
  private readonly logger = new Logger(ExportBuilderJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly builder: DataExportBuilder,
    private readonly notifications: NotificationService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  @Cron(process.env.DATA_EXPORT_BUILD_CRON ?? '*/1 * * * *', {
    waitForCompletion: true,
  })
  async tick(): Promise<void> {
    await this.runOnce();
  }

  /** Public for e2e — the test calls this directly instead of waiting on cron. */
  async runOnce(): Promise<void> {
    const pending = await this.prisma.dataExport.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: CLAIM_LIMIT,
      select: { id: true },
    });

    for (const { id } of pending) {
      await this.processOne(id);
    }
  }

  private async processOne(exportId: string): Promise<void> {
    const maxAttempts = this.config.get('DATA_EXPORT_MAX_ATTEMPTS', {
      infer: true,
    });

    // Atomic claim: only one worker across all instances can win this.
    const claimed = await this.prisma.dataExport.updateMany({
      where: { id: exportId, status: 'PENDING', attempts: { lt: maxAttempts } },
      data: { status: 'BUILDING', attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;

    const row = await this.prisma.dataExport.findUnique({
      where: { id: exportId },
      select: {
        id: true,
        userId: true,
        requestId: true,
        file: true,
        tokenHash: true,
        expiresAt: true,
      },
    });
    if (!row) return;

    // Retry path: build already done on a previous tick, only the send failed.
    // Reuse the stored file and token so the link from the first attempt stays
    // valid; only send again.
    if (row.file && row.tokenHash && row.expiresAt) {
      await this.sendAndFinalise({
        id: row.id,
        userId: row.userId,
        requestId: row.requestId,
        tokenHash: row.tokenHash,
        expiresAt: row.expiresAt,
      });
      return;
    }

    let file: Buffer;
    try {
      const payload = await this.builder.build(row.userId);
      file = Buffer.from(JSON.stringify(payload), 'utf8');
    } catch (err) {
      await this.prisma.dataExport.update({
        where: { id: exportId },
        data: { status: 'FAILED' },
      });
      this.logger.error(
        {
          exportId,
          userId: row.userId,
          reason: 'BUILD_ERROR',
          error: this.describeError(err),
        },
        'Data export build failed',
      );
      return;
    }

    // Generate the raw token here, store ONLY its hash. The raw token lives
    // only inside the email and is never persisted.
    const rawToken = randomBytes(TOKEN_BYTES).toString('hex');
    const ttlMinutes = this.config.get('DATA_EXPORT_TOKEN_TTL_MINUTES', {
      infer: true,
    });
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    await this.prisma.dataExport.update({
      where: { id: exportId },
      data: {
        tokenHash: hashToken(rawToken),
        expiresAt,
        file: new Uint8Array(file),
      },
    });

    await this.sendAndFinalise(
      { ...row, tokenHash: hashToken(rawToken), expiresAt },
      rawToken,
    );
  }

  private async sendAndFinalise(
    row: {
      id: string;
      userId: string;
      requestId: string;
      tokenHash: string;
      expiresAt: Date;
    },
    rawToken?: string,
  ): Promise<void> {
    const ttlMinutes = this.config.get('DATA_EXPORT_TOKEN_TTL_MINUTES', {
      infer: true,
    });

    try {
      const recipient = await this.prisma.user.findUniqueOrThrow({
        where: { id: row.userId },
        select: { email: true },
      });

      // On a retry we don't have the raw token any more (only its hash was
      // kept), so a retry regenerates the token + expiry and overwrites them.
      // The user simply receives a new link; the previous one is invalidated.
      let tokenToSend = rawToken;
      let expiresAt = row.expiresAt;
      if (!tokenToSend) {
        tokenToSend = randomBytes(TOKEN_BYTES).toString('hex');
        expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
        await this.prisma.dataExport.update({
          where: { id: row.id },
          data: { tokenHash: hashToken(tokenToSend), expiresAt },
        });
      }

      const downloadBase = this.config.get('DATA_EXPORT_DOWNLOAD_URL', {
        infer: true,
      });
      const downloadUrl = `${downloadBase}?token=${tokenToSend}`;

      await this.notifications.send(recipient.email, 'data-export-ready', {
        downloadUrl,
        expiresInMinutes: ttlMinutes,
        expiresInDays: Math.round(ttlMinutes / (60 * 24)),
      });
    } catch (err) {
      const current = await this.prisma.dataExport.findUniqueOrThrow({
        where: { id: row.id },
        select: { attempts: true },
      });
      const maxAttempts = this.config.get('DATA_EXPORT_MAX_ATTEMPTS', {
        infer: true,
      });

      if (current.attempts >= maxAttempts) {
        await this.prisma.dataExport.update({
          where: { id: row.id },
          data: { status: 'FAILED' },
        });
        this.logger.warn(
          {
            exportId: row.id,
            userId: row.userId,
            reason: 'SEND_ERROR',
            error: this.describeError(err),
          },
          'Data export send failed permanently',
        );
      } else {
        await this.prisma.dataExport.update({
          where: { id: row.id },
          data: { status: 'PENDING' },
        });
        this.logger.warn(
          {
            exportId: row.id,
            userId: row.userId,
            reason: 'SEND_RETRY',
            error: this.describeError(err),
          },
          'Data export send failed, will retry',
        );
      }
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.dataExport.update({
        where: { id: row.id },
        data: { status: 'SENT' },
      });
      await tx.dataExportRequest.update({
        where: { id: row.requestId },
        data: { succeededAt: new Date() },
      });
    });

    this.logger.log(
      { exportId: row.id, userId: row.userId },
      'Data export built and sent',
    );
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : 'unknown';
  }
}

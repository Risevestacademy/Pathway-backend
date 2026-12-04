import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { DomainException } from '../common';
import { PrismaService } from '../prisma';
import { hashToken } from '../auth/utils/hashToken';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../config';
import { randomBytes } from 'crypto';

export interface DownloadableExport {
  id: string;
  file: Buffer;
}

const DATA_EXPORT_TOKEN_BYTES = 32;

@Injectable()
export class DataExportsService {
  private readonly logger = new Logger(DataExportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /**
   * Atomically claims and returns the export file for a raw download token.
   * Throws 404 for an unknown token, 410 for a used or expired one.
   */
  async claimDownload(rawToken: string): Promise<DownloadableExport> {
    const tokenHash = hashToken(rawToken);
    const now = new Date();

    // Single statement: only one caller can flip usedAt from NULL to non-NULL
    // for a still-live token, and only that caller gets the file back.
    const claimed = await this.prisma.$queryRaw<
      Array<{ id: string; file: Buffer | null }>
    >`
      UPDATE "DataExport"
      SET "usedAt" = ${now}
      WHERE "tokenHash" = ${tokenHash}
        AND "usedAt" IS NULL
        AND "expiresAt" > ${now}
        AND "status" = 'SENT'
      RETURNING "id", "file"
    `;

    if (claimed.length === 0) {
      const existing = await this.prisma.dataExport.findUnique({
        where: { tokenHash },
        select: { usedAt: true, expiresAt: true },
      });

      if (!existing) {
        throw new DomainException(
          HttpStatus.NOT_FOUND,
          'EXPORT_NOT_FOUND',
          'Export not found',
        );
      }
      throw new DomainException(
        HttpStatus.GONE,
        'EXPORT_GONE',
        'This export has expired or was already downloaded',
      );
    }

    const { id, file } = claimed[0];
    if (!file) {
      throw new DomainException(
        HttpStatus.GONE,
        'EXPORT_GONE',
        'This export is no longer available',
      );
    }

    this.logger.log({ exportId: id }, 'Data export downloaded');
    return { id, file };
  }

  async requestDataExport(userId: string): Promise<void> {
    const now = new Date();
    const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      const recent = await tx.dataExportRequest.count({
        where: { userId, succeededAt: { gte: windowStart } },
      });

      if (
        recent >= this.config.get('DATA_EXPORT_DAILY_LIMIT', { infer: true })
      ) {
        throw new DomainException(
          HttpStatus.TOO_MANY_REQUESTS,
          'EXPORT_LIMIT_REACHED',
          'You can request one data export per day.',
        );
      }

      const rawToken = randomBytes(DATA_EXPORT_TOKEN_BYTES).toString('hex');
      const ttlMinutes = this.config.get('DATA_EXPORT_TOKEN_TTL_MINUTES', {
        infer: true,
      });

      await tx.dataExportRequest.create({
        data: {
          userId,
          export: {
            create: {
              userId,
              tokenHash: hashToken(rawToken),
              expiresAt: new Date(now.getTime() + ttlMinutes * 60 * 1000),
              status: 'PENDING',
            },
          },
        },
      });
    });

    this.logger.log({ userId }, 'Data export requested');
  }
}

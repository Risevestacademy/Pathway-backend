import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma';

const BATCH_SIZE = 100;

@Injectable()
export class ExportCleanupJob {
  private readonly logger = new Logger(ExportCleanupJob.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(process.env.DATA_EXPORT_CLEANUP_CRON ?? '*/15 * * * *', {
    waitForCompletion: true,
  })
  async tick(): Promise<void> {
    await this.runOnce();
  }

  /** Public for e2e — the test calls this directly instead of waiting on cron. */
  async runOnce(): Promise<void> {
    const now = new Date();

    // Null the bytes first. If row deletion ever lags or fails, the file is
    // already unretrievable — belt-and-braces so "expired" really means gone.
    const nulled = await this.prisma.dataExport.updateMany({
      where: {
        expiresAt: { lte: now },
        file: { not: null },
      },
      data: { file: null },
    });

    // Then delete the rows in batches so a large backlog does not lock the
    // table. Loop until a pass returns fewer rows than BATCH_SIZE.
    let deletedTotal = 0;
    for (;;) {
      const batch = await this.prisma.dataExport.findMany({
        where: { expiresAt: { lte: now } },
        select: { id: true },
        take: BATCH_SIZE,
      });
      if (batch.length === 0) break;

      const { count } = await this.prisma.dataExport.deleteMany({
        where: { id: { in: batch.map((r) => r.id) } },
      });
      deletedTotal += count;

      if (batch.length < BATCH_SIZE) break;
    }

    if (nulled.count > 0 || deletedTotal > 0) {
      this.logger.log(
        { nulledBytes: nulled.count, deletedRows: deletedTotal },
        'Expired data exports cleaned up',
      );
    }
  }
}

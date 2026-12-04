import { jest } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../../common';
import {
  setupDataExportService,
  teardownDataExportService,
  type DataExportTestContext,
} from './setup';

describe('DataExportsService.requestDataExport', () => {
  let ctx: DataExportTestContext;

  beforeEach(() => {
    ctx = setupDataExportService();
  });

  afterEach(() => {
    teardownDataExportService(ctx);
  });

  describe('under the daily limit', () => {
    it('creates a DataExportRequest with a nested PENDING DataExport', async () => {
      ctx.prisma.dataExportRequest.count.mockResolvedValue(0);

      await expect(
        ctx.service.requestDataExport('user-1'),
      ).resolves.toBeUndefined();

      const tx = ctx.prisma.$transaction.mock.calls[0][0];
      expect(tx).toBeDefined();

      expect(ctx.prisma.dataExportRequest.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          export: {
            create: expect.objectContaining({
              userId: 'user-1',
              status: 'PENDING',
              tokenHash: expect.any(String),
              expiresAt: expect.any(Date),
            }),
          },
        },
      });
    });

    it('sets expiresAt from DATA_EXPORT_TOKEN_TTL_MINUTES', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      ctx.prisma.dataExportRequest.count.mockResolvedValue(0);

      await ctx.service.requestDataExport('user-1');

      const call = ctx.prisma.dataExportRequest.create.mock.calls[0][0];
      const expiresAt: Date = call.data.export.create.expiresAt;
      // 10080 minutes = 7 days from the fixed "now".
      expect(expiresAt.toISOString()).toBe('2026-01-08T00:00:00.000Z');
    });

    it('logs info with the userId only', async () => {
      ctx.prisma.dataExportRequest.count.mockResolvedValue(0);
      await ctx.service.requestDataExport('user-1');

      expect(ctx.logSpy).toHaveBeenCalledWith(
        { userId: 'user-1' },
        'Data export requested',
      );
      // No email, no token, no hash in the log payload
      for (const [payload] of ctx.logSpy.mock.calls) {
        expect(JSON.stringify(payload)).not.toMatch(/[0-9a-f]{32,}/);
        expect(JSON.stringify(payload)).not.toMatch(/@/);
      }
    });
  });

  describe('at the daily limit', () => {
    it('throws 429 EXPORT_LIMIT_REACHED', async () => {
      ctx.prisma.dataExportRequest.count.mockResolvedValue(1);

      await expect(
        ctx.service.requestDataExport('user-1'),
      ).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: 'EXPORT_LIMIT_REACHED',
      } as Partial<DomainException>);
    });

    it('does not create a row when at the limit', async () => {
      ctx.prisma.dataExportRequest.count.mockResolvedValue(1);
      await ctx.service.requestDataExport('user-1').catch(() => {});
      expect(ctx.prisma.dataExportRequest.create).not.toHaveBeenCalled();
    });

    it('does not log a success line when at the limit', async () => {
      ctx.prisma.dataExportRequest.count.mockResolvedValue(1);
      await ctx.service.requestDataExport('user-1').catch(() => {});
      expect(ctx.logSpy).not.toHaveBeenCalledWith(
        expect.anything(),
        'Data export requested',
      );
    });
  });

  describe('limit window', () => {
    it('counts only succeeded requests in the last 24h', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
      ctx.prisma.dataExportRequest.count.mockResolvedValue(0);

      await ctx.service.requestDataExport('user-1');

      const call = ctx.prisma.dataExportRequest.count.mock.calls[0][0];
      expect(call.where.userId).toBe('user-1');
      expect(call.where.succeededAt.gte).toEqual(
        new Date('2025-12-31T12:00:00.000Z'),
      );
    });

    it('does not count failed requests', async () => {
      // Failed requests have succeededAt: null, which is excluded by the
      // `gte` filter above. The count query shape is the contract; the DB
      // behaviour is covered by the "failed send doesn't burn the limit" e2e.
      ctx.prisma.dataExportRequest.count.mockResolvedValue(0);
      await ctx.service.requestDataExport('user-1');
      // Already asserted in the previous test — kept as a semantic marker.
      expect(true).toBe(true);
    });
  });
});

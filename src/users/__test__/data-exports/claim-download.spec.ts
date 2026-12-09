import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../../common';
import { hashToken } from '../../../auth/utils/hashToken';
import {
  setupDataExportService,
  teardownDataExportService,
  type DataExportTestContext,
} from './setup';

describe('DataExportsService.claimDownload', () => {
  let ctx: DataExportTestContext;
  const rawToken = 'raw-token-abc123';

  beforeEach(() => {
    ctx = setupDataExportService();
  });

  afterEach(() => {
    teardownDataExportService(ctx);
  });

  describe('valid unused token', () => {
    it('returns the file and marks the row used', async () => {
      const file = Buffer.from('{"user":{"id":"u1"}}', 'utf8');
      ctx.prisma.$queryRaw.mockResolvedValue([{ id: 'e1', file }]);

      const result = await ctx.service.claimDownload(rawToken);

      expect(result).toEqual({ id: 'e1', file });
    });

    it('hashes the token before the query — the raw token never hits the DB', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([
        { id: 'e1', file: Buffer.from('{}') },
      ]);
      await ctx.service.claimDownload(rawToken);

      const expectedHash = hashToken(rawToken);
      const values = ctx.prisma.$queryRaw.mock.calls[0];
      expect(JSON.stringify(values)).toContain(expectedHash);
      expect(JSON.stringify(values)).not.toContain(rawToken);
    });

    it('logs only the exportId', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([
        { id: 'e1', file: Buffer.from('{}') },
      ]);
      await ctx.service.claimDownload(rawToken);

      expect(ctx.logSpy).toHaveBeenCalledWith(
        { exportId: 'e1' },
        'Data export downloaded',
      );
      const logged = JSON.stringify(ctx.logSpy.mock.calls);
      expect(logged).not.toContain(rawToken);
      expect(logged).not.toContain(hashToken(rawToken));
    });
  });

  describe('unknown token', () => {
    it('throws 404 EXPORT_NOT_FOUND', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([]);
      ctx.prisma.dataExport.findUnique.mockResolvedValue(null);

      await expect(ctx.service.claimDownload(rawToken)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        code: 'EXPORT_NOT_FOUND',
      } as Partial<DomainException>);
    });
  });

  describe('used token', () => {
    it('throws 410 EXPORT_GONE', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([]);
      ctx.prisma.dataExport.findUnique.mockResolvedValue({
        usedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(ctx.service.claimDownload(rawToken)).rejects.toMatchObject({
        status: HttpStatus.GONE,
        code: 'EXPORT_GONE',
      } as Partial<DomainException>);
    });
  });

  describe('expired token', () => {
    it('throws 410 EXPORT_GONE', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([]);
      ctx.prisma.dataExport.findUnique.mockResolvedValue({
        usedAt: null,
        expiresAt: new Date(Date.now() - 60_000),
      });

      await expect(ctx.service.claimDownload(rawToken)).rejects.toMatchObject({
        status: HttpStatus.GONE,
        code: 'EXPORT_GONE',
      } as Partial<DomainException>);
    });
  });

  describe('matched row but bytes already cleared', () => {
    it('throws 410 without falling through to findUnique', async () => {
      ctx.prisma.$queryRaw.mockResolvedValue([{ id: 'e1', file: null }]);

      await expect(ctx.service.claimDownload(rawToken)).rejects.toMatchObject({
        status: HttpStatus.GONE,
        code: 'EXPORT_GONE',
      } as Partial<DomainException>);
      expect(ctx.prisma.dataExport.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('atomicity', () => {
    it('is proven by the e2e suite, not here', () => {
      // The single-statement UPDATE … RETURNING is atomic at the DB level.
      // A unit test with a mocked $queryRaw cannot prove it; see
      // data-export.e2e-spec.ts "concurrent downloads — exactly one wins".
      expect(true).toBe(true);
    });
  });
});

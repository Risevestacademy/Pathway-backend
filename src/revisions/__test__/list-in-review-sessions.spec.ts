import { describe, expect, it } from '@jest/globals';
import { ContentType, RevisionStatus } from '../../generated/prisma/client';
import { usePublishingTestContext } from './helpers/setup';
import { m } from './helpers/strategy';
import { encodeCursor } from '../publishing.service';

describe('PublishingService › listInReviewSessions', () => {
  const ctx = usePublishingTestContext();

  type RevisionRow = {
    id: string;
    contentType: ContentType;
    contentId: string;
    baseVersion: number;
    snapshot: unknown;
    createdBy: {
      profile: { firstName: string | null; lastName: string | null } | null;
    };
  };

  const revisionRow = (over: Partial<RevisionRow> = {}): RevisionRow => ({
    id: over.id ?? 'rev-1',
    contentType: over.contentType ?? ('CAREER' as ContentType),
    contentId: over.contentId ?? 'career-1',
    baseVersion: over.baseVersion ?? 0,
    snapshot: over.snapshot ?? {},
    createdBy: over.createdBy ?? {
      profile: { firstName: 'Ada', lastName: 'Obi' },
    },
  });

  const sessionRowForList = (
    over: Partial<{
      id: string;
      contextType: ContentType;
      contextId: string;
      submittedAt: Date;
      revisions: RevisionRow[];
    }> = {},
  ) => ({
    id: over.id ?? 'session-1',
    contextType: over.contextType ?? ('CAREER' as ContentType),
    contextId: over.contextId ?? 'career-1',
    submittedAt: over.submittedAt ?? new Date('2026-01-01T00:00:00.000Z'),
    revisions: over.revisions ?? [revisionRow()],
  });

  const seedVersions = (
    txMock: ReturnType<typeof ctx>['txMock'],
    byContentId: Record<string, number>,
  ) => {
    txMock.contentRevisionPublishEvent.count.mockImplementation(
      async (args: unknown) => {
        const { where } = args as {
          where: { contentType: ContentType; contentId: string };
        };
        return byContentId[where.contentId] ?? 0;
      },
    );
  };

  const seedCareerTitle = (
    txMock: ReturnType<typeof ctx>['txMock'],
    byContentId: Record<string, string | null>,
  ) => {
    txMock.career.findUnique.mockImplementation(async (args: unknown) => {
      const { where } = args as { where: { id: string } };
      const title = byContentId[where.id];
      return title === undefined || title === null ? null : { title };
    });
  };

  // ── Pagination ──────────────────────────────────────────────────────

  describe('pagination', () => {
    it('returns { sessions: [], nextCursor: null } when no session is IN_REVIEW', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await expect(service.listInReviewSessions({} as never)).resolves.toEqual({
        sessions: [],
        nextCursor: null,
      });
    });

    it('returns every row and nextCursor:null when the page is ≤ limit', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ id: 's-1', contextId: 'career-1' }),
        sessionRowForList({ id: 's-2', contextId: 'career-2' }),
      ]);
      seedVersions(txMock, { 'career-1': 0, 'career-2': 0 });

      const result = await service.listInReviewSessions({
        limit: 20,
      } as never);

      expect(result.sessions).toHaveLength(2);
      expect(result.nextCursor).toBeNull();
    });

    it('returns exactly limit rows and a non-null nextCursor when more exist', async () => {
      const { service, txMock } = ctx();
      // The service takes limit+1 to detect hasNext; seed limit+1 rows.
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ id: 's-1', contextId: 'career-1' }),
        sessionRowForList({ id: 's-2', contextId: 'career-2' }),
        sessionRowForList({ id: 's-3', contextId: 'career-3' }),
      ]);
      seedVersions(txMock, {
        'career-1': 0,
        'career-2': 0,
        'career-3': 0,
      });

      const result = await service.listInReviewSessions({
        limit: 2,
      } as never);

      // The bug: returning limit+1 rows to the client. Assert we slice.
      expect(result.sessions).toHaveLength(2);
      expect(result.sessions.map((s) => s.id)).toEqual(['s-1', 's-2']);
      expect(result.nextCursor).not.toBeNull();
    });

    it('queries with take: limit + 1', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listInReviewSessions({ limit: 5 } as never);

      expect(txMock.revisionSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 6 }),
      );
    });

    it('defaults limit to 20 when omitted', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listInReviewSessions({} as never);

      expect(txMock.revisionSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 21 }),
      );
    });

    it('orders by submittedAt ASC then id ASC (tie-break)', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listInReviewSessions({} as never);

      expect(txMock.revisionSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        }),
      );
    });
  });

  // ── Cursor ──────────────────────────────────────────────────────────

  describe('cursor', () => {
    const FIRST_CURSOR = 'cursor-1';
    const SECOND_CURSOR = 'cursor-2';

    it('encodes the last page row into nextCursor when more rows exist', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ id: 's-1', contextId: 'career-1' }),
        sessionRowForList({ id: 's-2', contextId: 'career-2' }),
        sessionRowForList({ id: 's-3', contextId: 'career-3' }),
      ]);
      seedVersions(txMock, {
        'career-1': 0,
        'career-2': 0,
        'career-3': 0,
      });

      const result = await service.listInReviewSessions({
        limit: 2,
      } as never);

      // Cursor is opaque — just assert it's a non-empty string.
      expect(typeof result.nextCursor).toBe('string');
      expect(result.nextCursor!.length).toBeGreaterThan(0);
    });

    it('passes the cursor predicate to the query when a cursor is supplied', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      const cursor = encodeCursor({
        submittedAt: new Date('2026-01-01T00:00:00.000Z'),
        id: 'session-1',
      });

      await service.listInReviewSessions({ cursor } as never);

      const call = txMock.revisionSession.findMany.mock.calls[0][0] as {
        where: { OR?: unknown[] };
      };
      expect(call.where.OR).toEqual([
        { submittedAt: { gt: new Date('2026-01-01T00:00:00.000Z') } },
        {
          submittedAt: new Date('2026-01-01T00:00:00.000Z'),
          id: { gt: 'session-1' },
        },
      ]);
    });

    it('does not set a cursor predicate when none is supplied', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listInReviewSessions({} as never);

      const call = txMock.revisionSession.findMany.mock.calls[0][0] as {
        where: { OR?: unknown[] };
      };
      expect(call.where.OR).toBeUndefined();
    });

    it('throws INVALID_CURSOR for a malformed cursor', async () => {
      const { service, txMock } = ctx();

      const error = await service
        .listInReviewSessions({ cursor: 'not-base64!!' } as never)
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'INVALID_CURSOR' });
      // Short-circuits before touching the DB.
      expect(txMock.revisionSession.findMany).not.toHaveBeenCalled();
    });

    it('follows a cursor to the next page with no overlap', async () => {
      const { service, txMock } = ctx();

      // Page 1: limit+1 → slice to 2, nextCursor from s-2.
      txMock.revisionSession.findMany.mockResolvedValueOnce([
        sessionRowForList({ id: 's-1', contextId: 'career-1' }),
        sessionRowForList({ id: 's-2', contextId: 'career-2' }),
        sessionRowForList({ id: 's-3', contextId: 'career-3' }),
      ]);
      seedVersions(txMock, {
        'career-1': 0,
        'career-2': 0,
        'career-3': 0,
      });

      const page1 = await service.listInReviewSessions({ limit: 2 } as never);
      expect(page1.sessions.map((s) => s.id)).toEqual(['s-1', 's-2']);
      const cursor = page1.nextCursor!;

      // Page 2: DB applies the cursor predicate, so the mock returns only s-3.
      txMock.revisionSession.findMany.mockResolvedValueOnce([
        sessionRowForList({ id: 's-3', contextId: 'career-3' }),
      ]);

      const page2 = await service.listInReviewSessions({
        limit: 2,
        cursor,
      } as never);

      expect(page2.sessions.map((s) => s.id)).toEqual(['s-3']);
      expect(page2.nextCursor).toBeNull();
    });
  });

  // ── Row shape ───────────────────────────────────────────────────────

  describe('stale flag', () => {
    it('stale:true when a revision baseVersion is behind the publish-event count', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          revisions: [
            revisionRow({ id: 'rev-1', contentId: 'career-1', baseVersion: 1 }),
            revisionRow({ id: 'rev-2', contentId: 'career-1', baseVersion: 2 }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 3 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].stale).toBe(true);
      expect(txMock.contentRevisionPublishEvent.count).toHaveBeenCalledWith({
        where: { contentType: 'CAREER', contentId: 'career-1' },
      });
    });

    it('stale:false when every revision matches the publish-event count', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          revisions: [
            revisionRow({ id: 'rev-1', contentId: 'career-1', baseVersion: 3 }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 3 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].stale).toBe(false);
    });

    it('stale:false for a session with no revisions, no currentVersion query', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ revisions: [] }),
      ]);

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].stale).toBe(false);
      expect(txMock.contentRevisionPublishEvent.count).not.toHaveBeenCalled();
    });
  });

  describe('contextTitle', () => {
    it('resolves via career.findUnique when the strategy yields no title', async () => {
      const { service, txMock, fakeCareerStrategy } = ctx();
      m(fakeCareerStrategy.titleFor).mockReturnValue('Unknown');

      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ contextType: 'CAREER', contextId: 'career-1' }),
      ]);
      seedCareerTitle(txMock, { 'career-1': 'Backend Engineer' });
      seedVersions(txMock, { 'career-1': 0 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].contextTitle).toBe('Backend Engineer');
      expect(txMock.career.findUnique).toHaveBeenCalledWith({
        where: { id: 'career-1' },
        select: { title: true },
      });
    });

    it('prefers the strategy title from the context revision snapshot', async () => {
      const { service, txMock, fakeCareerStrategy } = ctx();
      m(fakeCareerStrategy.titleFor).mockReturnValue('From Snapshot');

      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          contextType: 'CAREER',
          contextId: 'career-1',
          revisions: [
            revisionRow({
              contentType: 'CAREER',
              contentId: 'career-1',
              snapshot: { title: 'From Snapshot' },
            }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 0 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].contextTitle).toBe('From Snapshot');
      expect(txMock.career.findUnique).not.toHaveBeenCalled();
    });

    it('falls back to contextId when neither strategy nor DB provides a title', async () => {
      const { service, txMock, fakeCareerStrategy } = ctx();
      m(fakeCareerStrategy.titleFor).mockReturnValue('Unknown');

      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({ contextType: 'CAREER', contextId: 'missing' }),
      ]);
      seedCareerTitle(txMock, {});
      seedVersions(txMock, {});

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].contextTitle).toBe('missing');
    });
  });

  describe('submittedBy', () => {
    it('joins the creator profile first + last name', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          revisions: [
            revisionRow({
              createdBy: { profile: { firstName: 'Ada', lastName: 'Obi' } },
            }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 0 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].submittedBy).toBe('Ada Obi');
    });

    it('is null when the creator profile has no name', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          revisions: [
            revisionRow({
              createdBy: { profile: { firstName: null, lastName: null } },
            }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 0 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].submittedBy).toBeNull();
    });
  });

  describe('revisionCount', () => {
    it('counts revisions', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        sessionRowForList({
          revisions: [
            revisionRow({ id: 'rev-1' }),
            revisionRow({ id: 'rev-2' }),
            revisionRow({ id: 'rev-3' }),
          ],
        }),
      ]);
      seedVersions(txMock, { 'career-1': 0 });

      const result = await service.listInReviewSessions({} as never);

      expect(result.sessions[0].revisionCount).toBe(3);
    });
  });
});

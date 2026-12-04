import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  ContentType,
  ReviewDecision,
  RevisionStatus,
} from '../../generated/prisma/client';
import { usePublishingTestContext } from './helpers/setup';
import { m } from './helpers/strategy';
import { decodeCursor, encodeCursor } from '../publishing.service';

describe('PublishingService › listApprovedSessions', () => {
  const ctx = usePublishingTestContext();

  beforeEach(() => {
    ctx().txMock.contentRevisionPublishEvent.groupBy.mockResolvedValue([]);
  });

  type Profile = { firstName: string | null; lastName: string | null } | null;

  type RevisionRow = {
    id: string;
    contentType: ContentType;
    contentId: string;
    baseVersion: number;
    snapshot: unknown;
  };

  const revisionRow = (over: Partial<RevisionRow> = {}): RevisionRow => ({
    id: over.id ?? 'rev-1',
    contentType: over.contentType ?? ('CAREER' as ContentType),
    contentId: over.contentId ?? 'career-1',
    baseVersion: over.baseVersion ?? 0,
    snapshot: over.snapshot ?? { title: 'Backend Engineer' },
  });

  const approvedRow = (
    over: Partial<{
      id: string;
      contextId: string;
      submittedAt: Date;
      approvedAt: Date;
      revisions: RevisionRow[];
      creator: Profile;
      reviewer: Profile;
    }> = {},
  ) => ({
    id: over.id ?? 'session-1',
    contextType: 'CAREER' as ContentType,
    contextId: over.contextId ?? 'career-1',
    submittedAt: over.submittedAt ?? new Date('2026-01-01T00:00:00.000Z'),
    approvedAt: over.approvedAt ?? new Date('2026-01-02T00:00:00.000Z'),
    createdBy: {
      profile:
        over.creator === undefined
          ? { firstName: 'Ada', lastName: 'Obi' }
          : over.creator,
    },
    revisions: over.revisions ?? [revisionRow()],
    reviews: [
      {
        reviewer: {
          profile:
            over.reviewer === undefined
              ? { firstName: 'Rita', lastName: 'Eze' }
              : over.reviewer,
        },
      },
    ],
  });

  const findManyArgs = (txMock: ReturnType<typeof ctx>['txMock']) =>
    txMock.revisionSession.findMany.mock.calls[0][0] as {
      where: { status: RevisionStatus; approvedAt: unknown; OR?: unknown[] };
      orderBy: unknown;
      take: number;
      select: { reviews: unknown; createdBy: unknown };
    };

  describe('eligibility and ordering', () => {
    it('queries only APPROVED sessions, oldest approval first with id tie-break', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listApprovedSessions({});

      const args = findManyArgs(txMock);
      expect(args.where.status).toBe(RevisionStatus.APPROVED);
      expect(args.where.approvedAt).toEqual({ not: null });
      expect(args.where.OR).toBeUndefined();
      expect(args.orderBy).toEqual([{ approvedAt: 'asc' }, { id: 'asc' }]);
    });

    it('reads approvedBy from the latest APPROVED review only', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listApprovedSessions({});

      expect(findManyArgs(txMock).select.reviews).toMatchObject({
        where: { decision: ReviewDecision.APPROVED },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
      });
    });

    it('reads submittedBy from the session creator', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listApprovedSessions({});

      expect(findManyArgs(txMock).select.createdBy).toEqual({
        select: { profile: { select: { firstName: true, lastName: true } } },
      });
    });

    it('returns an empty page with a null cursor without counting versions', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await expect(service.listApprovedSessions({})).resolves.toEqual({
        sessions: [],
        nextCursor: null,
      });
      expect(txMock.contentRevisionPublishEvent.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('pagination', () => {
    it('defaults limit to 20 and takes limit + 1', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);

      await service.listApprovedSessions({});

      expect(findManyArgs(txMock).take).toBe(21);
    });

    it('slices to limit and encodes the last row approvedAt and id into nextCursor', async () => {
      const { service, txMock } = ctx();
      const approvedAt = new Date('2026-01-05T00:00:00.000Z');
      txMock.revisionSession.findMany.mockResolvedValue([
        approvedRow({ id: 's-1' }),
        approvedRow({ id: 's-2', approvedAt }),
        approvedRow({ id: 's-3' }),
      ]);

      const result = await service.listApprovedSessions({ limit: 2 });

      expect(result.sessions.map((s) => s.id)).toEqual(['s-1', 's-2']);
      expect(decodeCursor(result.nextCursor!, 'approved')).toEqual({
        submittedAt: approvedAt,
        id: 's-2',
      });
    });

    it('turns a cursor into an approvedAt/id seek predicate', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([]);
      const at = new Date('2026-01-05T00:00:00.000Z');

      await service.listApprovedSessions({
        cursor: encodeCursor({ submittedAt: at, id: 's-2' }, 'approved'),
      });

      expect(findManyArgs(txMock).where.OR).toEqual([
        { approvedAt: { gt: at } },
        { approvedAt: at, id: { gt: 's-2' } },
      ]);
    });

    it('follows nextCursor to a second page with no repeats or gaps', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValueOnce([
        approvedRow({ id: 's-1' }),
        approvedRow({ id: 's-2' }),
        approvedRow({ id: 's-3' }),
      ]);
      const page1 = await service.listApprovedSessions({ limit: 2 });

      txMock.revisionSession.findMany.mockResolvedValueOnce([
        approvedRow({ id: 's-3' }),
      ]);
      const page2 = await service.listApprovedSessions({
        limit: 2,
        cursor: page1.nextCursor!,
      });

      expect([...page1.sessions, ...page2.sessions].map((s) => s.id)).toEqual([
        's-1',
        's-2',
        's-3',
      ]);
      expect(page2.nextCursor).toBeNull();
    });

    it('rejects a malformed cursor with INVALID_CURSOR before querying', async () => {
      const { service, txMock } = ctx();

      const error = await service
        .listApprovedSessions({ cursor: 'not-base64!!' })
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'INVALID_CURSOR' });
      expect(txMock.revisionSession.findMany).not.toHaveBeenCalled();
    });

    it('rejects an in-review cursor with INVALID_CURSOR', async () => {
      const { service, txMock } = ctx();
      const cursor = encodeCursor({ submittedAt: new Date(), id: 's-1' });

      const error = await service
        .listApprovedSessions({ cursor })
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'INVALID_CURSOR' });
      expect(txMock.revisionSession.findMany).not.toHaveBeenCalled();
    });

    it('is rejected by the in-review queue with INVALID_CURSOR', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValueOnce([
        approvedRow({ id: 's-1' }),
        approvedRow({ id: 's-2' }),
      ]);
      const { nextCursor } = await service.listApprovedSessions({ limit: 1 });

      const error = await service
        .listInReviewSessions({ cursor: nextCursor! })
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'INVALID_CURSOR' });
    });
  });

  describe('row summary', () => {
    it('maps every field of an approved session', async () => {
      const { service, txMock, fakeCareerStrategy } = ctx();
      m(fakeCareerStrategy.titleFor).mockReturnValue('Backend Engineer');
      txMock.revisionSession.findMany.mockResolvedValue([
        approvedRow({
          revisions: [
            revisionRow({ id: 'rev-1' }),
            revisionRow({ id: 'rev-2' }),
          ],
        }),
      ]);

      const result = await service.listApprovedSessions({});

      expect(result.sessions[0]).toEqual({
        id: 'session-1',
        contextType: 'CAREER',
        contextId: 'career-1',
        contextTitle: 'Backend Engineer',
        submittedAt: new Date('2026-01-01T00:00:00.000Z'),
        approvedAt: new Date('2026-01-02T00:00:00.000Z'),
        submittedBy: 'Ada Obi',
        approvedBy: 'Rita Eze',
        revisionCount: 2,
        stale: false,
      });
    });

    it('is stale when a revision is behind its content root', async () => {
      const { service, txMock } = ctx();
      txMock.contentRevisionPublishEvent.groupBy.mockResolvedValue([
        { contentType: 'CAREER', contentId: 'career-1', _count: { _all: 2 } },
      ]);
      txMock.revisionSession.findMany.mockResolvedValue([
        approvedRow({ revisions: [revisionRow({ baseVersion: 1 })] }),
      ]);

      const result = await service.listApprovedSessions({});

      expect(result.sessions[0].stale).toBe(true);
    });

    it('counts versions for the whole page in one grouped query over distinct roots', async () => {
      const { service, txMock } = ctx();
      txMock.contentRevisionPublishEvent.groupBy.mockResolvedValue([
        { contentType: 'CAREER', contentId: 'career-2', _count: { _all: 1 } },
      ]);
      txMock.revisionSession.findMany.mockResolvedValue([
        approvedRow({ id: 's-1', revisions: [revisionRow()] }),
        approvedRow({
          id: 's-2',
          revisions: [
            revisionRow({ id: 'rev-4' }),
            revisionRow({ id: 'rev-2', contentId: 'career-2' }),
            revisionRow({
              id: 'rev-3',
              contentType: 'PATHWAY' as ContentType,
              contentId: 'step-1',
            }),
          ],
        }),
      ]);

      const result = await service.listApprovedSessions({});

      expect(txMock.contentRevisionPublishEvent.groupBy).toHaveBeenCalledTimes(
        1,
      );
      expect(txMock.contentRevisionPublishEvent.groupBy).toHaveBeenCalledWith({
        by: ['contentType', 'contentId'],
        where: {
          OR: [
            { contentType: 'CAREER', contentId: 'career-1' },
            { contentType: 'CAREER', contentId: 'career-2' },
            { contentType: 'PATHWAY', contentId: 'step-1' },
          ],
        },
        _count: { _all: true },
      });
      expect(txMock.contentRevisionPublishEvent.count).not.toHaveBeenCalled();
      expect(result.sessions.map((s) => s.stale)).toEqual([false, true]);
    });

    it('returns null names when the profiles have none', async () => {
      const { service, txMock } = ctx();
      txMock.revisionSession.findMany.mockResolvedValue([
        approvedRow({
          creator: { firstName: null, lastName: null },
          reviewer: null,
        }),
      ]);

      const result = await service.listApprovedSessions({});

      expect(result.sessions[0].submittedBy).toBeNull();
      expect(result.sessions[0].approvedBy).toBeNull();
    });
  });
});

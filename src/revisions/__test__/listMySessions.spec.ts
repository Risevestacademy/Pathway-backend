import { describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { PublishingService } from '../publishing.service';
import { PrismaService } from '../../prisma';
import { AnalyticsService } from '../../analytics';
import { makeTxMock, type TxMock } from './helpers/mocks';
import {
  ContentType,
  ReviewDecision,
  RevisionStatus,
  Role,
} from '../../generated/prisma/client';

// The service uses `this.prisma.$transaction` in some methods but
// `listMySessions` is a single `findMany`; it uses `this.prisma` directly.
// We build a PrismaService-shaped mock: `revisionSession.findMany` plus the
// `$transaction` that other methods would call if they ran (they don't in
// this file).
const makePrismaMock = () => {
  const tx = makeTxMock();
  return {
    revisionSession: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (t: TxMock) => unknown) => cb(tx)),
    tx,
  };
};

type PrismaMock = ReturnType<typeof makePrismaMock>;

const makeService = (prisma: PrismaMock): PublishingService => {
  const analytics = { capture: jest.fn() } as unknown as AnalyticsService;
  return new PublishingService(prisma as unknown as PrismaService, analytics);
};

const sessionRow = (
  overrides: Partial<{
    id: string;
    status: RevisionStatus;
    createdAt: Date;
    submittedAt: Date | null;
    publishedAt: Date | null;
    revisionsCount: number;
    reviews: Array<{
      decision: ReviewDecision;
      note: string | null;
      createdAt: Date;
      reviewerProfile: {
        firstName: string | null;
        lastName: string | null;
      } | null;
    }>;
  }> = {},
) => ({
  id: overrides.id ?? 'session-1',
  status: overrides.status ?? RevisionStatus.DRAFT,
  createdAt: overrides.createdAt ?? new Date('2026-12-08T10:00:00.000Z'),
  submittedAt: overrides.submittedAt ?? null,
  publishedAt: overrides.publishedAt ?? null,
  _count: { revisions: overrides.revisionsCount ?? 1 },
  reviews: (overrides.reviews ?? []).map((r) => ({
    decision: r.decision,
    note: r.note,
    createdAt: r.createdAt,
    reviewer: { profile: r.reviewerProfile },
  })),
});

describe('PublishingService.listMySessions', () => {
  const contextType = 'CAREER' as ContentType;
  const contextId = '0152e568-197b-480f-878b-ef6c6f4c4d2e';
  const actorUserId = 'user-1';

  it('returns { sessions: [] } when no sessions match', async () => {
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );

    expect(result).toEqual({ sessions: [] });
    expect(prisma.revisionSession.findMany).toHaveBeenCalledTimes(1);
  });

  it('scopes to the creator and the context, ordered newest first', async () => {
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listMySessions(contextType, contextId, actorUserId);

    const call = prisma.revisionSession.findMany.mock.calls[0][0];
    expect(call.where).toEqual({
      contextType,
      contextId,
      createdById: actorUserId,
    });
    expect(call.orderBy).toEqual({ createdAt: 'desc' });
    expect(call.select.reviews.orderBy).toEqual({ createdAt: 'desc' });
    expect(call.select.reviews.take).toBe(1);
  });

  it('maps a DRAFT with no reviews: latestReview null, submittedAt/publishedAt null', async () => {
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([
      sessionRow({
        id: 'session-draft',
        status: RevisionStatus.DRAFT,
        createdAt: new Date('2026-12-08T10:00:00.000Z'),
        revisionsCount: 3,
      }),
    ]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );

    expect(result.sessions).toEqual([
      {
        id: 'session-draft',
        status: RevisionStatus.DRAFT,
        createdAt: new Date('2026-12-08T10:00:00.000Z'),
        submittedAt: null,
        publishedAt: null,
        revisionCount: 3,
        latestReview: null,
      },
    ]);
  });

  it('maps a CHANGES_REQUESTED with its review (decision, note, reviewer name, createdAt)', async () => {
    const reviewCreatedAt = new Date('2026-12-08T12:00:00.000Z');
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([
      sessionRow({
        id: 'session-cr',
        status: RevisionStatus.CHANGES_REQUESTED,
        submittedAt: new Date('2026-12-08T11:30:00.000Z'),
        revisionsCount: 1,
        reviews: [
          {
            decision: ReviewDecision.CHANGES_REQUESTED,
            note: 'Please cite a source for the description.',
            createdAt: reviewCreatedAt,
            reviewerProfile: { firstName: 'Esther', lastName: 'A.' },
          },
        ],
      }),
    ]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );

    expect(result.sessions[0].latestReview).toEqual({
      decision: ReviewDecision.CHANGES_REQUESTED,
      note: 'Please cite a source for the description.',
      reviewer: 'Esther A.',
      createdAt: reviewCreatedAt,
    });
  });

  it('returns reviewer null when the profile is missing', async () => {
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([
      sessionRow({
        reviews: [
          {
            decision: ReviewDecision.APPROVED,
            note: null,
            createdAt: new Date(),
            reviewerProfile: null,
          },
        ],
      }),
    ]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );
    expect(result.sessions[0].latestReview?.reviewer).toBeNull();
  });

  it('returns reviewer null when firstName and lastName are both empty', async () => {
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([
      sessionRow({
        reviews: [
          {
            decision: ReviewDecision.APPROVED,
            note: null,
            createdAt: new Date(),
            reviewerProfile: { firstName: null, lastName: null },
          },
        ],
      }),
    ]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );
    expect(result.sessions[0].latestReview?.reviewer).toBeNull();
  });

  it('uses the first (newest) review when reviews has more than one entry (the take:1 contract)', async () => {
    // The query `take: 1` means Prisma returns at most one review, but if the
    // mock returns two (a defensive test), the mapping uses `reviews[0]`.
    const newest = new Date('2026-12-08T12:00:00.000Z');
    const prisma = makePrismaMock();
    prisma.revisionSession.findMany.mockResolvedValue([
      sessionRow({
        reviews: [
          {
            decision: ReviewDecision.CHANGES_REQUESTED,
            note: 'second',
            createdAt: newest,
            reviewerProfile: { firstName: 'A', lastName: null },
          },
          {
            decision: ReviewDecision.APPROVED,
            note: 'first',
            createdAt: new Date('2026-12-08T09:00:00.000Z'),
            reviewerProfile: { firstName: 'B', lastName: null },
          },
        ],
      }),
    ]);
    const service = makeService(prisma);

    const result = await service.listMySessions(
      contextType,
      contextId,
      actorUserId,
    );
    expect(result.sessions[0].latestReview?.note).toBe('second');
  });
});

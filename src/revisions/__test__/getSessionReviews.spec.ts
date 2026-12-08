import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common';
import { ReviewDecision, Role } from '../../generated/prisma/client';
import { sessionRow } from './helpers/mocks';
import { usePublishingTestContext } from './helpers/setup';

describe('PublishingService › getSessionReviews', () => {
  const ctx = usePublishingTestContext();

  const baseSession = sessionRow({ createdById: 'creator-1' });

  it('returns SESSION_NOT_FOUND when the session is absent', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(null);

    const error = await service
      .getSessionReviews('missing', { id: 'creator-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainException);
    expect(error).toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect((error as DomainException).getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect(prismaMock.review.findMany).not.toHaveBeenCalled();
  });

  it('returns FORBIDDEN for a non-creator non-reviewer, no review query', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);

    const error = await service
      .getSessionReviews('session-1', { id: 'other-editor', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainException);
    expect(error).toMatchObject({ code: 'FORBIDDEN' });
    expect((error as DomainException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(prismaMock.review.findMany).not.toHaveBeenCalled();
  });

  it('session with no reviews → { sessionId, reviews: [] }', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result).toEqual({ sessionId: 'session-1', reviews: [] });
  });

  it('returns note + decision for a single CHANGES_REQUESTED review', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    const createdAt = new Date('2026-01-05T10:00:00.000Z');
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-1',
        decision: ReviewDecision.CHANGES_REQUESTED,
        note: 'Please add a role summary',
        createdAt,
        reviewer: { profile: { firstName: 'Ada', lastName: 'Bello' } },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews).toEqual([
      {
        id: 'review-1',
        decision: 'CHANGES_REQUESTED',
        note: 'Please add a role summary',
        reviewer: 'Ada Bello',
        createdAt,
      },
    ]);
  });

  it('orders newest first (createdAt descending) when multiple reviews exist', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    // The mock returns rows in the order `findMany` would — but the service
    // trusts the DB's `orderBy: { createdAt: 'desc' }`. Assert the query
    // carries that order, and that the mapped array preserves the input order.
    const newer = new Date('2026-01-06T00:00:00.000Z');
    const older = new Date('2026-01-04T00:00:00.000Z');
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-new',
        decision: ReviewDecision.APPROVED,
        note: null,
        createdAt: newer,
        reviewer: { profile: { firstName: 'A', lastName: 'B' } },
      },
      {
        id: 'review-old',
        decision: ReviewDecision.CHANGES_REQUESTED,
        note: null,
        createdAt: older,
        reviewer: { profile: { firstName: 'C', lastName: 'D' } },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews.map((r) => r.id)).toEqual([
      'review-new',
      'review-old',
    ]);
    // The ordering contract lives on the query, not the mapper.
    expect(prismaMock.review.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { createdAt: 'desc' },
      }),
    );
  });

  it('note is null when the review has no note', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-1',
        decision: ReviewDecision.APPROVED,
        note: null,
        createdAt: new Date(),
        reviewer: { profile: { firstName: 'A', lastName: 'B' } },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews[0].note).toBeNull();
  });

  it('reviewer is null when the reviewer profile is null', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-1',
        decision: ReviewDecision.APPROVED,
        note: null,
        createdAt: new Date(),
        reviewer: { profile: null },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews[0].reviewer).toBeNull();
  });

  it('reviewer is null when the profile has neither firstName nor lastName', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-1',
        decision: ReviewDecision.APPROVED,
        note: null,
        createdAt: new Date(),
        reviewer: { profile: { firstName: null, lastName: null } },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews[0].reviewer).toBeNull();
  });

  it('reviewer joins firstName + lastName when both are present', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: 'review-1',
        decision: ReviewDecision.APPROVED,
        note: null,
        createdAt: new Date(),
        reviewer: { profile: { firstName: 'Ada', lastName: 'Bello' } },
      },
    ]);

    const result = await service.getSessionReviews('session-1', {
      id: 'creator-1',
      role: Role.EDITOR,
    });

    expect(result.reviews[0].reviewer).toBe('Ada Bello');
  });

  it('a REVIEWER who is not the creator can view', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(baseSession);
    prismaMock.review.findMany.mockResolvedValue([]);

    const result = await service.getSessionReviews('session-1', {
      id: 'reviewer-1',
      role: Role.REVIEWER,
    });

    expect(result).toEqual({ sessionId: 'session-1', reviews: [] });
  });
});

import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common';
import { Role } from '../../generated/prisma/client';
import { usePublishingTestContext } from './helpers/setup';

const UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');

const quizRevision = {
  id: 'rev-1',
  contentType: 'QUIZ_QUESTION',
  contentId: 'question-1',
  snapshot: { schemaVersion: 1, prompt: 'Q', correctIndex: 2, options: [] },
  updatedAt: UPDATED_AT,
};

const careerRevision = {
  id: 'rev-2',
  contentType: 'CAREER',
  contentId: 'career-1',
  snapshot: { schemaVersion: 1, title: 'Backend Engineer' },
  updatedAt: UPDATED_AT,
};

describe('PublishingService › getSnapshots', () => {
  const ctx = usePublishingTestContext();

  const seed = () => {
    const { prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue({
      id: 'session-1',
      createdById: 'creator-1',
    } as never);
    prismaMock.contentRevision.findMany.mockResolvedValue([
      quizRevision,
      careerRevision,
    ] as never);
  };

  const snapshotsFor = async (actor: { id: string; role: Role }) => {
    const result = await ctx().service.getSnapshots('session-1', actor);
    return result.snapshots.map((s) => s.snapshot);
  };

  it('returns SESSION_NOT_FOUND when the session row is absent', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.revisionSession.findUnique.mockResolvedValue(null as never);

    const error = await service
      .getSnapshots('missing', { id: 'creator-1', role: Role.EDITOR })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainException);
    expect(error).toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect((error as DomainException).getStatus()).toBe(HttpStatus.NOT_FOUND);
  });

  it('returns the creator the saved snapshots unchanged', async () => {
    seed();

    expect(await snapshotsFor({ id: 'creator-1', role: Role.EDITOR })).toEqual([
      quizRevision.snapshot,
      careerRevision.snapshot,
    ]);
  });

  it('returns an ADMIN the answer key', async () => {
    seed();

    const [quiz] = await snapshotsFor({ id: 'admin-1', role: Role.ADMIN });

    expect(quiz).toHaveProperty('correctIndex', 2);
  });

  it.each([Role.REVIEWER, Role.PUBLISHER])(
    'hides the answer key from a %s who did not create the session',
    async (role) => {
      seed();

      const [quiz, career] = await snapshotsFor({ id: 'staff-1', role });

      expect(quiz).toEqual({ schemaVersion: 1, prompt: 'Q', options: [] });
      expect(career).toEqual(careerRevision.snapshot);
    },
  );
});

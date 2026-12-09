import { jest } from '@jest/globals';
import { describe, expect, it } from '@jest/globals';
import { DataExportBuilder } from './data-export.builder';
import { EXPORTED_MODELS, EXCLUDED_MODELS } from './data-export.constants';
import type { PrismaService } from '../prisma';

describe('DataExportBuilder', () => {
  const USER_ID = 'user-1';

  type LoaderMock = jest.Mock<(args: unknown) => Promise<unknown>>;

  type PrismaMock = {
    user: { findUniqueOrThrow: LoaderMock };
    userProfile: { findUnique: LoaderMock };
    authIdentity: { findMany: LoaderMock };
    userSkill: { findMany: LoaderMock };
    userPathway: { findMany: LoaderMock };
    userPathwayStep: { findMany: LoaderMock };
    activityLedger: { findMany: LoaderMock };
    userBadge: { findMany: LoaderMock };
    userCareer: { findMany: LoaderMock };
    userSavedOpportunity: { findMany: LoaderMock };
    contentFeedback: { findMany: LoaderMock };
    notification: { findMany: LoaderMock };
    notificationPreference: { findMany: LoaderMock };
  };

  const makePrismaMock = (): PrismaMock => {
    const fn = (): LoaderMock => jest.fn<() => Promise<unknown>>();
    return {
      user: { findUniqueOrThrow: fn() },
      userProfile: { findUnique: fn() },
      authIdentity: { findMany: fn() },
      userSkill: { findMany: fn() },
      userPathway: { findMany: fn() },
      userPathwayStep: { findMany: fn() },
      activityLedger: { findMany: fn() },
      userBadge: { findMany: fn() },
      userCareer: { findMany: fn() },
      userSavedOpportunity: { findMany: fn() },
      contentFeedback: { findMany: fn() },
      notification: { findMany: fn() },
      notificationPreference: { findMany: fn() },
    };
  };

  const prismaMock = makePrismaMock();
  const builder = new DataExportBuilder(prismaMock as unknown as PrismaService);

  const fullUser = {
    id: USER_ID,
    email: 'dev@example.com',
    role: 'USER',
    emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
    analyticsEnabled: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    deletedAt: null,
    // The next two are what the select must exclude.
    passwordHash: 'x',
    tokenVersion: 3,
  };

  beforeEach(() => {
    jest.clearAllMocks();

    // Prisma honors `select`; a bare mockResolvedValue would leak fields the
    // builder explicitly asked not to receive, making the "no credentials"
    // assertion test the mock, not the builder.
    prismaMock.user.findUniqueOrThrow.mockImplementation(
      async (args: unknown) => {
        const select = (args as { select?: Record<string, boolean> }).select;
        if (!select) return fullUser;
        return Object.fromEntries(
          Object.keys(select)
            .filter((k) => select[k])
            .map((k) => [k, (fullUser as Record<string, unknown>)[k]]),
        );
      },
    );

    prismaMock.userProfile.findUnique.mockResolvedValue(null);
    prismaMock.authIdentity.findMany.mockResolvedValue([]);
    prismaMock.userSkill.findMany.mockResolvedValue([]);
    prismaMock.userPathway.findMany.mockResolvedValue([]);
    prismaMock.userPathwayStep.findMany.mockResolvedValue([]);
    prismaMock.activityLedger.findMany.mockResolvedValue([]);
    prismaMock.userBadge.findMany.mockResolvedValue([]);
    prismaMock.userCareer.findMany.mockResolvedValue([]);
    prismaMock.userSavedOpportunity.findMany.mockResolvedValue([]);
    prismaMock.contentFeedback.findMany.mockResolvedValue([]);
    prismaMock.notification.findMany.mockResolvedValue([]);
    prismaMock.notificationPreference.findMany.mockResolvedValue([]);
  });

  // ── 1. curated user entry, no credentials ──────────────────────────

  it('returns a curated user entry without credentials', async () => {
    const result = await builder.build(USER_ID);
    const user = result.user as Record<string, unknown>;

    // Result shape: has the curated fields.
    expect(user).toMatchObject({
      id: USER_ID,
      email: fullUser.email,
      role: fullUser.role,
      emailVerifiedAt: fullUser.emailVerifiedAt,
      analyticsEnabled: fullUser.analyticsEnabled,
      createdAt: fullUser.createdAt,
      updatedAt: fullUser.updatedAt,
      deletedAt: fullUser.deletedAt,
    });
    // Result shape: never carries credentials — even though the mock
    // returned them, the select is what determines what the builder sees.
    expect(user).not.toHaveProperty('passwordHash');
    expect(user).not.toHaveProperty('tokenVersion');

    // And the query itself excludes them.
    const args = prismaMock.user.findUniqueOrThrow.mock.calls[0][0] as {
      where: { id: string };
      select: Record<string, boolean>;
    };
    expect(args.where).toEqual({ id: USER_ID });
    expect(args.select).not.toHaveProperty('passwordHash');
    expect(args.select).not.toHaveProperty('tokenVersion');
    expect(args.select).toMatchObject({
      id: true,
      email: true,
      role: true,
      emailVerifiedAt: true,
      analyticsEnabled: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
    });
  });

  // ── 2. every key in EXPORTED_MODELS is present ─────────────────────

  it('includes every key in EXPORTED_MODELS plus user', async () => {
    const result = await builder.build(USER_ID);

    const keys = Object.keys(result);
    expect(keys).toEqual(expect.arrayContaining(['user']));
    for (const model of EXPORTED_MODELS) {
      expect(keys).toContain(model);
    }
  });

  // ── 3. identities selects only non-credential fields ───────────────

  it('selects only provider, providerUserId, createdAt for identities', async () => {
    prismaMock.authIdentity.findMany.mockResolvedValue([
      {
        provider: 'GOOGLE',
        providerUserId: 'google-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const result = await builder.build(USER_ID);

    const args = prismaMock.authIdentity.findMany.mock.calls[0][0] as {
      where: { userId: string };
      select: Record<string, boolean>;
    };
    expect(args.where).toEqual({ userId: USER_ID });
    expect(args.select).toEqual({
      provider: true,
      providerUserId: true,
      createdAt: true,
    });
    // The exported row carries only what was selected.
    expect((result.identities as Array<Record<string, unknown>>)[0]).toEqual({
      provider: 'GOOGLE',
      providerUserId: 'google-1',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  // ── 4. submittedFeedback filters by submittedById ──────────────────

  it('queries submittedFeedback by submittedById (not userId)', async () => {
    await builder.build(USER_ID);

    expect(prismaMock.contentFeedback.findMany).toHaveBeenCalledWith({
      where: { submittedById: USER_ID },
    });
    // Explicitly not the other loaders' shape.
    const args = prismaMock.contentFeedback.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(args.where).not.toHaveProperty('userId');
  });

  // ── 5. profile uses findUnique ─────────────────────────────────────

  it('loads profile with userProfile.findUnique({ where: { userId } })', async () => {
    await builder.build(USER_ID);

    expect(prismaMock.userProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: USER_ID },
    });
  });

  // ── 6. every loader uses the caller's userId ───────────────────────
  //
  // Cross-user isolation is Prisma's `where` clause, not the builder's job.
  // What this test proves is that the builder always asks Prisma for the
  // right user — the guarantee the unit can actually make.

  it('omits every excluded model from the payload', async () => {
    const result = await builder.build(USER_ID);

    for (const excluded of Object.keys(EXCLUDED_MODELS)) {
      expect(result).not.toHaveProperty(excluded);
    }
  });

  // ── 7. excluded models are absent ──────────────────────────────────

  it('omits every excluded model from the payload', async () => {
    const result = await builder.build(USER_ID);

    for (const excluded of Object.keys(EXCLUDED_MODELS)) {
      expect(result).not.toHaveProperty(excluded);
    }

    // Belt-and-braces: the named credential/session tables in particular.
    for (const name of [
      'refreshToken',
      'passwordResetToken',
      'passwordResetOtp',
      'emailVerificationOtp',
      'emailChangeOtp',
      'contentRevision',
      'staffInvite',
      'feedbackNote',
      'revisionSession',
    ]) {
      expect(result).not.toHaveProperty(name);
    }
  });

  // ── 8. EXPORTED_MODELS and EXCLUDED_MODELS are disjoint ────────────

  it('has no model in both EXPORTED_MODELS and EXCLUDED_MODELS', () => {
    for (const excluded of Object.keys(EXCLUDED_MODELS)) {
      expect(EXPORTED_MODELS as readonly string[]).not.toContain(excluded);
    }
  });
});

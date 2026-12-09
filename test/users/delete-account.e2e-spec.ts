import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import {
  ActivityType,
  AuthProvider,
  DataExportStatus,
  FeedbackCategory,
  NotificationCategory,
  NotificationType,
  Role,
} from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
  waitForOtp,
} from '../utils/auth';

const DELETE_CONFIRMATION = 'DELETE';

describe('Me › Account deletion (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const PASSWORD = 'Password123!';
  const NEW_PASSWORD = 'NewPassword456!';

  /** Users created by this suite. `afterEach` deletes them; the user delete
   *  cascades every personal-data row (profile, skills, pathways, badges,
   *  notifications, exports, etc.). */
  const registeredIds: string[] = [];

  const deleteAccount = (accessToken: string, body: object) =>
    request(app.getHttpServer())
      .delete(`${apiPrefix}/me/account`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const login = (email: string, password: string) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/auth/login`)
      .set('X-Client-Platform', 'mobile')
      .send({ email, password });

  const registerFresh = async (email?: string) => {
    const actualEmail =
      email ??
      `e2e-delete-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, {
      email: actualEmail,
      password: PASSWORD,
      firstName: 'Ada',
      lastName: 'Obi',
      platform: 'mobile',
    });
    registeredIds.push(registered.id);
    return { ...registered, email: actualEmail };
  };

  /**
   * Seeds one row in every table the deletion purge targets, plus staff-side
   * content the deletion must NOT touch.
   *
   * Returns the created rows plus a `cleanup` closure that deletes exactly
   * what this call created — staff content (Career, Field, Skill, Badge,
   * Opportunity) does not cascade from User, so it needs explicit teardown.
   * Exact-ID deletes mean this can't touch another suite's fixtures.
   */
  const seedUserData = async (userId: string, email: string) => {
    const field = await prisma.field.create({
      data: {
        name: `e2e-field-${userId}`,
        slug: `e2e-field-${userId}`,
      },
    });
    const career = await prisma.career.create({
      data: {
        slug: `e2e-career-${userId}`,
        title: `e2e career ${userId}`,
        description: 'seeded',
        exampleActivities: ['x'],
        fieldId: field.id,
      },
    });

    // UserProfile — already created by registerAndVerify, so upsert.
    await prisma.userProfile.upsert({
      where: { userId },
      update: {},
      create: { userId, firstName: 'Ada', lastName: 'Obi' },
    });

    // AuthIdentity (fake Google).
    await prisma.authIdentity.create({
      data: {
        userId,
        provider: AuthProvider.GOOGLE,
        providerUserId: `google-${userId}`,
      },
    });

    // Skill + UserSkill.
    const skill = await prisma.skill.create({
      data: { name: `e2e-skill-${userId}` },
    });
    await prisma.userSkill.create({
      data: { userId, skillId: skill.id },
    });

    // Pathway + Step + UserPathway + UserPathwayStep.
    const pathway = await prisma.pathway.create({
      data: { careerId: career.id, title: 'e2e pathway' },
    });
    const step = await prisma.pathwayStep.create({
      data: {
        pathwayId: pathway.id,
        title: 'step 1',
        learningObjective: 'x',
        expectedActivity: 'x',
        order: 1,
      },
    });
    await prisma.userPathway.create({
      data: { userId, careerId: career.id },
    });
    await prisma.userPathwayStep.create({
      data: { userId, pathwayStepId: step.id },
    });

    // ActivityLedger.
    await prisma.activityLedger.create({
      data: {
        userId,
        type: ActivityType.STEP_COMPLETED,
        referenceId: step.id,
        xp: 10,
      },
    });

    // Badge + UserBadge.
    const badge = await prisma.badge.create({
      data: {
        name: `e2e-badge-${userId}`,
        description: 'x',
        xpThreshold: 10,
      },
    });
    await prisma.userBadge.create({
      data: { userId, badgeId: badge.id },
    });

    // UserCareer.
    await prisma.userCareer.create({
      data: { userId, careerId: career.id },
    });

    // Opportunity + UserSavedOpportunity.
    const opportunity = await prisma.opportunity.create({
      data: {
        title: `e2e opp ${userId}`,
        type: 'INTERNSHIP',
        organisation: 'Acme',
        location: 'Remote',
        description: 'x',
        applyUrl: 'https://example.com',
      },
    });
    await prisma.userSavedOpportunity.create({
      data: { userId, opportunityId: opportunity.id },
    });

    // Notification + NotificationPreference.
    await prisma.notification.create({
      data: {
        userId,
        type: NotificationType.ROADMAP_UPDATED,
        category: NotificationCategory.ROADMAP_UPDATES,
        title: 'x',
        body: 'x',
      },
    });
    await prisma.notificationPreference.create({
      data: {
        userId,
        category: NotificationCategory.ROADMAP_UPDATES,
        inAppEnabled: true,
        emailEnabled: true,
      },
    });

    // ContentFeedback submitted by the user — survives deletion, links nulled.
    const feedback = await prisma.contentFeedback.create({
      data: {
        category: FeedbackCategory.INCORRECT_CONTENT,
        description: 'The salary data is wrong',
        userEmail: email,
        submittedById: userId,
        careerId: career.id,
      },
    });

    // DataExportRequest + DataExport.
    const exportRequest = await prisma.dataExportRequest.create({
      data: { userId },
    });
    await prisma.dataExport.create({
      data: {
        requestId: exportRequest.id,
        userId,
        status: DataExportStatus.PENDING,
      },
    });

    const cleanup = async () => {
      // Order: content first (feedback → career → field/pathway), then
      // staff content that doesn't cascade from User.
      await prisma.contentFeedback.deleteMany({
        where: { careerId: career.id },
      });
      await prisma.career.deleteMany({ where: { id: career.id } });
      await prisma.field.deleteMany({ where: { id: field.id } });
      await prisma.skill.deleteMany({ where: { id: skill.id } });
      await prisma.badge.deleteMany({ where: { id: badge.id } });
      await prisma.opportunity.deleteMany({ where: { id: opportunity.id } });
    };

    return { career, feedback, cleanup };
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NotificationService)
      .useValue(notificationMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);

    const config =
      app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
    apiPrefix = `/${resolveApiPrefix(config)}`;
    prisma = app.get(PrismaService);

    await app.listen(0, '127.0.0.1');
    wireNotificationMock();
  });

  afterEach(async () => {
    // Cascade: user delete removes every personal-data row this suite created.
    if (registeredIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: registeredIds } } });
      registeredIds.length = 0;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  // ── 1. happy path ─────────────────────────────────────────────────

  it('purges personal data, nulls staff references, writes placeholder', async () => {
    const { id, email, accessToken, refreshToken } = await registerFresh();
    const { career, feedback, cleanup } = await seedUserData(id, email);

    try {
      await deleteAccount(accessToken, {
        currentPassword: PASSWORD,
        confirm: DELETE_CONFIRMATION,
      }).expect(204);

      // Personal-data tables empty for this user.
      const personalTables = [
        prisma.userProfile,
        prisma.authIdentity,
        prisma.refreshToken,
        prisma.passwordResetToken,
        prisma.passwordResetOtp,
        prisma.emailVerificationOtp,
        prisma.emailChangeOtp,
        prisma.userSkill,
        prisma.userPathway,
        prisma.userPathwayStep,
        prisma.userTask,
        prisma.userTaskChecklistItem,
        prisma.userResourceCompletion,
        prisma.activityLedger,
        prisma.userBadge,
        prisma.userCareer,
        prisma.userSavedOpportunity,
        prisma.notification,
        prisma.notificationPreference,
        prisma.quizAttempt,
        prisma.dataExport,
        prisma.dataExportRequest,
      ] as const;
      for (const table of personalTables) {
        const count = await (
          table as unknown as {
            count(args: { where: { userId: string } }): Promise<number>;
          }
        ).count({ where: { userId: id } });
        expect(count).toBe(0);
      }

      // Placeholder user row.
      const user = await prisma.user.findUnique({ where: { id } });
      expect(user).not.toBeNull();
      expect(user!.email).toBe(`deleted-${id}@deleted.invalid`);
      expect(user!.deletedAt).not.toBeNull();
      expect(user!.passwordHash).toBeNull();
      expect(user!.analyticsEnabled).toBe(false);
      expect(user!.role).toBe(Role.USER);
      expect(user!.tokenVersion).toBe(1);

      // Old real address gone from the table.
      const oldEmailCount = await prisma.user.count({ where: { email } });
      expect(oldEmailCount).toBe(0);

      // ContentFeedback survives, links nulled.
      const surviving = await prisma.contentFeedback.findUnique({
        where: { id: feedback.id },
      });
      expect(surviving).not.toBeNull();
      expect(surviving!.description).toBe('The salary data is wrong');
      expect(surviving!.submittedById).toBeNull();
      expect(surviving!.userEmail).toBeNull();

      // Old access token → 401 SESSION_INVALID.
      const meRes = await request(app.getHttpServer())
        .get(`${apiPrefix}/auth/me`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);
      expect(meRes.body.code ?? meRes.body.error).toBe('SESSION_INVALID');

      // Old refresh token → 401.
      if (refreshToken) {
        await request(app.getHttpServer())
          .post(`${apiPrefix}/auth/refresh`)
          .send({ refreshToken })
          .expect(401);
      }

      // Career survives (staff content; this user was neither publisher nor
      // reviewer, so no FK is nulled).
      await expect(
        prisma.career.findUnique({ where: { id: career.id } }),
      ).resolves.not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  // ── 2. login after deletion matches wrong-password ────────────────

  it('login with the old email after deletion matches an unknown-email login', async () => {
    const { id, email, accessToken } = await registerFresh();
    const { cleanup } = await seedUserData(id, email);

    try {
      await deleteAccount(accessToken, {
        currentPassword: PASSWORD,
        confirm: DELETE_CONFIRMATION,
      }).expect(204);

      const afterDelete = await login(email, PASSWORD).expect(401);
      const unknown = await login(
        `never-registered-${Date.now()}@test.com`,
        PASSWORD,
      ).expect(401);

      expect(afterDelete.status).toBe(unknown.status);
      const stripTimestamp = ({
        timestamp: _t,
        ...rest
      }: {
        timestamp: string;
        [k: string]: unknown;
      }) => rest;
      expect(stripTimestamp(afterDelete.body)).toEqual(
        stripTimestamp(unknown.body),
      );
      expect(Object.keys(afterDelete.body).sort()).toEqual(
        Object.keys(unknown.body).sort(),
      );
    } finally {
      await cleanup();
    }
  });

  // ── 3. re-register with the old real address ──────────────────────

  it('re-register with the old real email creates a new account', async () => {
    const original = await registerFresh();
    const { cleanup } = await seedUserData(original.id, original.email);

    try {
      await deleteAccount(original.accessToken, {
        currentPassword: PASSWORD,
        confirm: DELETE_CONFIRMATION,
      }).expect(204);

      await request(app.getHttpServer())
        .post(`${apiPrefix}/auth/register`)
        .send({
          email: original.email,
          password: NEW_PASSWORD,
          firstName: 'Ada',
          lastName: 'Obi',
        })
        .expect(201);

      const newUser = await prisma.user.findUniqueOrThrow({
        where: { email: original.email },
      });
      expect(newUser.id).not.toBe(original.id);
      expect(newUser.deletedAt).toBeNull();
      registeredIds.push(newUser.id);

      const otp = await waitForOtp(original.email);
      await request(app.getHttpServer())
        .post(`${apiPrefix}/auth/verify-email`)
        .send({ email: original.email, otp })
        .expect(200);

      const relogin = await login(original.email, NEW_PASSWORD).expect(200);
      await request(app.getHttpServer())
        .get(`${apiPrefix}/auth/me`)
        .set('Authorization', `Bearer ${relogin.body.accessToken}`)
        .expect(200);
    } finally {
      await cleanup();
    }
  });

  // ── 4. staff refused ──────────────────────────────────────────────

  it('staff token → 403 STAFF_CANNOT_DELETE; row untouched', async () => {
    const registered = await registerFresh();
    await prisma.user.update({
      where: { id: registered.id },
      data: { role: Role.EDITOR },
    });

    // JWT still carries `role: 'USER'` (tokenVersion unchanged). The service
    // reads the DB row and rejects on role !== USER — that's the guard here.
    const res = await deleteAccount(registered.accessToken, {
      currentPassword: PASSWORD,
      confirm: DELETE_CONFIRMATION,
    }).expect(403);
    expect(res.body.code ?? res.body.error).toBe('STAFF_CANNOT_DELETE');

    const row = await prisma.user.findUnique({ where: { id: registered.id } });
    expect(row!.deletedAt).toBeNull();
    expect(row!.email).toBe(registered.email);
  });

  // ── 5. confirmation mismatch / missing ────────────────────────────

  it('confirm mismatch → 400 VALIDATION_ERROR with `confirm` field', async () => {
    const { id, accessToken } = await registerFresh();

    const res = await deleteAccount(accessToken, {
      currentPassword: PASSWORD,
      confirm: 'delete',
    }).expect(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.fields).toHaveProperty('confirm');

    const row = await prisma.user.findUnique({ where: { id } });
    expect(row!.deletedAt).toBeNull();
  });

  it('missing confirm → 400 VALIDATION_ERROR with `confirm` field', async () => {
    const { id, accessToken } = await registerFresh();

    const res = await deleteAccount(accessToken, {
      currentPassword: PASSWORD,
    }).expect(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.fields).toHaveProperty('confirm');

    const row = await prisma.user.findUnique({ where: { id } });
    expect(row!.deletedAt).toBeNull();
  });

  // ── 6. missing auth ──────────────────────────────────────────────

  it('missing bearer → 401', async () => {
    await request(app.getHttpServer())
      .delete(`${apiPrefix}/me/account`)
      .send({ currentPassword: PASSWORD, confirm: DELETE_CONFIRMATION })
      .expect(401);
  });

  // ── 7. wrong current password ─────────────────────────────────────

  it('wrong current password → 401 INVALID_CURRENT_PASSWORD; row untouched', async () => {
    const { id, accessToken } = await registerFresh();

    const res = await deleteAccount(accessToken, {
      currentPassword: 'definitely-wrong',
      confirm: DELETE_CONFIRMATION,
    }).expect(401);
    expect(res.body.code ?? res.body.error).toBe('INVALID_CURRENT_PASSWORD');

    const row = await prisma.user.findUnique({ where: { id } });
    expect(row!.deletedAt).toBeNull();
    expect(row!.email).not.toContain('@deleted.invalid');

    await request(app.getHttpServer())
      .get(`${apiPrefix}/auth/me`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import {
  ReviewDecision,
  RevisionStatus,
  Role,
} from '../../src/generated/prisma/client';

import { notificationMock, wireNotificationMock } from '../utils/auth';
import { registerRoles, RoleUsers } from '../utils/auth-roles';
import {
  cleanupSession,
  seedSession,
  SessionFixture,
} from '../utils/session-factory';

describe('GET /admin/sessions/:id/reviews — getSessionReviews (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let users: RoleUsers;

  const marker = `e2e-session-reviews-${Date.now()}`;
  const fixtures: SessionFixture[] = [];

  const reviewsUrl = (sessionId: string) =>
    `${apiPrefix}/admin/sessions/${sessionId}/reviews`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NotificationService)
      .useValue(notificationMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    apiPrefix = `/${resolveApiPrefix(
      app.get<ConfigService<EnvironmentVariables, true>>(ConfigService),
    )}`;
    prisma = app.get(PrismaService);
    await app.listen(0, '127.0.0.1');
    wireNotificationMock();

    users = await registerRoles(app, apiPrefix, prisma, {
      marker,
      roles: [Role.USER, Role.EDITOR, Role.REVIEWER],
    });
  });

  afterAll(async () => {
    for (const f of fixtures) await cleanupSession(prisma, f);
    await users.cleanup();
    await app.close();
  });

  it('returns reviews newest-first with real createdAt ordering', async () => {
    // The unit test only asserts the query carries orderBy: desc; this test
    // proves the DB actually returns rows in DESC order.
    const fixture = await seedSession(prisma, {
      marker: `${marker}-ordering`,
      createdById: users.ids[Role.EDITOR],
      contextId: null,
      createCareer: true,
      status: RevisionStatus.IN_REVIEW,
      revisions: [],
    });
    fixtures.push(fixture);

    const older = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const newer = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
    await prisma.review.createMany({
      data: [
        {
          sessionId: fixture.sessionId,
          revisionId: null,
          reviewerId: users.ids[Role.REVIEWER],
          decision: ReviewDecision.CHANGES_REQUESTED,
          note: 'older note',
          createdAt: older,
        },
        {
          sessionId: fixture.sessionId,
          revisionId: null,
          reviewerId: users.ids[Role.REVIEWER],
          decision: ReviewDecision.APPROVED,
          note: 'newer note',
          createdAt: newer,
        },
      ],
    });

    const res = await request(app.getHttpServer())
      .get(reviewsUrl(fixture.sessionId))
      .set('Authorization', `Bearer ${users.tokens[Role.EDITOR]}`)
      .expect(200);

    expect(res.body.sessionId).toBe(fixture.sessionId);
    expect(res.body.reviews).toHaveLength(2);
    expect(res.body.reviews[0].note).toBe('newer note');
    expect(res.body.reviews[1].note).toBe('older note');
    expect(res.body.reviews[0].decision).toBe(ReviewDecision.APPROVED);
    expect(res.body.reviews[1].decision).toBe(ReviewDecision.CHANGES_REQUESTED);
  });

  it('allows a REVIEWER who is not the creator to view reviews', async () => {
    // Unit test proves assertCanViewSession allows REVIEWER; e2e proves the
    // controller/RolesGuard do not add a creator-only restriction.
    const fixture = await seedSession(prisma, {
      marker: `${marker}-reviewer-allowed`,
      createdById: users.ids[Role.EDITOR],
      contextId: null,
      createCareer: true,
      status: RevisionStatus.IN_REVIEW,
      revisions: [],
    });
    fixtures.push(fixture);

    const res = await request(app.getHttpServer())
      .get(reviewsUrl(fixture.sessionId))
      .set('Authorization', `Bearer ${users.tokens[Role.REVIEWER]}`)
      .expect(200);

    expect(res.body.sessionId).toBe(fixture.sessionId);
    expect(Array.isArray(res.body.reviews)).toBe(true);
  });

  it('returns 403 with the FORBIDDEN envelope to a non-creator EDITOR', async () => {
    // Unit test proves the throw; e2e proves the exception filter's wire shape
    // and that the guard chain treats EDITOR as below REVIEWER.
    const fixture = await seedSession(prisma, {
      marker: `${marker}-editor-forbidden`,
      createdById: users.ids[Role.EDITOR],
      contextId: null,
      createCareer: true,
      status: RevisionStatus.IN_REVIEW,
      revisions: [],
    });
    fixtures.push(fixture);

    // A second EDITOR so the creator and the caller differ.
    const other = await registerRoles(app, apiPrefix, prisma, {
      marker: `${marker}-other-editor`,
      roles: [Role.EDITOR],
    });
    try {
      const res = await request(app.getHttpServer())
        .get(reviewsUrl(fixture.sessionId))
        .set('Authorization', `Bearer ${other.tokens[Role.EDITOR]}`)
        .expect(403);

      // Wire shape, not just status: the frontend relies on `code`.
      expect(res.body.code).toBe('FORBIDDEN');
    } finally {
      await other.cleanup();
    }
  });

  it('returns 404 with the SESSION_NOT_FOUND envelope for a missing session', async () => {
    // Unit test proves the throw; e2e proves route + param parsing + filter.
    const res = await request(app.getHttpServer())
      .get(reviewsUrl('00000000-0000-4000-8000-000000000000'))
      .set('Authorization', `Bearer ${users.tokens[Role.REVIEWER]}`)
      .expect(404);

    expect(res.body.code).toBe('SESSION_NOT_FOUND');
  });
});

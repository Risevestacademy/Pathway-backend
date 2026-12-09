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
  Role,
  RevisionStatus,
  ReviewDecision,
} from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';

describe('Admin sessions — GET /admin/sessions/mine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const userIds: string[] = [];
  const tokens = {} as Record<'editor' | 'otherEditor' | 'user', string>;
  let careerId: string;
  let editorId: string;
  let otherEditorId: string;
  let fieldId: string;
  let sessionId: string;
  let reviewId: string;

  const password = 'Password123!';
  const timestamp = Date.now();
  const marker = `e2e-mine-${timestamp}`;

  const mine = (query: Record<string, string>, token = tokens.editor) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/sessions/mine`)
      .query(query)
      .set('Authorization', `Bearer ${token}`);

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

    // Two editors (the creator and another editor) and a plain user.
    for (const role of [Role.EDITOR, Role.USER]) {
      const email = `${marker}-${role.toLowerCase()}@test.com`;
      const registered = await registerAndVerify(app, apiPrefix, {
        email,
        password,
      });
      userIds.push(registered.id);
      if (role === Role.EDITOR) editorId = registered.id;
      await prisma.user.update({
        where: { id: registered.id },
        data: { role },
      });
      const login = await request(app.getHttpServer())
        .post(`${apiPrefix}/auth/login`)
        .send({ email, password })
        .expect(200);
      tokens[role === Role.EDITOR ? 'editor' : 'user'] = (
        login.body as { accessToken: string }
      ).accessToken;
    }

    // A second editor, for the "other user's sessions don't appear" test.
    {
      const email = `${marker}-other-editor@test.com`;
      const registered = await registerAndVerify(app, apiPrefix, {
        email,
        password,
      });
      userIds.push(registered.id);
      otherEditorId = registered.id;
      await prisma.user.update({
        where: { id: registered.id },
        data: { role: Role.EDITOR },
      });
      const login = await request(app.getHttpServer())
        .post(`${apiPrefix}/auth/login`)
        .send({ email, password })
        .expect(200);
      tokens.otherEditor = (login.body as { accessToken: string }).accessToken;
    }

    fieldId = (
      await prisma.field.create({
        data: { name: `${marker} field`, slug: `${marker}-field` },
      })
    ).id;

    const career = await prisma.career.create({
      data: {
        slug: `${marker}-career`,
        title: `${marker} Career`,
        description: 'd',
        roleSummary: 'r',
        exampleActivities: [],
        fieldId,
        status: 'DRAFT',
      },
    });
    careerId = career.id;

    // The editor's session, in CHANGES_REQUESTED, with a review.
    const session = await prisma.revisionSession.create({
      data: {
        contextType: 'CAREER',
        contextId: careerId,
        status: RevisionStatus.CHANGES_REQUESTED,
        createdById: editorId,
        submittedAt: new Date('2026-12-08T11:30:00.000Z'),
      },
    });
    sessionId = session.id;

    await prisma.contentRevision.create({
      data: {
        careerId,
        contentId: careerId,
        contentType: 'CAREER',
        baseVersion: 0,
        snapshot: { schemaVersion: 1, career: { title: 'T' }, skills: [] },
        createdById: editorId,
        status: RevisionStatus.CHANGES_REQUESTED,
        sessionId,
      },
    });

    const review = await prisma.review.create({
      data: {
        sessionId,
        revisionId: null,
        reviewerId: otherEditorId, // the reviewer is the other editor
        decision: ReviewDecision.CHANGES_REQUESTED,
        note: 'Please cite a source for the description.',
        createdAt: new Date('2026-12-08T12:00:00.000Z'),
      },
    });
    reviewId = review.id;

    // A DRAFT session for the other editor, to test the creator scoping.
    await prisma.revisionSession.create({
      data: {
        contextType: 'CAREER',
        contextId: careerId,
        status: RevisionStatus.DRAFT,
        createdById: otherEditorId,
      },
    });
  });

  afterAll(async () => {
    if (sessionId) await prisma.review.deleteMany({ where: { sessionId } });
    if (careerId)
      await prisma.revisionSession.deleteMany({
        where: { contextId: careerId, contextType: 'CAREER' },
      });
    if (careerId)
      await prisma.contentRevision.deleteMany({ where: { careerId } });
    if (careerId) await prisma.career.deleteMany({ where: { id: careerId } });
    if (fieldId) await prisma.field.deleteMany({ where: { id: fieldId } });
    if (userIds.length)
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app?.close();
  });

  const query = () => ({ contextType: 'CAREER', contextId: careerId });

  it("returns the editor's sessions for the context, with the latest review", async () => {
    const response = await mine(query()).expect(200);

    expect(response.body.sessions).toHaveLength(1);
    const [s] = response.body.sessions;
    expect(s.id).toBe(sessionId);
    expect(s.status).toBe('CHANGES_REQUESTED');
    expect(s.revisionCount).toBe(1);
    expect(s.latestReview).toMatchObject({
      decision: 'CHANGES_REQUESTED',
      note: 'Please cite a source for the description.',
    });
    expect(typeof s.latestReview.reviewer).toBe('string');
    expect(s.latestReview.createdAt).toBe('2026-12-08T12:00:00.000Z');
  });

  it('excludes sessions created by other editors', async () => {
    const response = await mine(query()).expect(200);
    // The other editor's DRAFT session is not in the editor's list.
    expect(
      response.body.sessions.every((s: { id: string }) => s.id !== undefined),
    ).toBe(true);
    expect(response.body.sessions).toHaveLength(1);
  });

  it('returns an empty list for a context with no sessions by this user', async () => {
    const response = await mine({
      contextType: 'CAREER',
      contextId: '00000000-0000-4000-8000-000000000000',
    }).expect(200);
    expect(response.body).toEqual({ sessions: [] });
  });

  it('rejects an invalid contextType (400)', async () => {
    await mine({ contextType: 'INVALID', contextId: careerId }).expect(400);
  });

  it('rejects a non-UUID contextId (400)', async () => {
    await mine({ contextType: 'CAREER', contextId: 'not-a-uuid' }).expect(400);
  });

  it('returns 403 for a USER (below EDITOR)', async () => {
    await mine(query(), tokens.user).expect(403);
  });

  it('route order: GET /admin/sessions/mine hits listMySessions, not getSession("mine")', async () => {
    // If the route were after `:sessionId`, ParseUUIDPipe would 400 on "mine".
    // This asserts the 200-with-list, proving the route order.
    const response = await mine(query()).expect(200);
    expect(Array.isArray(response.body.sessions)).toBe(true);
  });

  it('a different editor sees only their own session', async () => {
    const response = await mine(query(), tokens.otherEditor).expect(200);
    // The other editor has the DRAFT session, not the CHANGES_REQUESTED one.
    expect(response.body.sessions).toHaveLength(1);
    expect(response.body.sessions[0].status).toBe('DRAFT');
    expect(response.body.sessions[0].latestReview).toBeNull();
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'crypto';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import { RevisionStatus, Role } from '../../src/generated/prisma/client';
import { notificationMock, wireNotificationMock } from '../utils/auth';
import { registerRoles, type RoleUsers } from '../utils/auth-roles';

describe('Admin team member roles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let staff: RoleUsers;
  let drafter: RoleUsers;
  const sessionIds: string[] = [];

  const marker = `e2e-team-roles-${Date.now()}`;

  const server = () => app.getHttpServer();

  const adminToken = () => staff.tokens[Role.ADMIN];

  const changeRole = (userId: string, role: string, token = adminToken()) =>
    request(server())
      .patch(`${apiPrefix}/admin/teams/members/${userId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role });

  const remove = (userId: string, token = adminToken()) =>
    request(server())
      .delete(`${apiPrefix}/admin/teams/members/${userId}`)
      .set('Authorization', `Bearer ${token}`);

  const get = (path: string, token: string) =>
    request(server())
      .get(`${apiPrefix}${path}`)
      .set('Authorization', `Bearer ${token}`);

  const activeRefreshTokens = (userId: string) =>
    prisma.refreshToken.count({ where: { userId, revokedAt: null } });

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

    staff = await registerRoles(app, apiPrefix, prisma, {
      marker,
      roles: [Role.ADMIN, Role.PUBLISHER, Role.REVIEWER, Role.EDITOR],
    });
    drafter = await registerRoles(app, apiPrefix, prisma, {
      marker: `${marker}-drafter`,
      roles: [Role.EDITOR],
    });
  });

  afterAll(async () => {
    await prisma.revisionSession.deleteMany({
      where: { id: { in: sessionIds } },
    });
    await drafter.cleanup();
    await staff.cleanup();
    await app.close();
  });

  it('changes a reviewer to an editor, applied on their next request', async () => {
    const reviewerId = staff.ids[Role.REVIEWER];
    const reviewerToken = staff.tokens[Role.REVIEWER];
    await get('/admin/feedback', reviewerToken).expect(200);
    expect(await activeRefreshTokens(reviewerId)).toBeGreaterThan(0);

    const response = await changeRole(reviewerId, Role.EDITOR).expect(200);

    expect(response.body).toEqual({
      id: reviewerId,
      email: staff.emails[Role.REVIEWER],
      name: 'Ada Obi',
      role: Role.EDITOR,
    });
    await get('/admin/feedback', reviewerToken).expect(403);
    await get('/admin/careers', reviewerToken).expect(200);
    expect(await activeRefreshTokens(reviewerId)).toBe(0);
  });

  it("removes an editor, whose next request is treated as a plain user's", async () => {
    const editorId = staff.ids[Role.EDITOR];
    const editorToken = staff.tokens[Role.EDITOR];
    await get('/admin/careers', editorToken).expect(200);

    await remove(editorId).expect(204);

    await get('/admin/careers', editorToken).expect(403);
    const me = await get('/auth/me', editorToken).expect(200);
    expect(me.body).toMatchObject({ id: editorId, role: Role.USER });
    expect(await activeRefreshTokens(editorId)).toBe(0);
    await remove(editorId).expect(404);
  });

  it('refuses removal while the member has an open session, leaving it owned', async () => {
    const drafterId = drafter.ids[Role.EDITOR];
    const session = await prisma.revisionSession.create({
      data: {
        contextType: 'CAREER',
        contextId: randomUUID(),
        status: RevisionStatus.DRAFT,
        createdById: drafterId,
      },
    });
    sessionIds.push(session.id);

    const refused = await remove(drafterId).expect(409);

    expect(refused.body).toMatchObject({
      code: 'MEMBER_HAS_OPEN_SESSIONS',
      details: { sessionIds: [session.id] },
    });
    await expect(
      prisma.revisionSession.findUniqueOrThrow({ where: { id: session.id } }),
    ).resolves.toMatchObject({ createdById: drafterId });
    await get('/admin/careers', drafter.tokens[Role.EDITOR]).expect(200);

    await prisma.revisionSession.update({
      where: { id: session.id },
      data: { status: RevisionStatus.PUBLISHED },
    });
    await remove(drafterId).expect(204);
  });

  it('refuses an admin changing or removing their own role', async () => {
    const adminId = staff.ids[Role.ADMIN];

    const changed = await changeRole(adminId, Role.EDITOR).expect(403);
    const removed = await remove(adminId).expect(403);

    expect(changed.body.code).toBe('CANNOT_CHANGE_OWN_ROLE');
    expect(removed.body.code).toBe('CANNOT_CHANGE_OWN_ROLE');
  });

  it('returns 403 to a non-admin', async () => {
    const publisherToken = staff.tokens[Role.PUBLISHER];
    const target = drafter.ids[Role.EDITOR];

    await changeRole(target, Role.REVIEWER, publisherToken).expect(403);
    await remove(target, publisherToken).expect(403);
  });

  it('rejects USER as a new role', async () => {
    const response = await changeRole(
      staff.ids[Role.PUBLISHER],
      Role.USER,
    ).expect(400);

    expect(response.body.error).toBe('VALIDATION_ERROR');
  });

  it('returns 404 MEMBER_NOT_FOUND for an unknown user', async () => {
    const response = await changeRole(randomUUID(), Role.EDITOR).expect(404);

    expect(response.body.code).toBe('MEMBER_NOT_FOUND');
  });
});

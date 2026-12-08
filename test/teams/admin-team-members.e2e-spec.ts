import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { createHash, randomBytes } from 'crypto';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import { Role } from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';
import { registerRoles, type RoleUsers } from '../utils/auth-roles';

type MemberBody = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
};

type MemberPage = { items: MemberBody[]; nextCursor: string | null };

describe('Admin team members (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let staff: RoleUsers;
  let inviteeId: string;

  const marker = `e2e-team-members-${Date.now()}`;

  const list = (
    query: Record<string, string | number>,
    token = staff.tokens[Role.ADMIN],
  ) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/teams/members`)
      .query(query)
      .set('Authorization', `Bearer ${token}`);

  // Follow the cursor to the end, so rows other suites add can't hide ours
  const listAll = async (query: Record<string, string> = {}) => {
    const items: MemberBody[] = [];
    let cursor: string | null = null;
    do {
      const response = await list({
        ...query,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      }).expect(200);
      const page = response.body as MemberPage;
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  };

  const roleOf = (items: MemberBody[], id: string) =>
    items.filter((item) => item.id === id).map((item) => item.role);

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
      roles: [Role.ADMIN, Role.EDITOR, Role.REVIEWER, Role.USER],
    });
  });

  afterAll(async () => {
    await prisma.staffInvite.deleteMany({
      where: { email: { startsWith: marker } },
    });
    if (inviteeId) await prisma.user.deleteMany({ where: { id: inviteeId } });
    await staff.cleanup();
    await app.close();
  });

  it('lists every staff member with their current role, and no plain users', async () => {
    const items = await listAll();

    expect(roleOf(items, staff.ids[Role.ADMIN])).toEqual([Role.ADMIN]);
    expect(roleOf(items, staff.ids[Role.EDITOR])).toEqual([Role.EDITOR]);
    expect(roleOf(items, staff.ids[Role.REVIEWER])).toEqual([Role.REVIEWER]);
    expect(roleOf(items, staff.ids[Role.USER])).toEqual([]);
    expect(items.some((item) => item.role === Role.USER)).toBe(false);
    expect(items.find((item) => item.id === staff.ids[Role.EDITOR])).toEqual({
      id: staff.ids[Role.EDITOR],
      email: staff.emails[Role.EDITOR],
      name: 'Ada Obi',
      role: Role.EDITOR,
    });
  });

  it('filters by role', async () => {
    const items = await listAll({ role: Role.EDITOR });

    expect(items.every((item) => item.role === Role.EDITOR)).toBe(true);
    expect(roleOf(items, staff.ids[Role.EDITOR])).toEqual([Role.EDITOR]);
    expect(roleOf(items, staff.ids[Role.REVIEWER])).toEqual([]);
  });

  it('lists a user who accepted an invite with their current role', async () => {
    const invitee = await registerAndVerify(app, apiPrefix, {
      email: `${marker}-invitee@test.com`,
    });
    inviteeId = invitee.id;
    const token = randomBytes(32).toString('hex');
    await prisma.staffInvite.create({
      data: {
        email: invitee.email,
        role: Role.PUBLISHER,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        invitedById: staff.ids[Role.ADMIN],
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    await request(app.getHttpServer())
      .post(`${apiPrefix}/auth/invites/accept`)
      .set('Authorization', `Bearer ${invitee.accessToken}`)
      .send({ token })
      .expect(200);
    expect(roleOf(await listAll(), invitee.id)).toEqual([Role.PUBLISHER]);

    await prisma.user.update({
      where: { id: invitee.id },
      data: { role: Role.REVIEWER },
    });
    expect(roleOf(await listAll(), invitee.id)).toEqual([Role.REVIEWER]);
  });

  it.each([Role.EDITOR, Role.REVIEWER])('returns 403 to %s', async (role) => {
    const response = await list({}, staff.tokens[role]).expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
  });

  it.each([
    ['a USER role filter', { role: Role.USER }],
    ['a limit above 100', { limit: 101 }],
  ])('returns 400 for %s', async (_label, query) => {
    const response = await list(query).expect(400);

    expect(response.body.error).toBe('VALIDATION_ERROR');
  });

  it('returns 400 INVALID_CURSOR for a malformed cursor', async () => {
    const response = await list({ cursor: 'not-a-cursor' }).expect(400);

    expect(response.body.code).toBe('INVALID_CURSOR');
  });

  it('tags every team route Admin - Teams in the OpenAPI document', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const teamOperations = Object.entries(document.paths)
      .filter(([path]) => path.includes('/admin/teams/'))
      .flatMap(([, operations]) =>
        Object.values(operations as Record<string, { tags?: string[] }>),
      );

    expect(teamOperations).toHaveLength(4);
    expect(
      teamOperations.every(
        (operation) => operation.tags?.join() === 'Admin - Teams',
      ),
    ).toBe(true);
  });
});

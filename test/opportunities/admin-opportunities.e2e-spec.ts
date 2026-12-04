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
  OpportunityType,
  OpportunityVerification,
  Role,
} from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';

type ListBody = {
  items: Array<{
    id: string;
    status: string;
    verification: string;
    verifier: { id: string; name: string | null } | null;
    verifiedAt: string | null;
    lastCheckedAt: string | null;
  }>;
  total: number;
  page: number;
  limit: number;
};

describe('Admin opportunities (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const userIds: string[] = [];
  const tokens = {} as Record<Role, string>;
  const users = {} as Record<Role, string>;
  const careerIds: string[] = [];
  let fieldId: string;
  const ids: Record<string, string> = {};

  const password = 'Password123!';
  const marker = `e2e-admin-opps-${Date.now()}`;
  const day = 24 * 60 * 60 * 1000;

  // Counts only this suite's listings, so other suites running at the same
  // time cannot change the result
  const countMine = () =>
    prisma.opportunity.count({
      where: { organisation: { startsWith: marker } },
    });

  const adminList = (
    query: Record<string, string | number> = {},
    token = tokens[Role.EDITOR],
  ) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/opportunities`)
      .query(query)
      .set('Authorization', `Bearer ${token}`);

  const create = (body: Record<string, unknown>, token = tokens[Role.EDITOR]) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/admin/opportunities`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const edit = (
    id: string,
    body: Record<string, unknown>,
    token = tokens[Role.EDITOR],
  ) =>
    request(app.getHttpServer())
      .patch(`${apiPrefix}/admin/opportunities/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const validBody = (overrides: Record<string, unknown> = {}) => ({
    title: `Created ${marker}`,
    type: OpportunityType.INTERNSHIP,
    organisation: `${marker} Org`,
    location: 'Remote',
    description: 'A listing created through the API.',
    applyUrl: 'https://example.com/apply',
    audience: ['Students'],
    deadline: new Date(Date.now() + 30 * day).toISOString(),
    careerIds: [careerIds[0]],
    ...overrides,
  });

  const seedListing = async (
    label: string,
    data: Partial<
      Parameters<PrismaService['opportunity']['create']>[0]['data']
    > = {},
  ) => {
    const created = await prisma.opportunity.create({
      data: {
        title: `${label} ${marker}`,
        type: OpportunityType.JOB,
        organisation: `${marker} Org`,
        location: 'Remote',
        description: `Description for ${label}`,
        applyUrl: 'https://example.com/apply',
        audience: ['Students'],
        deadline: new Date(Date.now() + 30 * day),
        verification: OpportunityVerification.VERIFIED,
        verifiedAt: new Date(),
        lastCheckedAt: new Date(),
        careers: { create: [{ careerId: careerIds[0] }] },
        ...data,
      },
    });
    ids[label] = created.id;

    return created;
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
    apiPrefix = `/${resolveApiPrefix(
      app.get<ConfigService<EnvironmentVariables, true>>(ConfigService),
    )}`;
    prisma = app.get(PrismaService);
    await app.listen(0, '127.0.0.1');

    wireNotificationMock();

    for (const role of [Role.USER, Role.EDITOR, Role.REVIEWER]) {
      const email = `${marker}-${role.toLowerCase()}@test.com`;
      const registered = await registerAndVerify(app, apiPrefix, {
        email,
        password,
      });
      userIds.push(registered.id);
      users[role] = registered.id;
      await prisma.user.update({
        where: { id: registered.id },
        data: { role },
      });
      const login = await request(app.getHttpServer())
        .post(`${apiPrefix}/auth/login`)
        .send({ email, password })
        .expect(200);
      tokens[role] = (login.body as { accessToken: string }).accessToken;
    }

    const field = await prisma.field.create({
      data: { name: `Field ${marker}`, slug: `field-${marker}` },
    });
    fieldId = field.id;
    for (const title of ['Alpha', 'Beta']) {
      const career = await prisma.career.create({
        data: {
          slug: `${title.toLowerCase()}-${marker}`,
          title: `${title} ${marker}`,
          description: `${title} career`,
          fieldId,
        },
      });
      careerIds.push(career.id);
    }

    await seedListing('verified-dated');
    await seedListing('draft', {
      verification: OpportunityVerification.DRAFT,
      verifiedAt: null,
      lastCheckedAt: null,
    });
    await seedListing('withdrawn', {
      verification: OpportunityVerification.WITHDRAWN,
    });
    await seedListing('rolling', {
      deadline: null,
      deadlineUnknown: true,
      type: OpportunityType.FELLOWSHIP,
      lastCheckedAt: new Date(Date.now() - 40 * day),
      verifiedBy: { connect: { id: users[Role.REVIEWER] } },
    });
    await seedListing('closing-soon', {
      deadline: new Date(Date.now() + 3 * day),
    });
    await seedListing('closed', { deadline: new Date(Date.now() - day) });
    await seedListing('two-careers', {
      careers: {
        create: [{ careerId: careerIds[1] }, { careerId: careerIds[0] }],
      },
    });
  });

  afterAll(async () => {
    await prisma.opportunity.deleteMany({
      where: { organisation: { startsWith: marker } },
    });
    await prisma.career.deleteMany({ where: { id: { in: careerIds } } });
    await prisma.field.deleteMany({ where: { id: fieldId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('authorization', () => {
    it('returns 401 without an access token on every route', async () => {
      await request(app.getHttpServer())
        .get(`${apiPrefix}/admin/opportunities`)
        .expect(401);
      await request(app.getHttpServer())
        .post(`${apiPrefix}/admin/opportunities`)
        .send(validBody())
        .expect(401);
      await request(app.getHttpServer())
        .patch(`${apiPrefix}/admin/opportunities/${ids['draft']}`)
        .send({ title: 'x' })
        .expect(401);
    });

    it('returns 403 to a user with no staff role, and writes nothing', async () => {
      const before = await countMine();

      await adminList({}, tokens[Role.USER]).expect(403);
      await create(validBody(), tokens[Role.USER]).expect(403);
      await edit(ids['draft'], { title: 'Hijacked' }, tokens[Role.USER]).expect(
        403,
      );

      expect(await countMine()).toBe(before);
      const draft = await prisma.opportunity.findUniqueOrThrow({
        where: { id: ids['draft'] },
      });
      expect(draft.title).toBe(`draft ${marker}`);
    });
  });

  describe('GET /admin/opportunities', () => {
    it('lists listings in every verification state', async () => {
      const response = await adminList({ limit: 100 }).expect(200);
      const listed = (response.body as ListBody).items.map((item) => item.id);

      expect(listed).toEqual(
        expect.arrayContaining([
          ids['verified-dated'],
          ids['draft'],
          ids['withdrawn'],
        ]),
      );
    });

    it('filters by verification', async () => {
      const response = await adminList({
        verification: 'DRAFT',
        limit: 100,
      }).expect(200);
      const { items } = response.body as ListBody;

      expect(items.every((item) => item.verification === 'DRAFT')).toBe(true);
      expect(items.map((item) => item.id)).toContain(ids['draft']);
      expect(items.map((item) => item.id)).not.toContain(ids['verified-dated']);
    });

    it('filters by type', async () => {
      const response = await adminList({
        type: 'FELLOWSHIP',
        limit: 100,
      }).expect(200);
      const listed = (response.body as ListBody).items.map((item) => item.id);

      expect(listed).toContain(ids['rolling']);
      expect(listed).not.toContain(ids['verified-dated']);
    });

    it.each([
      ['ROLLING', 'rolling', ['verified-dated', 'closing-soon', 'closed']],
      ['CLOSING_SOON', 'closing-soon', ['verified-dated', 'rolling', 'closed']],
      ['CLOSED', 'closed', ['verified-dated', 'rolling', 'closing-soon']],
      ['OPEN', 'verified-dated', ['rolling', 'closing-soon', 'closed']],
    ])('filters by derived status %s', async (status, included, excluded) => {
      const response = await adminList({ status, limit: 100 }).expect(200);
      const { items } = response.body as ListBody;
      const listed = items.map((item) => item.id);

      expect(items.every((item) => item.status === status)).toBe(true);
      expect(listed).toContain(ids[included]);
      for (const label of excluded) {
        expect(listed).not.toContain(ids[label]);
      }
    });

    it('filters to listings whose last check is older than a number of days', async () => {
      const response = await adminList({
        lastCheckedOlderThanDays: 30,
        limit: 100,
      }).expect(200);
      const listed = (response.body as ListBody).items.map((item) => item.id);

      expect(listed).toContain(ids['rolling']);
      expect(listed).toContain(ids['draft']);
      expect(listed).not.toContain(ids['verified-dated']);
    });

    it('returns the verifier, verified time and last-checked time', async () => {
      const response = await adminList({
        status: 'ROLLING',
        limit: 100,
      }).expect(200);
      const item = (response.body as ListBody).items.find(
        (listed) => listed.id === ids['rolling'],
      );

      expect(item).toMatchObject({
        verification: 'VERIFIED',
        verifier: { id: users[Role.REVIEWER] },
      });
      expect(item?.verifiedAt).toEqual(expect.any(String));
      expect(item?.lastCheckedAt).toEqual(expect.any(String));
    });

    it('paginates, newest first, with the page and limit echoed', async () => {
      const first = await adminList({ page: 1, limit: 2 }).expect(200);
      const second = await adminList({ page: 2, limit: 2 }).expect(200);
      const firstBody = first.body as ListBody;
      const secondBody = second.body as ListBody;

      expect(firstBody).toMatchObject({ page: 1, limit: 2 });
      expect(secondBody).toMatchObject({ page: 2, limit: 2 });
      expect(firstBody.total).toBeGreaterThanOrEqual(7);
      expect(firstBody.items).toHaveLength(2);
      const listed = [...firstBody.items, ...secondBody.items].map(
        (item) => item.id,
      );
      expect(new Set(listed).size).toBe(listed.length);
    });

    it.each([
      ['an unknown status', { status: 'BOGUS' }],
      ['an unknown verification', { verification: 'BOGUS' }],
      ['a page below 1', { page: 0 }],
      ['a limit above 100', { limit: 101 }],
      ['a negative number of days', { lastCheckedOlderThanDays: -1 }],
    ])('returns 400 for %s', async (_label, query) => {
      await adminList(query).expect(400);
    });
  });

  describe('POST /admin/opportunities', () => {
    it('creates a DRAFT with the caller as creator and the careers linked', async () => {
      const response = await create(
        validBody({ careerIds: [careerIds[0], careerIds[1]] }),
      ).expect(201);

      const body = response.body as {
        id: string;
        verification: string;
        createdById: string;
        careers: Array<{ id: string }>;
      };
      ids['created'] = body.id;

      expect(body).toMatchObject({
        verification: 'DRAFT',
        createdById: users[Role.EDITOR],
        verifier: null,
      });
      expect(body.careers.map((career) => career.id).sort()).toEqual(
        [careerIds[0], careerIds[1]].sort(),
      );
      const row = await prisma.opportunity.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(row).toMatchObject({
        verification: OpportunityVerification.DRAFT,
        createdById: users[Role.EDITOR],
        verifiedById: null,
        verifiedAt: null,
      });
    });

    it('rejects a creator or verification sent by the client, and creates nothing', async () => {
      const title = `Spoofed ${marker}`;
      await create(
        validBody({
          title,
          createdById: users[Role.REVIEWER],
          verification: 'VERIFIED',
          verifiedById: users[Role.REVIEWER],
        }),
      ).expect(400);

      expect(await prisma.opportunity.count({ where: { title } })).toBe(0);
    });

    it('accepts a rolling listing', async () => {
      const response = await create(
        validBody({ deadline: undefined, deadlineUnknown: true }),
      ).expect(201);

      expect(response.body).toMatchObject({
        status: 'ROLLING',
        deadline: null,
        deadlineUnknown: true,
      });
    });

    it('accepts a draft with no careers, audience or deadline yet', async () => {
      const { audience, deadline, careerIds: linked, ...minimal } = validBody();
      void audience;
      void deadline;
      void linked;

      await create(minimal).expect(201);
    });

    it('returns 400 when a required field is missing', async () => {
      const { title, ...withoutTitle } = validBody();
      void title;

      await create(withoutTitle).expect(400);
    });

    it('returns 400 for an apply URL that is not an http(s) URL', async () => {
      await create(validBody({ applyUrl: 'not a url' })).expect(400);
    });

    it('returns 400 DEADLINE_AND_UNKNOWN for both a deadline and deadlineUnknown', async () => {
      const before = await countMine();

      const response = await create(
        validBody({ deadlineUnknown: true }),
      ).expect(400);

      expect(response.body).toMatchObject({ code: 'DEADLINE_AND_UNKNOWN' });
      expect(await countMine()).toBe(before);
    });

    it('returns 400 CAREER_NOT_FOUND for a career that does not exist', async () => {
      const response = await create(
        validBody({ careerIds: ['00000000-0000-4000-8000-000000000000'] }),
      ).expect(400);

      expect(response.body).toMatchObject({ code: 'CAREER_NOT_FOUND' });
    });
  });

  describe('PATCH /admin/opportunities/:id', () => {
    it('edits the fields and leaves a verified listing verified', async () => {
      const before = await prisma.opportunity.findUniqueOrThrow({
        where: { id: ids['verified-dated'] },
      });

      const response = await edit(ids['verified-dated'], {
        title: `Edited ${marker}`,
        location: 'Abuja',
      }).expect(200);

      expect(response.body).toMatchObject({
        title: `Edited ${marker}`,
        location: 'Abuja',
        verification: 'VERIFIED',
      });
      const after = await prisma.opportunity.findUniqueOrThrow({
        where: { id: ids['verified-dated'] },
      });
      expect(after).toMatchObject({
        verification: OpportunityVerification.VERIFIED,
        verifiedById: before.verifiedById,
        verifiedAt: before.verifiedAt,
        createdById: before.createdById,
      });
    });

    it('rejects verification or a creator sent by the client, and changes nothing', async () => {
      await edit(ids['draft'], {
        title: `Still a draft ${marker}`,
        verification: 'VERIFIED',
        createdById: users[Role.REVIEWER],
      }).expect(400);

      const row = await prisma.opportunity.findUniqueOrThrow({
        where: { id: ids['draft'] },
      });
      expect(row.title).not.toBe(`Still a draft ${marker}`);
      expect(row).toMatchObject({
        verification: OpportunityVerification.DRAFT,
        createdById: null,
      });
    });

    it('replaces the career set', async () => {
      await edit(ids['draft'], { careerIds: [careerIds[1]] }).expect(200);

      const links = await prisma.opportunityCareer.findMany({
        where: { opportunityId: ids['draft'] },
      });
      expect(links.map((link) => link.careerId)).toEqual([careerIds[1]]);
    });

    it('lets a draft be edited into an incomplete state', async () => {
      await edit(ids['draft'], { careerIds: [], audience: [] }).expect(200);
    });

    it('refuses to remove the last career of a verified listing, and changes nothing', async () => {
      const response = await edit(ids['closing-soon'], {
        title: 'Should not be saved',
        careerIds: [],
      }).expect(400);

      expect(response.body).toMatchObject({
        code: 'OPPORTUNITY_INCOMPLETE',
        details: {
          problems: [expect.objectContaining({ code: 'MISSING_CAREER_LINK' })],
        },
      });
      const row = await prisma.opportunity.findUniqueOrThrow({
        where: { id: ids['closing-soon'] },
        include: { careers: true },
      });
      expect(row.title).toBe(`closing-soon ${marker}`);
      expect(row.careers).toHaveLength(1);
    });

    it('refuses to clear the audience of a verified listing', async () => {
      const response = await edit(ids['closed'], { audience: [] }).expect(400);

      expect(response.body).toMatchObject({ code: 'OPPORTUNITY_INCOMPLETE' });
    });

    it('refuses to clear the deadline of a verified listing unless it becomes rolling', async () => {
      await edit(ids['closed'], { deadline: null }).expect(400);

      await edit(ids['closed'], {
        deadline: null,
        deadlineUnknown: true,
      }).expect(200);
    });

    it('returns 400 for both a deadline and deadlineUnknown', async () => {
      const response = await edit(ids['rolling'], {
        deadline: new Date(Date.now() + day).toISOString(),
      }).expect(400);

      expect(response.body).toMatchObject({ code: 'DEADLINE_AND_UNKNOWN' });
    });

    it('returns 400 for a field that cannot be empty', async () => {
      await edit(ids['draft'], { title: null }).expect(400);
    });

    it('returns 404 for a listing that does not exist', async () => {
      await edit('00000000-0000-4000-8000-000000000000', {
        title: 'x',
      }).expect(404);
    });

    it('returns 400 for an id that is not a UUID', async () => {
      await edit('not-a-uuid', { title: 'x' }).expect(400);
    });
  });

  describe('public endpoints', () => {
    const publicList = () =>
      request(app.getHttpServer())
        .get(`${apiPrefix}/opportunities`)
        .query({ search: marker, limit: 50 });

    it('never shows a draft or a withdrawn listing', async () => {
      const response = await publicList().expect(200);
      const listed = (response.body as Array<{ id: string }>).map(
        (item) => item.id,
      );

      expect(listed).not.toContain(ids['draft']);
      expect(listed).not.toContain(ids['withdrawn']);
      expect(listed).not.toContain(ids['created']);
      expect(listed).toContain(ids['verified-dated']);
    });

    it('returns the career tags on directory cards', async () => {
      const response = await publicList().expect(200);
      const card = (
        response.body as Array<{
          id: string;
          careers: Array<{ id: string; title: string }>;
        }>
      ).find((item) => item.id === ids['two-careers']);

      expect(card?.careers).toEqual([
        { id: careerIds[0], title: `Alpha ${marker}` },
        { id: careerIds[1], title: `Beta ${marker}` },
      ]);
    });

    it('shows a rolling listing as ROLLING', async () => {
      const response = await publicList().expect(200);
      const card = (
        response.body as Array<{ id: string; status: string }>
      ).find((item) => item.id === ids['rolling']);

      expect(card?.status).toBe('ROLLING');
    });

    it('does not expose the staff fields', async () => {
      const response = await publicList().expect(200);
      const text = JSON.stringify(response.body);

      expect(text).not.toContain('createdById');
      expect(text).not.toContain('verifiedAt');
      expect(text).not.toContain('lastCheckedAt');
      expect(text).not.toContain('verifier');
    });
  });
});

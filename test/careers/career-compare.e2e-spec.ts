import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import {
  OutlookType,
  SkillImportance,
  UserSkillStatus,
} from '../../src/generated/prisma/client';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import {
  cleanupUsers,
  notificationMock,
  registerAndVerify,
  RegisteredUser,
  wireNotificationMock,
} from '../utils/auth';
import { CatalogFixture, cleanupCatalog, seedCatalog } from '../utils/catalog';

describe('Career comparison (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let catalog: CatalogFixture;
  let user: RegisteredUser;
  const skillIds: string[] = [];
  let haveSkillId: string;
  let profileSkillId: string;
  let sourceId: string;

  const marker = `e2e-career-compare-${Date.now()}`;
  const sourceCheckedAt = new Date('2026-05-01T00:00:00.000Z');
  const unknownId = '00000000-0000-4000-8000-000000000000';

  const compare = (ids: string) =>
    request(app.getHttpServer()).get(`${apiPrefix}/careers/compare`).query({
      ids,
    });

  const salary = (careerId: string, currency: string) => ({
    careerId,
    type: OutlookType.SALARY,
    geography: 'Lagos, Nigeria',
    period: 'Q2 2025',
    median: '4500000',
    currency,
    payPeriod: 'year',
    experienceLevel: 'entry-level',
  });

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

    catalog = await seedCatalog(prisma, { suffix: marker });
    user = await registerAndVerify(app, apiPrefix, {
      email: `${marker}@test.com`,
    });

    const makeSkill = async (name: string) => {
      const skill = await prisma.skill.create({
        data: { name: `${name} ${marker}` },
      });
      skillIds.push(skill.id);
      return skill.id;
    };

    haveSkillId = await makeSkill('E2E Have');
    const dontHaveSkillId = await makeSkill('E2E DontHave');
    const notSureSkillId = await makeSkill('E2E NotSure');
    profileSkillId = await makeSkill('E2E Profile');

    for (const skillId of skillIds) {
      await prisma.careerSkill.create({
        data: {
          careerId: catalog.publishedCareerId,
          skillId,
          importance: SkillImportance.REQUIRED,
        },
      });
    }

    await prisma.userSkill.createMany({
      data: [
        { userId: user.id, skillId: haveSkillId, status: UserSkillStatus.HAVE },
        {
          userId: user.id,
          skillId: dontHaveSkillId,
          status: UserSkillStatus.DONT_HAVE,
        },
        {
          userId: user.id,
          skillId: notSureSkillId,
          status: UserSkillStatus.NOT_SURE,
          onProfile: false,
        },
        {
          userId: user.id,
          skillId: profileSkillId,
          status: UserSkillStatus.DONT_HAVE,
          onProfile: true,
        },
      ],
    });

    const source = await prisma.source.create({
      data: {
        name: 'Local salary survey',
        url: 'https://example.com/salaries',
        lastCheckedAt: sourceCheckedAt,
      },
    });
    sourceId = source.id;

    await prisma.outlookData.createMany({
      data: [
        { ...salary(catalog.publishedCareerId, 'NGN'), sourceId },
        salary(catalog.secondPublishedCareerId, 'USD'),
      ],
    });
  });

  afterAll(async () => {
    if (prisma) {
      if (catalog) await cleanupCatalog(prisma, catalog);
      if (sourceId)
        await prisma.source.delete({ where: { id: sourceId } }).catch(() => {});
      if (user) await cleanupUsers(prisma, [user.id]);
      if (skillIds.length)
        await prisma.skill
          .deleteMany({ where: { id: { in: skillIds } } })
          .catch(() => {});
    }
    if (app) await app.close();
  });

  it('returns both published careers in the order of ids, with no skillMatch for anonymous callers', async () => {
    const ids = [catalog.secondPublishedCareerId, catalog.publishedCareerId];

    const res = await compare(ids.join(',')).expect(200);

    expect(res.body.careers.map(({ id }: { id: string }) => id)).toEqual(ids);
    expect(
      res.body.careers.map(
        ({ skillMatch }: { skillMatch: unknown }) => skillMatch,
      ),
    ).toEqual([null, null]);
    expect(res.body.careers[0].pathway).toEqual({
      stepCount: 3,
      stageCount: 2,
      firstStep: { id: expect.any(String), title: 'Step 1' },
    });
    expect(res.body.outlook).toEqual({
      salary: { comparable: false, reasons: ['CURRENCY'] },
      demand: { comparable: false, reasons: ['MISSING_VALUE'] },
    });
  });

  it('includes the source object on an outlook figure, and null when absent', async () => {
    const res = await compare(
      `${catalog.publishedCareerId},${catalog.secondPublishedCareerId}`,
    ).expect(200);

    expect(res.body.careers[0].salary.source).toEqual({
      id: sourceId,
      name: 'Local salary survey',
      url: 'https://example.com/salaries',
      lastCheckedAt: sourceCheckedAt.toISOString(),
    });
    expect(res.body.careers[1].salary.source).toBeNull();
  });

  it('matches only HAVE or on-profile skills and omits percentage', async () => {
    const res = await compare(
      `${catalog.publishedCareerId},${catalog.secondPublishedCareerId}`,
    )
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    const match = res.body.careers[0].skillMatch;
    expect(match.requiredSkillCount).toBe(4);
    expect(
      match.matchedRequiredSkills.map(({ id }: { id: string }) => id).sort(),
    ).toEqual([haveSkillId, profileSkillId].sort());
    expect(match).not.toHaveProperty('percentage');

    expect(res.body.careers[1].skillMatch).toEqual({
      matchedRequiredSkills: [],
      requiredSkillCount: 0,
      niceToHaveSkills: [],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/"percentage"/);
  });

  it('serves the anonymous comparison and sets X-Auth-Status for an invalid token', async () => {
    const response = await request(app.getHttpServer())
      .get(`${apiPrefix}/careers/compare`)
      .query({
        ids: [catalog.publishedCareerId, catalog.secondPublishedCareerId],
      }) // ← ADD THIS
      .set('Authorization', 'Bearer not-a-real-jwt')
      .expect(200);

    expect(response.headers['x-auth-status']).toBe('invalid');

    const careers = response.body.careers as Array<{ skillMatch: unknown }>;
    expect(careers).toHaveLength(2);
    for (const career of careers) {
      expect(career.skillMatch).toBeNull();
    }
  });

  it.each([
    ['one id', () => catalog.publishedCareerId],
    [
      'three ids',
      () =>
        [
          catalog.publishedCareerId,
          catalog.secondPublishedCareerId,
          catalog.draftCareerId,
        ].join(','),
    ],
    [
      'the same id twice',
      () => `${catalog.publishedCareerId},${catalog.publishedCareerId}`,
    ],
    ['a non-UUID id', () => `${catalog.publishedCareerId},not-a-uuid`],
  ])('returns 400 for %s', async (_, ids) => {
    const res = await compare(ids()).expect(400);

    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['a draft', () => catalog.draftCareerId],
    ['a retired', () => catalog.retiredCareerId],
    ['an unknown', () => unknownId],
  ])('returns 404 when either career is %s career', async (_, otherId) => {
    await compare(`${catalog.publishedCareerId},${otherId()}`).expect(404);
  });

  it('does not collide with GET /careers/:id', async () => {
    const res = await request(app.getHttpServer())
      .get(`${apiPrefix}/careers/compare`)
      .expect(400);

    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(res.body.fields).toHaveProperty('ids');

    await request(app.getHttpServer())
      .get(`${apiPrefix}/careers/${catalog.publishedCareerId}`)
      .expect(200);
  });
});

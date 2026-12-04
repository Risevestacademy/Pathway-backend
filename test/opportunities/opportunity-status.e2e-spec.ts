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

const { DRAFT, VERIFIED, WITHDRAWN } = OpportunityVerification;

type StatusBody = {
  id: string;
  verification: OpportunityVerification;
  verifiedById: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
};

type ErrorBody = {
  code: string;
  details?: { from?: string; to?: string; problems?: { code: string }[] };
};

describe('Opportunity status (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const userIds: string[] = [];
  const tokens = {} as Record<Role, string>;
  const users = {} as Record<Role, string>;
  let careerId: string;
  let fieldId: string;

  const password = 'Password123!';
  const marker = `e2e-opp-status-${Date.now()}`;
  const day = 24 * 60 * 60 * 1000;
  let counter = 0;

  const setStatus = (
    id: string,
    body: Record<string, unknown>,
    token = tokens[Role.REVIEWER],
  ) =>
    request(app.getHttpServer())
      .patch(`${apiPrefix}/admin/opportunities/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const publicDetail = (id: string) =>
    request(app.getHttpServer()).get(`${apiPrefix}/opportunities/${id}`);

  const seed = async (
    overrides: {
      verification?: OpportunityVerification;
      verifiedAt?: Date | null;
      lastCheckedAt?: Date | null;
      deadline?: Date | null;
      deadlineUnknown?: boolean;
      audience?: string[];
      // null leaves the creator empty, like an older row
      creatorId?: string | null;
      verifierId?: string;
    } = {},
    withCareer = true,
  ) => {
    counter += 1;
    const { creatorId = users[Role.EDITOR], verifierId, ...fields } = overrides;
    const created = await prisma.opportunity.create({
      data: {
        title: `Listing ${counter} ${marker}`,
        type: OpportunityType.JOB,
        organisation: `${marker} Org`,
        location: 'Remote',
        description: 'A listing for the status tests.',
        applyUrl: 'https://example.com/apply',
        audience: ['Students'],
        deadline: new Date(Date.now() + 30 * day),
        verification: DRAFT,
        ...(creatorId && { createdBy: { connect: { id: creatorId } } }),
        ...(verifierId && { verifiedBy: { connect: { id: verifierId } } }),
        ...(withCareer && { careers: { create: [{ careerId }] } }),
        ...fields,
      },
    });

    return created.id;
  };

  const rowOf = (id: string) =>
    prisma.opportunity.findUniqueOrThrow({ where: { id } });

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

    for (const role of [Role.USER, Role.EDITOR, Role.REVIEWER, Role.ADMIN]) {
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
    const career = await prisma.career.create({
      data: {
        slug: `career-${marker}`,
        title: `Career ${marker}`,
        description: 'Career for the status tests',
        fieldId,
      },
    });
    careerId = career.id;
  });

  afterAll(async () => {
    await prisma.opportunity.deleteMany({
      where: { organisation: { startsWith: marker } },
    });
    await prisma.career.deleteMany({ where: { id: careerId } });
    await prisma.field.deleteMany({ where: { id: fieldId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('authorization', () => {
    it('returns 401 without an access token', async () => {
      const id = await seed();

      await request(app.getHttpServer())
        .patch(`${apiPrefix}/admin/opportunities/${id}/status`)
        .send({ verification: VERIFIED })
        .expect(401);
    });

    it('returns 403 to a user and to an editor, and changes nothing', async () => {
      const id = await seed();

      await setStatus(id, { verification: VERIFIED }, tokens[Role.USER]).expect(
        403,
      );
      await setStatus(
        id,
        { verification: VERIFIED },
        tokens[Role.EDITOR],
      ).expect(403);
      await setStatus(id, { markChecked: true }, tokens[Role.EDITOR]).expect(
        403,
      );

      expect(await rowOf(id)).toMatchObject({
        verification: DRAFT,
        verifiedById: null,
        lastCheckedAt: null,
      });
    });
  });

  describe('verify', () => {
    it('verifies a complete draft, records the reviewer and the time, and makes it public', async () => {
      const id = await seed();
      await publicDetail(id).expect(404);

      const response = await setStatus(id, { verification: VERIFIED }).expect(
        200,
      );
      const body = response.body as StatusBody;

      expect(body).toMatchObject({
        id,
        verification: VERIFIED,
        verifiedById: users[Role.REVIEWER],
      });
      expect(body.verifiedAt).not.toBeNull();
      expect(body).not.toHaveProperty('createdById');
      expect(await rowOf(id)).toMatchObject({
        verification: VERIFIED,
        verifiedById: users[Role.REVIEWER],
        createdById: users[Role.EDITOR],
      });
      await publicDetail(id).expect(200);
    });

    it('verifies a rolling listing', async () => {
      const id = await seed({ deadline: null, deadlineUnknown: true });

      await setStatus(id, { verification: VERIFIED }).expect(200);
      const detail = await publicDetail(id).expect(200);

      expect(detail.body).toMatchObject({ status: 'ROLLING' });
    });

    it('rejects a verifier or time sent in the body, and changes nothing', async () => {
      const id = await seed();

      await setStatus(id, {
        verification: VERIFIED,
        verifiedById: users[Role.ADMIN],
        verifiedAt: '2020-01-01T00:00:00.000Z',
      }).expect(400);

      expect(await rowOf(id)).toMatchObject({
        verification: DRAFT,
        verifiedById: null,
        verifiedAt: null,
      });
    });

    it('refuses an incomplete draft with the list of problems, and changes nothing', async () => {
      const id = await seed({ audience: [] }, false);

      const response = await setStatus(id, { verification: VERIFIED }).expect(
        400,
      );
      const body = response.body as ErrorBody;

      expect(body.code).toBe('OPPORTUNITY_INCOMPLETE');
      expect(body.details?.problems?.map(({ code }) => code)).toEqual(
        expect.arrayContaining(['MISSING_AUDIENCE', 'MISSING_CAREER_LINK']),
      );
      expect((await rowOf(id)).verification).toBe(DRAFT);
      await publicDetail(id).expect(404);
    });

    it('refuses a listing with no deadline and deadlineUnknown false', async () => {
      const id = await seed({ deadline: null, deadlineUnknown: false });

      const response = await setStatus(id, { verification: VERIFIED }).expect(
        400,
      );

      expect(
        (response.body as ErrorBody).details?.problems?.map(({ code }) => code),
      ).toContain('DEADLINE_REQUIRED');
    });
  });

  describe('creator rule', () => {
    it('blocks a reviewer from verifying a listing they created', async () => {
      const id = await seed({
        creatorId: users[Role.REVIEWER],
      });

      const response = await setStatus(id, { verification: VERIFIED }).expect(
        403,
      );

      expect((response.body as ErrorBody).code).toBe('CREATOR_CANNOT_VERIFY');
      expect((await rowOf(id)).verification).toBe(DRAFT);
    });

    it('lets an ADMIN verify a listing they created', async () => {
      const id = await seed({
        creatorId: users[Role.ADMIN],
      });

      await setStatus(
        id,
        { verification: VERIFIED },
        tokens[Role.ADMIN],
      ).expect(200);

      expect(await rowOf(id)).toMatchObject({
        verification: VERIFIED,
        verifiedById: users[Role.ADMIN],
      });
    });

    it('lets a reviewer verify a listing with no recorded creator', async () => {
      const id = await seed({ creatorId: null });

      await setStatus(id, { verification: VERIFIED }).expect(200);
    });
  });

  describe('withdraw and reinstate', () => {
    it('withdraws a verified listing, removes it from the public endpoints and changes nothing else', async () => {
      const id = await seed();
      await setStatus(id, { verification: VERIFIED }).expect(200);
      const verified = await rowOf(id);

      const response = await setStatus(id, {
        verification: WITHDRAWN,
      }).expect(200);

      expect((response.body as StatusBody).verification).toBe(WITHDRAWN);
      const withdrawn = await rowOf(id);
      expect(withdrawn).toMatchObject({
        verification: WITHDRAWN,
        verifiedById: verified.verifiedById,
        verifiedAt: verified.verifiedAt,
        title: verified.title,
        deadline: verified.deadline,
      });
      await publicDetail(id).expect(404);
    });

    it('lets a reviewer withdraw a listing they created', async () => {
      const id = await seed({
        creatorId: users[Role.REVIEWER],
        verification: VERIFIED,
        verifiedAt: new Date(),
      });

      await setStatus(id, { verification: WITHDRAWN }).expect(200);
    });

    it('reinstates a withdrawn listing and records the new verifier and time', async () => {
      const id = await seed({
        verification: WITHDRAWN,
        verifiedAt: new Date(Date.now() - 10 * day),
        verifierId: users[Role.ADMIN],
      });

      const response = await setStatus(id, { verification: VERIFIED }).expect(
        200,
      );
      const body = response.body as StatusBody;

      expect(body.verifiedById).toBe(users[Role.REVIEWER]);
      expect(new Date(body.verifiedAt as string).getTime()).toBeGreaterThan(
        Date.now() - day,
      );
      await publicDetail(id).expect(200);
    });

    it('applies the completeness and creator rules to a reinstatement', async () => {
      const incomplete = await seed({ verification: WITHDRAWN }, false);
      const own = await seed({
        verification: WITHDRAWN,
        creatorId: users[Role.REVIEWER],
      });

      const first = await setStatus(incomplete, {
        verification: VERIFIED,
      }).expect(400);
      const second = await setStatus(own, { verification: VERIFIED }).expect(
        403,
      );

      expect((first.body as ErrorBody).code).toBe('OPPORTUNITY_INCOMPLETE');
      expect((second.body as ErrorBody).code).toBe('CREATOR_CANNOT_VERIFY');
    });
  });

  describe('refused moves', () => {
    it.each([
      ['DRAFT to WITHDRAWN', DRAFT, WITHDRAWN],
      ['DRAFT to DRAFT', DRAFT, DRAFT],
      ['VERIFIED to DRAFT', VERIFIED, DRAFT],
      ['VERIFIED to VERIFIED', VERIFIED, VERIFIED],
      ['WITHDRAWN to DRAFT', WITHDRAWN, DRAFT],
    ])(
      'refuses %s with 409 and the states in the details',
      async (_label, from, to) => {
        const id = await seed({
          verification: from,
          creatorId: users[Role.REVIEWER],
        });

        const response = await setStatus(id, { verification: to }).expect(409);
        const body = response.body as ErrorBody;

        expect(body.code).toBe('INVALID_VERIFICATION_TRANSITION');
        expect(body.details).toEqual({ from, to });
        expect((await rowOf(id)).verification).toBe(from);
      },
    );
  });

  describe('markChecked', () => {
    it.each([DRAFT, VERIFIED, WITHDRAWN])(
      'records a check on a %s listing without changing verification',
      async (verification) => {
        const id = await seed(
          {
            verification,
            lastCheckedAt: new Date(Date.now() - 40 * day),
            creatorId: users[Role.REVIEWER],
          },
          false,
        );

        const response = await setStatus(id, { markChecked: true }).expect(200);
        const body = response.body as StatusBody;

        expect(body.verification).toBe(verification);
        expect(
          new Date(body.lastCheckedAt as string).getTime(),
        ).toBeGreaterThan(Date.now() - day);
        expect(await rowOf(id)).toMatchObject({
          verification,
          verifiedById: null,
        });
      },
    );

    it('records a move and a check together', async () => {
      const id = await seed();

      const response = await setStatus(id, {
        verification: VERIFIED,
        markChecked: true,
      }).expect(200);
      const body = response.body as StatusBody;

      expect(body.verification).toBe(VERIFIED);
      expect(body.lastCheckedAt).not.toBeNull();
    });

    it('does not record the check when the move is refused', async () => {
      const id = await seed();

      await setStatus(id, {
        verification: WITHDRAWN,
        markChecked: true,
      }).expect(409);

      expect((await rowOf(id)).lastCheckedAt).toBeNull();
    });
  });

  describe('validation', () => {
    it('rejects an empty body, and markChecked: false on its own', async () => {
      const id = await seed();

      for (const body of [{}, { markChecked: false }]) {
        const response = await setStatus(id, body).expect(400);

        expect((response.body as ErrorBody).code).toBe('EMPTY_STATUS_UPDATE');
      }
    });

    it('rejects an unknown verification value or a non-boolean markChecked', async () => {
      const id = await seed();

      await setStatus(id, { verification: 'PUBLISHED' }).expect(400);
      await setStatus(id, { markChecked: 'yes' }).expect(400);
    });

    it('returns 400 for a malformed id and 404 for an unknown one', async () => {
      await setStatus('not-a-uuid', { markChecked: true }).expect(400);
      await setStatus('00000000-0000-4000-8000-000000000000', {
        markChecked: true,
      }).expect(404);
    });
  });
});

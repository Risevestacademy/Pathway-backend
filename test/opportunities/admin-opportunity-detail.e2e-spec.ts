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
import {
  OpportunityType,
  OpportunityVerification,
  Role,
} from '../../src/generated/prisma/client';
import { notificationMock, wireNotificationMock } from '../utils/auth';
import { registerRoles, type RoleUsers } from '../utils/auth-roles';

describe('Admin opportunity detail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let staff: RoleUsers;
  let fieldId: string;
  let careerId: string;

  const marker = `e2e-admin-opp-detail-${Date.now()}`;
  const day = 24 * 60 * 60 * 1000;

  const server = () => app.getHttpServer();

  const load = (id: string, token = staff.tokens[Role.EDITOR]) =>
    request(server())
      .get(`${apiPrefix}/admin/opportunities/${id}`)
      .set('Authorization', `Bearer ${token}`);

  const create = () =>
    request(server())
      .post(`${apiPrefix}/admin/opportunities`)
      .set('Authorization', `Bearer ${staff.tokens[Role.EDITOR]}`)
      .send({
        title: `Draft ${marker}`,
        type: OpportunityType.INTERNSHIP,
        organisation: `${marker} Org`,
        location: 'Remote',
        description: 'A listing created through the API.',
        applyUrl: 'https://example.com/apply',
        audience: ['Students'],
        deadline: new Date(Date.now() + 30 * day).toISOString(),
        careerIds: [careerId],
      })
      .expect(201);

  const setVerification = (id: string, verification: OpportunityVerification) =>
    request(server())
      .patch(`${apiPrefix}/admin/opportunities/${id}/status`)
      .set('Authorization', `Bearer ${staff.tokens[Role.REVIEWER]}`)
      .send({ verification })
      .expect(200);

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
      roles: [Role.USER, Role.EDITOR, Role.REVIEWER],
    });

    const field = await prisma.field.create({
      data: { name: `Field ${marker}`, slug: `field-${marker}` },
    });
    fieldId = field.id;
    const career = await prisma.career.create({
      data: {
        slug: `career-${marker}`,
        title: `Career ${marker}`,
        description: 'Career for the detail read',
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
    await staff.cleanup();
    await app.close();
  });

  it('reloads a new draft with the fields create returned', async () => {
    const created = await create();

    const loaded = await load(created.body.id).expect(200);

    expect(loaded.body).toEqual(created.body);
    expect(loaded.body).toMatchObject({
      verification: OpportunityVerification.DRAFT,
      createdById: staff.ids[Role.EDITOR],
      careers: [{ id: careerId, title: `Career ${marker}` }],
    });
  });

  it('reloads an edited draft with the edited values', async () => {
    const created = await create();
    const edited = await request(server())
      .patch(`${apiPrefix}/admin/opportunities/${created.body.id}`)
      .set('Authorization', `Bearer ${staff.tokens[Role.EDITOR]}`)
      .send({ title: `Edited ${marker}`, pay: 'Paid', careerIds: [] })
      .expect(200);

    const loaded = await load(created.body.id).expect(200);

    expect(loaded.body).toEqual(edited.body);
    expect(loaded.body).toMatchObject({
      title: `Edited ${marker}`,
      pay: 'Paid',
      careers: [],
    });
  });

  it('reloads a withdrawn listing in its withdrawn state', async () => {
    const created = await create();
    await setVerification(created.body.id, OpportunityVerification.VERIFIED);
    await setVerification(created.body.id, OpportunityVerification.WITHDRAWN);

    const loaded = await load(created.body.id).expect(200);

    expect(loaded.body).toMatchObject({
      id: created.body.id,
      verification: OpportunityVerification.WITHDRAWN,
      verifier: { id: staff.ids[Role.REVIEWER], name: 'Ada Obi' },
      createdById: staff.ids[Role.EDITOR],
    });
  });

  it('returns 403 to a user below EDITOR', async () => {
    const created = await create();

    const response = await load(
      created.body.id,
      staff.tokens[Role.USER],
    ).expect(403);

    expect(response.body.error).toBe('FORBIDDEN');
  });

  it('returns 404 OPPORTUNITY_NOT_FOUND for an unknown id', async () => {
    const response = await load(randomUUID()).expect(404);

    expect(response.body.code).toBe('OPPORTUNITY_NOT_FOUND');
  });
});

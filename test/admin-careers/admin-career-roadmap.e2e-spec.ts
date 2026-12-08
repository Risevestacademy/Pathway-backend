import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { PrismaService } from '../../src/prisma';
import {
  CareerStatus,
  ResourceCostStatus,
  ResourceType,
  Role,
} from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from './../utils/auth';
import { NotificationService } from '../../src/notifications';

type ResourceBody = {
  id: string;
  description: string | null;
  curationRationale: string;
  certificationCost: string | null;
  certificationCurrency: string | null;
  estimatedWeeks: number | null;
  outcomes: string[];
};

type RoadmapBody = {
  pathway: {
    stages: {
      id: string;
      title: string;
      description: string | null;
      order: number;
    }[];
    steps: {
      id: string;
      stageId: string | null;
      order: number;
      resources: ResourceBody[];
    }[];
  } | null;
};

describe('Admin career roadmap read (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const userIds: string[] = [];
  const careerIds: string[] = [];
  const resourceIds: string[] = [];
  let editorToken: string;
  let fieldId: string;
  let roadmapCareerId: string;
  let plainCareerId: string;
  const stageIds = {} as Record<'basics' | 'build', string>;
  const stepIds = {} as Record<'one' | 'two' | 'none', string>;
  const resourceByKey = {} as Record<'cert' | 'free', string>;

  const password = 'Password123!';
  const timestamp = Date.now();
  const marker = `e2e-admin-roadmap-${timestamp}`;

  const detail = (id: string) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/careers/${id}`)
      .set('Authorization', `Bearer ${editorToken}`);

  const stepResources = async (key: 'one' | 'two') => {
    const { body } = await detail(roadmapCareerId).expect(200);
    const step = (body as RoadmapBody).pathway!.steps.find(
      ({ id }) => id === stepIds[key],
    );

    return step!.resources;
  };

  const createDraftCareer = async (key: string) => {
    const career = await prisma.career.create({
      data: {
        slug: `${marker}-${key}`,
        title: `${marker} ${key}`,
        description: 'd',
        roleSummary: 'r',
        exampleActivities: [],
        fieldId,
        status: CareerStatus.DRAFT,
      },
    });
    careerIds.push(career.id);

    return career.id;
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
    await app.init();

    wireNotificationMock();

    const email = `${marker}-editor@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, {
      email,
      password,
    });
    userIds.push(registered.id);
    await prisma.user.update({
      where: { id: registered.id },
      data: { role: Role.EDITOR },
    });
    const login = await request(app.getHttpServer())
      .post(`${apiPrefix}/auth/login`)
      .send({ email, password })
      .expect(200);
    editorToken = (login.body as { accessToken: string }).accessToken;

    fieldId = (
      await prisma.field.create({
        data: { name: `Roadmap Field ${timestamp}`, slug: `${marker}-field` },
      })
    ).id;

    const cert = await prisma.resource.create({
      data: {
        title: `${marker} certification`,
        description: 'An exam-based certification.',
        url: 'https://example.com/cert',
        type: ResourceType.CERTIFICATION,
        provider: 'Example',
        costStatus: ResourceCostStatus.PAID,
        certificationCost: '149.5',
        certificationCurrency: 'USD',
        curationRationale: 'Recruiters ask for it',
        lastCheckedDate: new Date(),
        estimatedWeeks: 8,
        outcomes: ['Third in alphabet', 'First in alphabet', 'Second one'],
      },
    });
    const free = await prisma.resource.create({
      data: {
        title: `${marker} free course`,
        url: 'https://example.com/free',
        type: ResourceType.COURSE,
        provider: 'Example',
        costStatus: ResourceCostStatus.FREE,
        curationRationale: 'Good free starting point',
        lastCheckedDate: new Date(),
      },
    });
    resourceByKey.cert = cert.id;
    resourceByKey.free = free.id;
    resourceIds.push(cert.id, free.id);

    roadmapCareerId = await createDraftCareer('roadmap');
    const pathway = await prisma.pathway.create({
      data: { careerId: roadmapCareerId, title: 'Pathway' },
    });

    // Created out of order on purpose, so the read has to sort by order
    stageIds.build = (
      await prisma.pathwayStage.create({
        data: {
          pathwayId: pathway.id,
          title: 'Build',
          description: 'Make things',
          order: 2,
        },
      })
    ).id;
    stageIds.basics = (
      await prisma.pathwayStage.create({
        data: { pathwayId: pathway.id, title: 'Basics', order: 1 },
      })
    ).id;

    const step = (
      key: 'one' | 'two' | 'none',
      order: number,
      stageId: string | null,
    ) =>
      prisma.pathwayStep
        .create({
          data: {
            pathwayId: pathway.id,
            stageId,
            title: `Step ${key}`,
            learningObjective: 'lo',
            expectedActivity: 'ea',
            order,
          },
        })
        .then((created) => {
          stepIds[key] = created.id;
        });

    await step('none', 3, null);
    await step('two', 2, stageIds.build);
    await step('one', 1, stageIds.basics);

    await prisma.pathwayStepResource.create({
      data: { pathwayStepId: stepIds.one, resourceId: resourceByKey.cert },
    });
    await prisma.pathwayStepResource.create({
      data: { pathwayStepId: stepIds.two, resourceId: resourceByKey.free },
    });

    plainCareerId = await createDraftCareer('plain');
    const plainPathway = await prisma.pathway.create({
      data: { careerId: plainCareerId, title: 'Plain pathway' },
    });
    await prisma.pathwayStep.create({
      data: {
        pathwayId: plainPathway.id,
        title: 'Only step',
        learningObjective: 'lo',
        expectedActivity: 'ea',
        order: 1,
      },
    });
  });

  afterAll(async () => {
    if (careerIds.length) {
      await prisma.career.deleteMany({ where: { id: { in: careerIds } } });
    }
    if (resourceIds.length) {
      await prisma.resource.deleteMany({ where: { id: { in: resourceIds } } });
    }
    if (fieldId) await prisma.field.deleteMany({ where: { id: fieldId } });
    if (userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app?.close();
  });

  describe('stages and step stage links', () => {
    it('returns both stages of a draft career, in order', async () => {
      const { body } = await detail(roadmapCareerId).expect(200);
      const { stages } = (body as RoadmapBody).pathway!;

      expect(stages).toEqual([
        { id: stageIds.basics, title: 'Basics', description: null, order: 1 },
        {
          id: stageIds.build,
          title: 'Build',
          description: 'Make things',
          order: 2,
        },
      ]);
    });

    it('gives each step the id of its stage, and null when it has none', async () => {
      const { body } = await detail(roadmapCareerId).expect(200);
      const { steps } = (body as RoadmapBody).pathway!;

      expect(steps.map(({ id }) => id)).toEqual([
        stepIds.one,
        stepIds.two,
        stepIds.none,
      ]);
      expect(steps.map(({ stageId }) => stageId)).toEqual([
        stageIds.basics,
        stageIds.build,
        null,
      ]);
    });

    it('returns no stages and a null stageId for a pathway without stages', async () => {
      const { body } = await detail(plainCareerId).expect(200);
      const { pathway } = body as RoadmapBody;

      expect(pathway!.stages).toEqual([]);
      expect(pathway!.steps.map(({ stageId }) => stageId)).toEqual([null]);
    });
  });

  describe('resource fields', () => {
    it('returns the cost, currency and every editable field of a costed certification', async () => {
      const [resource] = await stepResources('one');

      expect(resource).toMatchObject({
        id: resourceByKey.cert,
        description: 'An exam-based certification.',
        curationRationale: 'Recruiters ask for it',
        certificationCost: '149.5',
        certificationCurrency: 'USD',
        estimatedWeeks: 8,
      });
    });

    it('returns null for the cost and the currency of a free resource', async () => {
      const [resource] = await stepResources('two');

      expect(resource).toMatchObject({
        id: resourceByKey.free,
        description: null,
        certificationCost: null,
        certificationCurrency: null,
        estimatedWeeks: null,
        outcomes: [],
      });
    });

    it('returns the outcomes in the order they were saved', async () => {
      const [resource] = await stepResources('one');

      expect(resource.outcomes).toEqual([
        'Third in alphabet',
        'First in alphabet',
        'Second one',
      ]);
    });
  });
});

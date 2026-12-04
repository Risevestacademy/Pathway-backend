import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { AppModule } from '../../src/app.module';
import { apiPrefix as resolveApiPrefix, configureApp } from '../../src/common';
import { EnvironmentVariables } from '../../src/config';
import { NotificationService } from '../../src/notifications';
import { PrismaService } from '../../src/prisma';
import {
  CareerStatus,
  NotificationTargetType,
  NotificationType,
  PathwayStepStatus,
  RevisionStatus,
  Role,
} from '../../src/generated/prisma/client';

import { notificationMock, wireNotificationMock } from '../utils/auth';
import { registerRoles, RoleUsers } from '../utils/auth-roles';
import { publishApi } from '../utils/http';
import {
  cleanupSession,
  seedSession,
  SessionFixture,
} from '../utils/session-factory';

describe('Roadmap update notification on publish (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let users: RoleUsers;

  const marker = `e2e-roadmap-${Date.now()}`;
  const fixtures: SessionFixture[] = [];
  let fieldId: string;
  let careerId: string;
  let pathwayId: string;
  let stepId: string;
  let saverIds: string[];
  let nonSaverId: string;

  const stepSnapshot = (title: string) => ({
    schemaVersion: 1,
    title,
    description: null,
    learningObjective: 'Learn the basics',
    prerequisites: null,
    expectedActivity: 'Practise',
    stageId: null,
    order: 1,
    skillIds: [],
    resourceIds: [],
  });

  const publishStepRevision = async (title: string, baseVersion: number) => {
    const fixture = await seedSession(prisma, {
      marker: `${marker}-${fixtures.length}`,
      createdById: users.ids[Role.EDITOR],
      contextId: careerId,
      createdCareer: false,
      status: RevisionStatus.APPROVED,
      submittedAt: new Date(),
      revisions: [
        {
          contentType: 'PATHWAY_STEP',
          contentId: stepId,
          snapshot: stepSnapshot(title),
          baseVersion,
          status: RevisionStatus.APPROVED,
        },
      ],
    });
    fixtures.push(fixture);

    await publishApi(
      app,
      apiPrefix,
      users.tokens[Role.PUBLISHER],
      fixture.sessionId,
    ).expect(200);
  };

  const roadmapNotifications = () =>
    prisma.notification.findMany({
      where: {
        userId: { in: [...saverIds, nonSaverId] },
        type: NotificationType.ROADMAP_UPDATED,
      },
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

    users = await registerRoles(app, apiPrefix, prisma, {
      marker,
      roles: [Role.EDITOR, Role.PUBLISHER],
    });

    const field = await prisma.field.create({
      data: { name: `Field ${marker}`, slug: `field-${marker}` },
    });
    fieldId = field.id;

    const career = await prisma.career.create({
      data: {
        slug: `career-${marker}`,
        title: `Career ${marker}`,
        description: 'A career',
        exampleActivities: [],
        fieldId,
        status: CareerStatus.PUBLISHED,
        pathway: {
          create: {
            title: 'Pathway',
            steps: {
              create: {
                title: 'Step 1',
                learningObjective: 'Learn the basics',
                expectedActivity: 'Practise',
                order: 1,
              },
            },
          },
        },
      },
      select: { id: true, pathway: { select: { id: true, steps: true } } },
    });
    careerId = career.id;
    pathwayId = career.pathway!.id;
    stepId = career.pathway!.steps[0].id;

    const [saverA, saverB, nonSaver] = await Promise.all(
      ['a', 'b', 'c'].map((suffix) =>
        prisma.user.create({
          data: { email: `${marker}-${suffix}@test.com` },
        }),
      ),
    );
    saverIds = [saverA.id, saverB.id];
    nonSaverId = nonSaver.id;

    await prisma.userCareer.createMany({
      data: saverIds.map((userId) => ({ userId, careerId })),
    });
    await prisma.userPathwayStep.create({
      data: {
        userId: saverA.id,
        pathwayStepId: stepId,
        status: PathwayStepStatus.COMPLETED,
        completedAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    });
  });

  afterAll(async () => {
    try {
      for (const f of fixtures) await cleanupSession(prisma, f).catch(() => {});
      await prisma.user
        .deleteMany({ where: { id: { in: [...saverIds, nonSaverId] } } })
        .catch(() => {});
      await prisma.career.delete({ where: { id: careerId } }).catch(() => {});
      await prisma.field.delete({ where: { id: fieldId } }).catch(() => {});
      await users.cleanup().catch(() => {});
    } finally {
      await app.close();
    }
  });

  it('gives each saver one unread notification for a step change, without touching progress', async () => {
    const progressBefore = await prisma.userPathwayStep.findMany({
      where: { pathwayStepId: stepId },
    });

    await publishStepRevision('Step 1: the basics', 0);

    const notifications = await roadmapNotifications();
    expect(notifications.map((n) => n.userId).sort()).toEqual(
      [...saverIds].sort(),
    );
    for (const notification of notifications) {
      expect(notification).toMatchObject({
        isRead: false,
        title: `Career ${marker} roadmap updated`,
        targetType: NotificationTargetType.PATHWAY,
        targetId: pathwayId,
        metadata: { careerId },
      });
    }

    const progressAfter = await prisma.userPathwayStep.findMany({
      where: { pathwayStepId: stepId },
    });
    expect(progressAfter).toEqual(progressBefore);
  });

  it('creates none when a republish changes no step', async () => {
    await publishStepRevision('Step 1: the basics', 1);

    expect(await roadmapNotifications()).toHaveLength(2);
  });
});

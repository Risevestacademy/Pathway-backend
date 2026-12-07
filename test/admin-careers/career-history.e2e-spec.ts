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
  CareerStatus,
  RevisionStatus,
  Role,
} from '../../src/generated/prisma/client';

import { notificationMock, wireNotificationMock } from '../utils/auth';
import { registerRoles, RoleUsers } from '../utils/auth-roles';
import { getSnapshotsApi, publishApi, reviewApi } from '../utils/http';
import {
  cleanupSession,
  seedSession,
  SessionFixture,
} from '../utils/session-factory';

describe('GET /admin/careers/:careerId/history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let users: RoleUsers;

  const marker = `e2e-career-history-${Date.now()}`;
  const fixtures: SessionFixture[] = [];
  let fieldId: string;
  let skillId: string;
  let careerId: string;

  const careerSnapshot = (title: string) => ({
    schemaVersion: 1 as const,
    career: {
      title,
      slug: title.toLowerCase().replace(/\s+/g, '-'),
      description: 'A description.',
      roleSummary: 'What the role involves.',
      fieldId,
      targetLevels: ['STUDENT' as const],
      exampleActivities: ['Build things'],
      typicalEducationNote: null,
      certificationsNote: null,
    },
    skills: [{ skillId, importance: 'REQUIRED' as const }],
  });

  // Submitted by the editor, approved by the reviewer, published by the publisher
  const publishTitle = async (title: string, baseVersion: number) => {
    const snapshot = careerSnapshot(title);
    const fixture = await seedSession(prisma, {
      marker: `${marker}-${fixtures.length}`,
      createdById: users.ids[Role.EDITOR],
      contextId: careerId,
      createdCareer: false,
      status: RevisionStatus.IN_REVIEW,
      submittedAt: new Date(),
      revisions: [
        {
          contentType: 'CAREER',
          contentId: careerId,
          snapshot,
          baseVersion,
          status: RevisionStatus.IN_REVIEW,
        },
      ],
    });
    fixtures.push(fixture);

    await reviewApi(
      app,
      apiPrefix,
      users.tokens[Role.REVIEWER],
      fixture.sessionId,
      { decision: 'APPROVED' },
    ).expect(201);
    await publishApi(
      app,
      apiPrefix,
      users.tokens[Role.PUBLISHER],
      fixture.sessionId,
    ).expect(200);

    return { sessionId: fixture.sessionId, snapshot };
  };

  const history = (token: string, id = careerId) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/careers/${id}/history`)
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

    users = await registerRoles(app, apiPrefix, prisma, {
      marker,
      roles: [Role.EDITOR, Role.REVIEWER, Role.PUBLISHER],
    });

    const field = await prisma.field.create({
      data: { name: `Field ${marker}`, slug: `field-${marker}` },
    });
    fieldId = field.id;
    const skill = await prisma.skill.create({
      data: { name: `Skill ${marker}` },
    });
    skillId = skill.id;

    // A published career needs a pathway step to publish again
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
    });
    careerId = career.id;
  });

  afterAll(async () => {
    try {
      for (const f of fixtures) await cleanupSession(prisma, f).catch(() => {});
      await prisma.career.delete({ where: { id: careerId } }).catch(() => {});
      await prisma.skill.delete({ where: { id: skillId } }).catch(() => {});
      await prisma.field.delete({ where: { id: fieldId } }).catch(() => {});
      await users.cleanup().catch(() => {});
    } finally {
      await app.close();
    }
  });

  it('lists two publishes newest first, with only the newer one live, and each sessionId opens its snapshot', async () => {
    const older = await publishTitle(`First Title ${marker}`, 0);
    const newer = await publishTitle(`Second Title ${marker}`, 1);

    const res = await history(users.tokens[Role.REVIEWER]).expect(200);

    expect(res.body.nextCursor).toBeNull();
    expect(res.body.versions).toEqual([
      expect.objectContaining({
        version: 2,
        isLive: true,
        sessionId: newer.sessionId,
        submittedBy: 'Ada Obi',
        approvedBy: 'Ada Obi',
        revisionCount: 1,
        changeSummary: '1 career published',
      }),
      expect.objectContaining({
        version: 1,
        isLive: false,
        sessionId: older.sessionId,
      }),
    ]);

    for (const { sessionId, snapshot } of [older, newer]) {
      const snapshots = await getSnapshotsApi(
        app,
        apiPrefix,
        users.tokens[Role.REVIEWER],
        sessionId,
      ).expect(200);
      expect(snapshots.body.snapshots[0].snapshot).toEqual(snapshot);
    }
  });

  it('returns 403 to an editor', async () => {
    await history(users.tokens[Role.EDITOR]).expect(403);
  });

  it('returns 404 for an unknown career', async () => {
    await history(
      users.tokens[Role.REVIEWER],
      '00000000-0000-4000-8000-000000000000',
    ).expect(404);
  });
});

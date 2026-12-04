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
import { publishApi, reviewApi } from '../utils/http';
import {
  cleanupSession,
  seedSession,
  SeedSessionOptions,
  SessionFixture,
} from '../utils/session-factory';

describe('GET /admin/sessions/approved — approved queue (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;
  let users: RoleUsers;

  const marker = `e2e-approved-${Date.now()}`;
  const fixtures: SessionFixture[] = [];
  const careerIds: string[] = [];
  const fieldIds: string[] = [];
  const skillIds: string[] = [];

  const listApproved = (token: string, query: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/sessions/approved`)
      .query(query)
      .set('Authorization', `Bearer ${token}`);

  const walkApproved = async (token: string, limit: number) => {
    const total = await prisma.revisionSession.count({
      where: { status: RevisionStatus.APPROVED, approvedAt: { not: null } },
    });
    const maxPages = Math.ceil(total / limit) + 1;
    const seen: Array<Record<string, unknown> & { id: string }> = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await listApproved(token, {
        limit: String(limit),
        ...(cursor ? { cursor } : {}),
      }).expect(200);
      seen.push(
        ...(res.body.sessions as Array<
          Record<string, unknown> & { id: string }
        >),
      );
      cursor = res.body.nextCursor as string | null;
      pages += 1;
      expect(pages).toBeLessThanOrEqual(maxPages);
    } while (cursor);
    return seen;
  };

  const seedCareerSession = async (
    index: number,
    over: Pick<SeedSessionOptions, 'status' | 'approvedAt'> = {},
  ) => {
    const status = over.status ?? RevisionStatus.IN_REVIEW;
    const field = await prisma.field.create({
      data: {
        name: `Field ${marker}-${index}`,
        slug: `field-${marker}-${index}`,
      },
    });
    fieldIds.push(field.id);
    const skill = await prisma.skill.create({
      data: { name: `Skill ${marker}-${index}` },
    });
    skillIds.push(skill.id);

    const title = `Approved Queue ${marker}-${index}`;
    const career = await prisma.career.create({
      data: {
        slug: `approved-queue-${marker}-${index}`,
        title,
        description: 'original',
        roleSummary: 'original',
        exampleActivities: [],
        fieldId: field.id,
        status: CareerStatus.PUBLISHED,
        version: 1,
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
    careerIds.push(career.id);

    const fixture = await seedSession(prisma, {
      marker: `${marker}-${index}`,
      createdById: users.ids[Role.EDITOR],
      contextId: career.id,
      createCareer: false,
      createdCareer: false,
      status,
      submittedAt: new Date(),
      approvedAt: over.approvedAt,
      revisions: [
        {
          contentType: 'CAREER',
          contentId: career.id,
          snapshot: {
            schemaVersion: 1,
            career: {
              title: `${title} updated`,
              slug: `approved-queue-${marker}-${index}`,
              description: 'A description.',
              roleSummary: 'What the role involves.',
              fieldId: field.id,
              targetLevels: ['STUDENT'],
              exampleActivities: ['Build things'],
              typicalEducationNote: 'A degree helps.',
              certificationsNote: 'Not required.',
            },
            skills: [{ skillId: skill.id, importance: 'REQUIRED' }],
          },
          baseVersion: 0,
          status,
        },
      ],
    });
    fixtures.push(fixture);
    return fixture;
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

    users = await registerRoles(app, apiPrefix, prisma, {
      marker,
      roles: [Role.EDITOR, Role.REVIEWER, Role.PUBLISHER],
    });
    await prisma.userProfile.update({
      where: { userId: users.ids[Role.REVIEWER] },
      data: { firstName: 'Rita', lastName: 'Eze' },
    });
  });

  afterAll(async () => {
    try {
      for (const f of fixtures) await cleanupSession(prisma, f).catch(() => {});
      await prisma.career
        .deleteMany({ where: { id: { in: careerIds } } })
        .catch(() => {});
      await prisma.skill
        .deleteMany({ where: { id: { in: skillIds } } })
        .catch(() => {});
      await prisma.field
        .deleteMany({ where: { id: { in: fieldIds } } })
        .catch(() => {});
      await users.cleanup().catch(() => {});
    } finally {
      await app.close();
    }
  });

  it('lists a session once a reviewer approves it and drops it once published', async () => {
    const fixture = await seedCareerSession(0);
    const publisher = users.tokens[Role.PUBLISHER];

    const before = await walkApproved(publisher, 100);
    expect(before.map((s) => s.id)).not.toContain(fixture.sessionId);

    const review = await reviewApi(
      app,
      apiPrefix,
      users.tokens[Role.REVIEWER],
      fixture.sessionId,
      { decision: 'APPROVED' },
    ).expect(201);

    const queued = await walkApproved(publisher, 100);
    const row = queued.find((s) => s.id === fixture.sessionId);
    expect(row).toMatchObject({
      contextType: 'CAREER',
      contextId: fixture.contextId,
      approvedAt: review.body.createdAt,
      submittedBy: 'Ada Obi',
      approvedBy: 'Rita Eze',
      revisionCount: 1,
      stale: false,
    });

    await publishApi(app, apiPrefix, publisher, fixture.sessionId).expect(200);

    const after = await walkApproved(publisher, 100);
    expect(after.map((s) => s.id)).not.toContain(fixture.sessionId);
  });

  it('pages through the queue in approvedAt order with an id tie-break', async () => {
    const publisher = users.tokens[Role.PUBLISHER];
    const tied = new Date('2000-01-01T00:00:00.000Z');
    const later = new Date('2000-01-01T00:01:00.000Z');
    const a = await seedCareerSession(1, {
      status: RevisionStatus.APPROVED,
      approvedAt: tied,
    });
    const b = await seedCareerSession(2, {
      status: RevisionStatus.APPROVED,
      approvedAt: tied,
    });
    const c = await seedCareerSession(3, {
      status: RevisionStatus.APPROVED,
      approvedAt: later,
    });
    await prisma.contentRevisionPublishEvent.create({
      data: {
        contentType: 'CAREER',
        contentId: c.contextId,
        revisionId: c.revisionIds[0],
      },
    });

    const seen = await walkApproved(publisher, 2);

    const ids = seen.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const ours = [a.sessionId, b.sessionId, c.sessionId];
    const tieOrder = [a.sessionId, b.sessionId].sort();
    expect(ids.filter((id) => ours.includes(id))).toEqual([
      ...tieOrder,
      c.sessionId,
    ]);
    expect(seen.find((s) => s.id === a.sessionId)?.stale).toBe(false);
    expect(seen.find((s) => s.id === c.sessionId)?.stale).toBe(true);
  });

  it('rejects an in-review cursor with 400 INVALID_CURSOR', async () => {
    const inReviewCursor = Buffer.from(
      JSON.stringify({ s: new Date().toISOString(), i: 'session-id' }),
    ).toString('base64url');

    const res = await listApproved(users.tokens[Role.PUBLISHER], {
      cursor: inReviewCursor,
    }).expect(400);

    expect(res.body.code).toBe('INVALID_CURSOR');
  });

  it('rejects a REVIEWER with 403', async () => {
    await listApproved(users.tokens[Role.REVIEWER]).expect(403);
  });

  it('routes the literal "approved" to the queue, not the by-id handler', async () => {
    const res = await listApproved(users.tokens[Role.PUBLISHER]).expect(200);

    expect(res.body).toHaveProperty('sessions');
    expect(res.body).toHaveProperty('nextCursor');
    expect(res.body).not.toHaveProperty('status');
  });
});

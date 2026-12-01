import { jest } from '@jest/globals';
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
  CareerStatus,
  Role,
  RevisionStatus,
} from '../../src/generated/prisma/client';
import {
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';

describe('Admin › Sessions › in-review (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const registeredIds: string[] = [];
  const careerIds: string[] = [];
  const sessionIds: string[] = [];
  let fieldId: string;

  const listInReview = (
    accessToken: string,
    query: { limit?: number; cursor?: string } = {},
  ) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/admin/sessions/in-review`)
      .query(query)
      .set('Authorization', `Bearer ${accessToken}`);

  const registerWithRole = async (role: Role) => {
    const email = `e2e-ir-${role.toLowerCase()}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, {
      email,
      password: 'Password123!',
      firstName: 'Ada',
      lastName: 'Obi',
    });
    registeredIds.push(registered.id);
    if (role === Role.USER) return registered;

    await prisma.user.update({
      where: { id: registered.id },
      data: { role },
    });

    const loginRes = await request(app.getHttpServer())
      .post(`${apiPrefix}/auth/login`)
      .send({ email, password: 'Password123!' });

    if (loginRes.status !== 200 || !loginRes.body?.accessToken) {
      throw new Error(
        `role re-login failed: status=${loginRes.status} body=${JSON.stringify(
          loginRes.body,
        )}`,
      );
    }
    return { ...registered, accessToken: loginRes.body.accessToken as string };
  };

  const createCareer = async (title: string) => {
    const slug = `e2e-${title.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;
    const career = await prisma.career.create({
      data: {
        slug,
        title: `${title} ${slug}`,
        description: 'e2e test career',
        exampleActivities: ['build things'],
        field: { connect: { id: fieldId } },
        status: CareerStatus.DRAFT,
      },
    });
    careerIds.push(career.id);
    return career;
  };

  const createSession = async (over: {
    careerId: string;
    createdById: string;
    submittedAt: Date;
    status?: RevisionStatus;
  }) => {
    const session = await prisma.revisionSession.create({
      data: {
        contextType: 'CAREER',
        contextId: over.careerId,
        status: over.status ?? RevisionStatus.IN_REVIEW,
        createdById: over.createdById,
        submittedAt: over.submittedAt,
      },
    });
    sessionIds.push(session.id);
    return session;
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

    const config =
      app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
    apiPrefix = `/${resolveApiPrefix(config)}`;
    prisma = app.get(PrismaService);

    await app.listen(0, '127.0.0.1');
    wireNotificationMock();

    const field = await prisma.field.create({
      data: {
        name: `e2e-ir-field-${Date.now()}`,
        slug: `e2e-ir-field-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2)}`,
      },
    });
    fieldId = field.id;
  });

  afterAll(async () => {
    if (sessionIds.length) {
      await prisma.revisionSession.deleteMany({
        where: { id: { in: sessionIds } },
      });
    }
    if (careerIds.length) {
      await prisma.career.deleteMany({ where: { id: { in: careerIds } } });
    }
    if (fieldId) {
      await prisma.field.delete({ where: { id: fieldId } });
    }
    if (registeredIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: registeredIds } } });
    }
    await app.close();
  });

  // ── Auth + role ─────────────────────────────────────────────────────

  describe('auth + role gate', () => {
    it('rejects an unauthenticated request with 401', async () => {
      await request(app.getHttpServer())
        .get(`${apiPrefix}/admin/sessions/in-review`)
        .expect(401);
    });

    it('rejects a USER with 403', async () => {
      const { accessToken } = await registerWithRole(Role.USER);
      await listInReview(accessToken).expect(403);
    });

    it('rejects an EDITOR with 403', async () => {
      const { accessToken } = await registerWithRole(Role.EDITOR);
      await listInReview(accessToken).expect(403);
    });

    it('allows a REVIEWER with 200 and returns a sessions array', async () => {
      const { accessToken } = await registerWithRole(Role.REVIEWER);

      const res = await listInReview(accessToken).expect(200);

      expect(Array.isArray(res.body.sessions)).toBe(true);
    });
  });

  // ── Route ordering regression ───────────────────────────────────────

  describe('route ordering regression', () => {
    it('GET /admin/sessions/in-review resolves to the queue handler, not getSession', async () => {
      const { accessToken } = await registerWithRole(Role.REVIEWER);

      const res = await listInReview(accessToken).expect(200);

      expect(res.body).toHaveProperty('sessions');
      expect(res.body).toHaveProperty('nextCursor');
      expect(res.body).not.toHaveProperty('id');
    });
  });

  // ── Real-DB pagination ──────────────────────────────────────────────

  describe('pagination (real DB)', () => {
    it('walks every page with no duplicates and no gaps; ends with nextCursor:null', async () => {
      const { accessToken, id: reviewerId } = await registerWithRole(
        Role.REVIEWER,
      );

      // Seed 5 IN_REVIEW sessions with distinct submittedAt, plus a DRAFT
      // that must never appear.
      const base = Date.parse('2026-01-01T00:00:00.000Z');
      const seeded: string[] = [];
      for (let i = 0; i < 5; i++) {
        const career = await createCareer(`Page Walk ${i}`);
        const session = await createSession({
          careerId: career.id,
          createdById: reviewerId,
          submittedAt: new Date(base + i * 60_000),
        });
        seeded.push(session.id);
      }
      const draftCareer = await createCareer('Page Walk Draft');
      await createSession({
        careerId: draftCareer.id,
        createdById: reviewerId,
        submittedAt: new Date(base + 10 * 60_000),
        status: RevisionStatus.DRAFT,
      });

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;

      do {
        const res = await listInReview(accessToken, {
          limit: 2,
          ...(cursor ? { cursor } : {}),
        }).expect(200);

        const pageIds = (res.body.sessions as Array<{ id: string }>).map(
          (s) => s.id,
        );
        // No overlap between pages.
        for (const id of pageIds) {
          expect(seen).not.toContain(id);
          seen.push(id);
        }
        cursor = res.body.nextCursor as string | null;
        pages += 1;
        // Safety: 5 sessions at 2/page = 3 pages max. Fail fast on a loop.
        expect(pages).toBeLessThanOrEqual(4);
      } while (cursor);

      // Every seeded IN_REVIEW session appears exactly once.
      for (const id of seeded) expect(seen).toContain(id);
      expect(seen).toHaveLength(seeded.length);
      // The DRAFT session never appears.
      expect(
        (
          await prisma.revisionSession.findMany({
            where: { status: RevisionStatus.DRAFT, id: { in: sessionIds } },
            select: { id: true },
          })
        ).map((r) => r.id),
      ).not.toEqual(expect.arrayContaining(seeded));
    });

    it('breaks ties on submittedAt with id ASC', async () => {
      const { accessToken, id: reviewerId } = await registerWithRole(
        Role.REVIEWER,
      );

      // Two sessions, identical submittedAt. The handler must return them
      // in id order, which is the keyset tie-break.
      const sameTime = new Date('2026-03-01T00:00:00.000Z');
      const careerA = await createCareer('Tie A');
      const careerB = await createCareer('Tie B');
      const a = await createSession({
        careerId: careerA.id,
        createdById: reviewerId,
        submittedAt: sameTime,
      });
      const b = await createSession({
        careerId: careerB.id,
        createdById: reviewerId,
        submittedAt: sameTime,
      });

      const expectedOrder = a.id < b.id ? [a.id, b.id] : [b.id, a.id];

      const res = await listInReview(accessToken, { limit: 50 }).expect(200);
      const ids = (res.body.sessions as Array<{ id: string }>).map((s) => s.id);
      const idxA = ids.indexOf(a.id);
      const idxB = ids.indexOf(b.id);

      // Both present, a before b in expected order.
      expect(idxA).toBeGreaterThanOrEqual(0);
      expect(idxB).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(expectedOrder[0])).toBeLessThan(
        ids.indexOf(expectedOrder[1]),
      );
    });
  });
});

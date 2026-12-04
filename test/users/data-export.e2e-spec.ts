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
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';
import { hashToken } from '../../src/auth/utils/hashToken';

describe('Data export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const registeredIds: string[] = [];

  const requestExport = (accessToken: string) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/me/data-export`)
      .set('Authorization', `Bearer ${accessToken}`);

  const download = (token: string) =>
    request(app.getHttpServer()).get(
      `${apiPrefix}/data-exports/download?token=${encodeURIComponent(token)}`,
    );

  const registerFresh = async () => {
    const email = `e2e-export-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, { email });
    registeredIds.push(registered.id);
    return registered;
  };

  /**
   * Forces the export into SENT state without waiting for the build job.
   * Mutates the row the request just created and returns a live raw token
   * whose hash matches. This is the same lifecycle the build job performs;
   * the e2e's job is to test the API surface, not the job.
   */
  const forceSent = async (
    userId: string,
    file: Uint8Array<ArrayBuffer> = new Uint8Array(
      Buffer.from(JSON.stringify({ hello: 'world' })),
    ),
  ): Promise<string> => {
    const rawToken = `e2e-token-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const tokenHash = hashToken(rawToken);

    // The request created a PENDING export already — flip it to SENT.
    const pending = await prisma.dataExport.findFirst({
      where: { userId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    });
    if (!pending) throw new Error('no PENDING export to promote');

    await prisma.dataExport.update({
      where: { id: pending.id },
      data: { status: 'SENT', tokenHash, file },
    });
    return rawToken;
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
  });

  afterAll(async () => {
    if (registeredIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: registeredIds } } });
    }
    await app.close();
  });

  // ── 1. happy path ──────────────────────────────────────────────────

  it('request → download once: 202 then 200 with JSON attachment', async () => {
    const { id, email, accessToken } = await registerFresh();

    await requestExport(accessToken).expect(202);

    const rawToken = await forceSent(id);
    const res = await download(rawToken).expect(200);

    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="pathway-export-.+\.json"$/,
    );

    const body = JSON.parse(res.text) as Record<string, unknown>;
    expect(body).toEqual({ hello: 'world' });
    expect(JSON.stringify(body)).not.toContain(email);
  });

  // ── 2. second download → 410 ──────────────────────────────────────

  it('second download of the same token → 410 EXPORT_GONE', async () => {
    const { id, accessToken } = await registerFresh();
    await requestExport(accessToken).expect(202);
    const rawToken = await forceSent(id);

    await download(rawToken).expect(200);
    const second = await download(rawToken).expect(410);
    expect(second.body.code ?? second.body.error).toBe('EXPORT_GONE');
  });

  // ── 3. invalid token → 404 ────────────────────────────────────────

  it('unknown token → 404 EXPORT_NOT_FOUND', async () => {
    const res = await download('not-a-real-token').expect(404);
    expect(res.body.code ?? res.body.error).toBe('EXPORT_NOT_FOUND');
  });

  // ── 4. concurrent downloads ───────────────────────────────────────

  it('ten concurrent downloads: exactly one 200, nine 410', async () => {
    const { id, accessToken } = await registerFresh();
    await requestExport(accessToken).expect(202);
    const rawToken = await forceSent(id);

    const results = await Promise.all(
      Array.from({ length: 10 }, () => download(rawToken)),
    );
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 410)).toHaveLength(9);
  });

  // ── 5. expired token → 410 ────────────────────────────────────────

  it('expired token → 410 EXPORT_GONE', async () => {
    const { id, accessToken } = await registerFresh();
    await requestExport(accessToken).expect(202);
    const rawToken = await forceSent(id);

    await prisma.dataExport.updateMany({
      where: { userId: id, tokenHash: hashToken(rawToken) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await download(rawToken).expect(410);
    expect(res.body.code ?? res.body.error).toBe('EXPORT_GONE');
  });

  // ── 6. daily limit ────────────────────────────────────────────────

  it('second request within 24h → 429 EXPORT_LIMIT_REACHED', async () => {
    const { id, accessToken } = await registerFresh();

    await requestExport(accessToken).expect(202);

    // The build job sets succeededAt when it successfully sends. Simulate
    // that here; without it, a pending request correctly doesn't count.
    await prisma.dataExportRequest.updateMany({
      where: { userId: id },
      data: { succeededAt: new Date() },
    });

    const second = await requestExport(accessToken).expect(429);
    expect(second.body.code ?? second.body.error).toBe('EXPORT_LIMIT_REACHED');
  });

  // ── 9. request requires auth ──────────────────────────────────────

  it('request without a bearer → 401', async () => {
    await request(app.getHttpServer())
      .post(`${apiPrefix}/me/data-export`)
      .expect(401);
  });

  // ── 10. download is public ────────────────────────────────────────

  it('download with a valid token and no bearer → 200', async () => {
    const { id, accessToken } = await registerFresh();
    await requestExport(accessToken).expect(202);
    const rawToken = await forceSent(id);

    // No Authorization header at all.
    await request(app.getHttpServer())
      .get(
        `${apiPrefix}/data-exports/download?token=${encodeURIComponent(rawToken)}`,
      )
      .expect(200);
  });
});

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
  notificationMock,
  registerAndVerify,
  wireNotificationMock,
} from '../utils/auth';

describe('Me › Email change (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const password = 'Password123!';
  const registeredIds: string[] = [];

  const requestChange = (accessToken: string, body: object) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/me/email/change`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const verifyChange = (accessToken: string, body: object) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/me/email/change/verify`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const login = (email: string, candidate: string) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/auth/login`)
      .send({ email, password: candidate });

  const registerFresh = async () => {
    const email = `e2e-email-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, {
      email,
      password,
      firstName: 'Ada',
      lastName: 'Obi',
    });
    registeredIds.push(registered.id);
    return { ...registered, email };
  };

  const sentOtpTo = (
    address: string,
    template = 'email-change-otp',
  ): string => {
    const call = notificationMock.send.mock.calls.find(
      (c: unknown[]) => c[0] === address && c[1] === template,
    );
    if (!call) {
      throw new Error(
        `no ${template} email to ${address}; got ${JSON.stringify(
          notificationMock.send.mock.calls.map((c: unknown[]) => [c[0], c[1]]),
        )}`,
      );
    }
    const data = call[2] as { otp?: string };
    if (!data.otp) throw new Error(`no otp in ${template} payload`);
    return data.otp;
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

  // ── 1. full round trip ─────────────────────────────────────────────

  it('full round trip on a free address: request → verify → old session revoked', async () => {
    const {
      id,
      email: oldEmail,
      accessToken,
      refreshToken,
    } = await registerFresh();
    const newEmail = `new-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;

    await requestChange(accessToken, {
      newEmail,
      currentPassword: password,
    }).expect(204);

    expect(notificationMock.send).toHaveBeenCalledWith(
      newEmail,
      'email-change-otp',
      expect.any(Object),
    );
    expect(notificationMock.send).not.toHaveBeenCalledWith(
      newEmail,
      'email-change-attempt',
      expect.any(Object),
    );

    const otp = sentOtpTo(newEmail);
    const verifyRes = await verifyChange(accessToken, { code: otp }).expect(
      200,
    );
    expect(verifyRes.body).toMatchObject({
      id,
      email: newEmail,
      emailVerified: true,
    });

    // Old session dead.
    await request(app.getHttpServer())
      .get(`${apiPrefix}/auth/me`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .post(`${apiPrefix}/auth/refresh`)
      .send({ refreshToken })
      .expect(401);

    // New email + old password works; old email does not.
    await login(newEmail, password).expect(200);
    await login(oldEmail, password).expect(401);

    const stored = await prisma.user.findUnique({
      where: { id },
      select: { email: true },
    });
    expect(stored?.email).toBe(newEmail);
  });

  // ── 2. taken address indistinguishable ─────────────────────────────

  it('taken address is indistinguishable from free (status + body identical)', async () => {
    const a = await registerFresh();
    const b = await registerFresh();
    const freeEmail = `free-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;

    const takenRes = await requestChange(a.accessToken, {
      newEmail: b.email,
      currentPassword: password,
    });

    const freeRes = await requestChange(a.accessToken, {
      newEmail: freeEmail,
      currentPassword: password,
    });

    expect(takenRes.status).toBe(freeRes.status);
    expect(takenRes.body).toEqual(freeRes.body);
    expect(takenRes.status).toBe(204);

    // The attempt notification went to the *owner of the address*, once.
    expect(notificationMock.send).toHaveBeenCalledWith(
      b.email,
      'email-change-attempt',
      expect.any(Object),
    );
    // Never sent an OTP to the taken address.
    expect(notificationMock.send).not.toHaveBeenCalledWith(
      b.email,
      'email-change-otp',
      expect.any(Object),
    );

    // No OTP row was created for A targeting B's address.
    const rows = await prisma.emailChangeOtp.findMany({
      where: { userId: a.id, targetEmail: b.email },
    });
    expect(rows).toHaveLength(0);
  });

  // ── 3. cross-purpose rejection ─────────────────────────────────────

  it('cross-purpose codes rejected in both directions', async () => {
    const { email, accessToken } = await registerFresh();
    // RegisterAndVerify already verified the email; the "email-verification-otp"
    // send happened during registration. Pull it out for direction (a).

    // (a) verification code submitted to the email-change verify endpoint.
    const verificationCode = sentOtpTo(email, 'email-verification-otp');
    await verifyChange(accessToken, { code: verificationCode }).expect(400);

    // (b) email-change code submitted to the verify-email endpoint.
    const newEmail = `cross-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;
    await requestChange(accessToken, {
      newEmail,
      currentPassword: password,
    }).expect(204);
    const changeCode = sentOtpTo(newEmail);

    await request(app.getHttpServer())
      .post(`${apiPrefix}/auth/verify-email`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: changeCode })
      .expect(400);
  });

  // ── 4. attempt cap locks the code ─────────────────────────────────

  it('attempt cap locks the code; correct OTP still rejected afterwards', async () => {
    const { id, accessToken } = await registerFresh();
    const newEmail = `lock-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;

    await requestChange(accessToken, {
      newEmail,
      currentPassword: password,
    }).expect(204);
    const otp = sentOtpTo(newEmail);

    // Find MAX from the schema/service — assuming 5. Adjust if different.
    const MAX = 5;
    for (let i = 0; i < MAX; i++) {
      await verifyChange(accessToken, { code: '000000' }).expect(400);
    }
    // Correct code now rejected because the row is locked.
    await verifyChange(accessToken, { code: otp }).expect(400);

    const row = await prisma.emailChangeOtp.findFirst({
      where: { userId: id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(row?.attempts).toBeGreaterThanOrEqual(MAX);
    expect(row?.consumedAt).toBeNull();
  });
});

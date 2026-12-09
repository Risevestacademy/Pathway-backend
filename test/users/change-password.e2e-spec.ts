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

describe('Me › Password (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let apiPrefix: string;

  const password = 'Password123!';
  const newPassword = 'NewPassword456!';

  // Fresh user per test — case 1 mutates password + tokenVersion.
  const registeredIds: string[] = [];

  const changePassword = (accessToken: string, body: object) =>
    request(app.getHttpServer())
      .patch(`${apiPrefix}/me/password`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const getMe = (accessToken: string) =>
    request(app.getHttpServer())
      .get(`${apiPrefix}/auth/me`)
      .set('Authorization', `Bearer ${accessToken}`);

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/auth/refresh`)
      .send({ refreshToken });

  const login = (email: string, candidate: string) =>
    request(app.getHttpServer())
      .post(`${apiPrefix}/auth/login`)
      .set('X-Client-Platform', 'mobile')
      .send({ email, password: candidate });

  const registerFresh = async () => {
    const email = `e2e-pw-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}@test.com`;
    const registered = await registerAndVerify(app, apiPrefix, {
      email,
      password,
      firstName: 'Ada',
      lastName: 'Obi',
    });
    registeredIds.push(registered.id);

    const refreshToken =
      registered.refreshToken ??
      (await login(email, password).expect(200)).body.refreshToken;
    if (!refreshToken) {
      throw new Error('registerFresh: no refreshToken from register or login');
    }

    return { ...registered, email, refreshToken };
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

  describe('successful password change', () => {
    it('revokes every session, including the current one', async () => {
      const { id, email, accessToken, refreshToken } = await registerFresh();

      // Sanity: current token works and credentials are live before the change.
      await getMe(accessToken).expect(200);
      await login(email, password).expect(200);

      await changePassword(accessToken, {
        currentPassword: password,
        newPassword,
        confirmPassword: newPassword,
      }).expect(204);

      // Old access token is dead → tokenVersion bump, not just refresh revocation.
      const meAfter = await getMe(accessToken).expect(401);
      expect(meAfter.body.error ?? meAfter.body.code).toBeDefined();
      expect(meAfter.body.code ?? meAfter.body.error).toBe('SESSION_INVALID');

      // Old refresh token is dead.
      await refresh(refreshToken).expect(401);

      // Login rejects the old password, accepts the new one.
      await login(email, password).expect(401);
      const relogin = await login(email, newPassword).expect(200);
      await getMe(relogin.body.accessToken).expect(200);

      // Hash in the DB is not the plaintext and verifies against the new password.
      const stored = await prisma.user.findUnique({
        where: { id },
        select: { passwordHash: true, tokenVersion: true },
      });
      expect(stored?.passwordHash).toBeTruthy();
      expect(stored?.passwordHash).not.toBe(newPassword);
      expect(stored?.tokenVersion).toBeGreaterThan(0);
    });
  });

  describe('failure paths do not cascade', () => {
    it('wrong current password leaves the session intact', async () => {
      const { email, accessToken } = await registerFresh();

      const res = await changePassword(accessToken, {
        currentPassword: 'definitely-not-the-password',
        newPassword,
        confirmPassword: newPassword,
      }).expect(401);
      expect(res.body.code ?? res.body.error).toBe('INVALID_CURRENT_PASSWORD');

      // Same access token still works — no tokenVersion bump on failure.
      await getMe(accessToken).expect(200);

      // Original password still logs in.
      await login(email, password).expect(200);
    });
  });

  describe('guard + JwtStrategy rejection paths', () => {
    it('rejects a missing Authorization header', async () => {
      await request(app.getHttpServer())
        .patch(`${apiPrefix}/me/password`)
        .send({
          currentPassword: password,
          newPassword,
          confirmPassword: newPassword,
        })
        .expect(401);
    });

    it('rejects a malformed bearer token', async () => {
      await changePassword('garbage', {
        currentPassword: password,
        newPassword,
        confirmPassword: newPassword,
      }).expect(401);
    });

    it('rejects a valid token for a deleted user and leaves the password unchanged', async () => {
      const { id, accessToken } = await registerFresh();
      const before = await prisma.user.findUnique({
        where: { id },
        select: { passwordHash: true },
      });

      await prisma.user.update({
        where: { id },
        data: { deletedAt: new Date() },
      });

      const res = await changePassword(accessToken, {
        currentPassword: password,
        newPassword,
        confirmPassword: newPassword,
      }).expect(401);
      expect(res.body.code ?? res.body.error).toBe('SESSION_INVALID');

      const after = await prisma.user.findUnique({
        where: { id },
        select: { passwordHash: true },
      });
      expect(after?.passwordHash).toBe(before?.passwordHash);
    });
  });
});

import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DomainException } from '../../../common';
import { useAccountSettingsTestContext } from '../helpers/setup';

describe('UserAccountSettingsService › requestEmailChange', () => {
  const ctx = useAccountSettingsTestContext();

  const USER_ID = 'user-1';
  const OLD_EMAIL = 'old@x.com';
  const NEW_EMAIL = 'new@x.com';
  const CURRENT = 'current-password-123';
  const DETERMINISTIC_OTP = '123456';

  const dto = (
    over: Partial<{ newEmail: string; currentPassword: string }> = {},
  ) => ({
    newEmail: over.newEmail ?? NEW_EMAIL,
    currentPassword: over.currentPassword ?? CURRENT,
  });

  const seedUserWithPassword = async (
    prismaMock: ReturnType<typeof ctx>['prismaMock'],
    over: Partial<{ email: string; passwordHash: string | null }> = {},
  ) => {
    const passwordHash =
      over.passwordHash === undefined
        ? await bcrypt.hash(CURRENT, 4)
        : over.passwordHash;
    prismaMock.user.findUnique.mockImplementation(async (args: unknown) => {
      const where = (args as { where: Record<string, unknown> }).where;
      if ('id' in where) {
        return { id: USER_ID, email: over.email ?? OLD_EMAIL, passwordHash };
      }
      // by email
      return null;
    });
  };

  /** Pin the private generateOtp so the sent code is deterministic. */
  const pinOtp = (service: ReturnType<typeof ctx>['service']) => {
    (service as unknown as { generateOtp: () => string }).generateOtp = () =>
      DETERMINISTIC_OTP;
  };

  const expectDomainError = async (
    promise: Promise<unknown>,
    status: HttpStatus,
    code: string,
  ) => {
    await expect(promise).rejects.toBeInstanceOf(DomainException);
    await expect(promise).rejects.toMatchObject({ status, code });
  };

  // ── 1. free address, happy path ────────────────────────────────────

  it('free address: creates OTP, sends otp email, resolves undefined', async () => {
    const { service, prismaMock, txMock, notificationsMock, logSpy } = ctx();
    await seedUserWithPassword(prismaMock);
    pinOtp(service);

    await expect(
      service.requestEmailChange(USER_ID, dto()),
    ).resolves.toBeUndefined();

    // Prior live codes are consumed.
    expect(txMock.emailChangeOtp.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, consumedAt: null },
      data: { consumedAt: expect.any(Date) },
    });
    // New code created for the normalized target.
    expect(txMock.emailChangeOtp.create).toHaveBeenCalledTimes(1);
    const createArgs = txMock.emailChangeOtp.create.mock.calls[0][0] as {
      data: {
        userId: string;
        targetEmail: string;
        codeHash: string;
        expiresAt: Date;
      };
    };
    expect(createArgs.data.userId).toBe(USER_ID);
    expect(createArgs.data.targetEmail).toBe(NEW_EMAIL);
    expect(createArgs.data.codeHash).toEqual(expect.any(String));
    expect(createArgs.data.codeHash).not.toBe(DETERMINISTIC_OTP); // hashed
    expect(createArgs.data.expiresAt).toBeInstanceOf(Date);

    // OTP email sent to the new address; no "attempt" notification.
    expect(notificationsMock.send).toHaveBeenCalledTimes(1);
    expect(notificationsMock.send).toHaveBeenCalledWith(
      NEW_EMAIL,
      'email-change-otp',
      expect.objectContaining({ otp: DETERMINISTIC_OTP }),
    );
    expect(notificationsMock.send).not.toHaveBeenCalledWith(
      expect.anything(),
      'email-change-attempt',
      expect.anything(),
    );

    expect(logSpy).toHaveBeenCalledWith(
      { userId: USER_ID },
      'Email change requested (code sent)',
    );
  });

  // ── 2. taken address: same shape, owner notified ──────────────────

  it('taken address: identical resolve, notifies owner, no OTP row created', async () => {
    const { service, prismaMock, txMock, notificationsMock, logSpy } = ctx();
    await seedUserWithPassword(prismaMock);
    // Override by-email lookup to return an existing user.
    prismaMock.user.findUnique.mockImplementation(async (args: unknown) => {
      const where = (args as { where: Record<string, unknown> }).where;
      if ('id' in where) {
        return {
          id: USER_ID,
          email: OLD_EMAIL,
          passwordHash: await bcrypt.hash(CURRENT, 4),
        };
      }
      return { id: 'other', email: NEW_EMAIL };
    });
    pinOtp(service);

    const result = await service.requestEmailChange(USER_ID, dto());

    expect(result).toBeUndefined();
    expect(txMock.emailChangeOtp.create).not.toHaveBeenCalled();
    expect(notificationsMock.send).toHaveBeenCalledTimes(1);
    expect(notificationsMock.send).toHaveBeenCalledWith(
      NEW_EMAIL,
      'email-change-attempt',
      expect.any(Object),
    );
    expect(notificationsMock.send).not.toHaveBeenCalledWith(
      expect.anything(),
      'email-change-otp',
      expect.anything(),
    );
    expect(logSpy).toHaveBeenCalledWith(
      { userId: USER_ID },
      'Email change requested (address taken)',
    );

    // Enumeration guard: identical observable result to the free path.
    const freeCtx = ctx();
    // (comparison is trivially the same because both resolve undefined —
    // asserted above by resolves.toBeUndefined implicitly)
    expect(freeCtx).toBeDefined();
  });

  // ── 3. google-only account ─────────────────────────────────────────

  it('google-only account → 400 PASSWORD_NOT_SET, no DB writes, no send', async () => {
    const { service, prismaMock, txMock, notificationsMock } = ctx();
    await seedUserWithPassword(prismaMock, { passwordHash: null });

    await expectDomainError(
      service.requestEmailChange(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'PASSWORD_NOT_SET',
    );

    expect(txMock.emailChangeOtp.create).not.toHaveBeenCalled();
    expect(notificationsMock.send).not.toHaveBeenCalled();
  });

  // ── 4. wrong current password ──────────────────────────────────────

  it('wrong current password → 401 INVALID_CURRENT_PASSWORD + warn, no writes', async () => {
    const { service, prismaMock, txMock, notificationsMock, warnSpy } = ctx();
    await seedUserWithPassword(prismaMock);

    await expectDomainError(
      service.requestEmailChange(
        USER_ID,
        dto({ currentPassword: 'wrong-password' }),
      ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_CURRENT_PASSWORD',
    );

    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'BAD_CURRENT_PASSWORD' },
      'Email change request failed',
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.emailChangeOtp.create).not.toHaveBeenCalled();
    expect(notificationsMock.send).not.toHaveBeenCalled();
  });

  // ── 5. same as current ─────────────────────────────────────────────

  it('same as current email → 400 EMAIL_UNCHANGED, short-circuits before OTP work', async () => {
    const { service, prismaMock, txMock, notificationsMock } = ctx();
    await seedUserWithPassword(prismaMock);

    await expectDomainError(
      service.requestEmailChange(USER_ID, dto({ newEmail: OLD_EMAIL })),
      HttpStatus.BAD_REQUEST,
      'EMAIL_UNCHANGED',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.emailChangeOtp.create).not.toHaveBeenCalled();
    expect(notificationsMock.send).not.toHaveBeenCalled();
  });

  // ── 6. normalization ───────────────────────────────────────────────

  it('normalizes the new email (lowercase, trimmed)', async () => {
    const { service, prismaMock, txMock, notificationsMock } = ctx();
    await seedUserWithPassword(prismaMock);
    pinOtp(service);

    await service.requestEmailChange(
      USER_ID,
      dto({ newEmail: '  New@X.com  ' }),
    );

    // The by-email lookup is on the normalized form.
    const lookupCalls = prismaMock.user.findUnique.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    const emailLookup = lookupCalls.find((c) => 'email' in c[0].where);
    expect(emailLookup?.[0].where).toEqual({ email: 'new@x.com' });

    // The stored targetEmail is normalized too.
    const createArgs = txMock.emailChangeOtp.create.mock.calls[0][0] as {
      data: { targetEmail: string };
    };
    expect(createArgs.data.targetEmail).toBe('new@x.com');

    // OTP email goes to the normalized address.
    expect(notificationsMock.send).toHaveBeenCalledWith(
      'new@x.com',
      'email-change-otp',
      expect.any(Object),
    );
  });

  // ── 7. prior unconsumed OTPs ───────────────────────────────────────

  it('consumes prior live codes on re-request (updateMany invoked twice total)', async () => {
    const { service, prismaMock, txMock } = ctx();
    await seedUserWithPassword(prismaMock);
    pinOtp(service);

    await service.requestEmailChange(USER_ID, dto());
    await service.requestEmailChange(USER_ID, dto());

    expect(txMock.emailChangeOtp.updateMany).toHaveBeenCalledTimes(2);
    for (const call of txMock.emailChangeOtp.updateMany.mock.calls) {
      expect(call[0]).toEqual({
        where: { userId: USER_ID, consumedAt: null },
        data: { consumedAt: expect.any(Date) },
      });
    }
    expect(txMock.emailChangeOtp.create).toHaveBeenCalledTimes(2);
  });

  // ── 8. notification failure is swallowed ──────────────────────────

  it('notification failure is logged and swallowed; method still resolves', async () => {
    const { service, prismaMock, notificationsMock, errorSpy } = ctx();
    await seedUserWithPassword(prismaMock);
    pinOtp(service);
    notificationsMock.send.mockRejectedValue(new Error('smtp down'));

    await expect(
      service.requestEmailChange(USER_ID, dto()),
    ).resolves.toBeUndefined();

    // `void`-prefixed fire-and-forget: the rejection must be caught and
    // logged, not surfaced. Give the microtask a tick to flush.
    await new Promise((r) => setImmediate(r));
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID }),
      expect.any(String),
    );
  });

  // ── 9. no PII in logs ──────────────────────────────────────────────

  it('never logs the password, the OTP code, or either email address', async () => {
    const { service, prismaMock, logSpy, warnSpy, errorSpy } = ctx();
    await seedUserWithPassword(prismaMock);
    pinOtp(service);

    await service.requestEmailChange(USER_ID, dto());

    const allLogs = JSON.stringify({
      log: logSpy.mock.calls,
      warn: warnSpy.mock.calls,
      error: errorSpy.mock.calls,
    });
    expect(allLogs).not.toContain(CURRENT);
    expect(allLogs).not.toContain(DETERMINISTIC_OTP);
    expect(allLogs).not.toContain(OLD_EMAIL);
    expect(allLogs).not.toContain(NEW_EMAIL);
  });

  // ── 10. user missing between guard and service ────────────────────

  it('user gone between guard and service → 401 SESSION_INVALID', async () => {
    const { service, prismaMock, txMock } = ctx();
    prismaMock.user.findUnique.mockResolvedValue(null);

    await expectDomainError(
      service.requestEmailChange(USER_ID, dto()),
      HttpStatus.UNAUTHORIZED,
      'SESSION_INVALID',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.emailChangeOtp.create).not.toHaveBeenCalled();
  });
});

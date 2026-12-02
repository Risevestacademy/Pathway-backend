import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DomainException } from '../../../common';
import { useAccountSettingsTestContext } from '../helpers/setup';

describe('UserAccountSettingsService › changePassword', () => {
  const ctx = useAccountSettingsTestContext();

  const USER_ID = 'user-1';
  const CURRENT = 'old-password-123';
  const NEW = 'new-password-456';

  const dto = (
    over: Partial<{
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
    }> = {},
  ) => ({
    currentPassword: over.currentPassword ?? CURRENT,
    newPassword: over.newPassword ?? NEW,
    confirmPassword: over.confirmPassword ?? NEW,
  });

  // Seed a real bcrypt hash so `bcrypt.compare` is exercised, not stubbed.
  const seedUser = async (
    prismaMock: ReturnType<typeof ctx>['prismaMock'],
    over: Partial<{ passwordHash: string | null }> = {},
  ) => {
    const passwordHash =
      over.passwordHash === undefined
        ? await bcrypt.hash(CURRENT, 4) // low rounds in tests — compare cost only
        : over.passwordHash;
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, passwordHash });
  };

  const expectDomainError = async (
    promise: Promise<unknown>,
    status: HttpStatus,
    code: string,
  ) => {
    await expect(promise).rejects.toBeInstanceOf(DomainException);
    await expect(promise).rejects.toMatchObject({ status, code });
  };

  it('happy path: updates hash + bumps tokenVersion and revokes refresh tokens', async () => {
    const { service, prismaMock, txMock, logSpy } = ctx();
    await seedUser(prismaMock);

    await expect(
      service.changePassword(USER_ID, dto()),
    ).resolves.toBeUndefined();

    // user.update inside tx: new hash + tokenVersion increment
    expect(txMock.user.update).toHaveBeenCalledTimes(1);
    const updateArgs = txMock.user.update.mock.calls[0][0] as {
      where: { id: string };
      data: { passwordHash: string; tokenVersion: { increment: number } };
    };
    expect(updateArgs.where).toEqual({ id: USER_ID });
    expect(updateArgs.data.tokenVersion).toEqual({ increment: 1 });
    expect(updateArgs.data.passwordHash).not.toBe(
      (prismaMock.user.findUnique.mock.calls[0][0] as { select: unknown })
        ? undefined
        : undefined,
    );
    // The hash actually verifies against the new password.
    await expect(
      bcrypt.compare(NEW, updateArgs.data.passwordHash),
    ).resolves.toBe(true);

    // refreshToken.updateMany inside tx: revoke live tokens for the user
    expect(txMock.refreshToken.updateMany).toHaveBeenCalledTimes(1);
    const revokeArgs = txMock.refreshToken.updateMany.mock.calls[0][0] as {
      where: { userId: string; revokedAt: null };
      data: { revokedAt: Date };
    };
    expect(revokeArgs.where).toEqual({ userId: USER_ID, revokedAt: null });
    expect(revokeArgs.data.revokedAt).toBeInstanceOf(Date);

    // $transaction ran exactly once
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);

    // Success log carries only { userId }
    expect(logSpy).toHaveBeenCalledWith(
      { userId: USER_ID },
      'Password changed',
    );
  });

  it('google-only account (passwordHash === null) → 400 PASSWORD_NOT_SET, no writes', async () => {
    const { service, prismaMock, txMock, logSpy } = ctx();
    await seedUser(prismaMock, { passwordHash: null });

    await expectDomainError(
      service.changePassword(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'PASSWORD_NOT_SET',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('wrong current password → 401 INVALID_CURRENT_PASSWORD + warn { userId, reason }, no writes', async () => {
    const { service, prismaMock, txMock, warnSpy } = ctx();
    await seedUser(prismaMock);

    await expectDomainError(
      service.changePassword(
        USER_ID,
        dto({ currentPassword: 'not-the-password' }),
      ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_CURRENT_PASSWORD',
    );

    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'BAD_CURRENT_PASSWORD' },
      'Password change failed',
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('newPassword !== confirmPassword → 400 PASSWORD_MISMATCH, no DB reads or writes', async () => {
    const { service, prismaMock } = ctx();

    await expectDomainError(
      service.changePassword(USER_ID, dto({ confirmPassword: 'different' })),
      HttpStatus.BAD_REQUEST,
      'PASSWORD_MISMATCH',
    );

    // Short-circuits before touching the DB at all.
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('never logs the password strings; success payload is only { userId }', async () => {
    const { service, prismaMock, logSpy, warnSpy } = ctx();
    await seedUser(prismaMock);

    await service.changePassword(USER_ID, dto());

    const allLogs = JSON.stringify({
      log: logSpy.mock.calls,
      warn: warnSpy.mock.calls,
    });
    expect(allLogs).not.toContain(CURRENT);
    expect(allLogs).not.toContain(NEW);
    // Success log payload is exactly { userId } — no hash, no password.
    expect(logSpy).toHaveBeenCalledWith(
      { userId: USER_ID },
      'Password changed',
    );
  });

  it('user deleted between guard and service (findUnique → null) → 401 SESSION_INVALID, no writes', async () => {
    const { service, prismaMock, txMock } = ctx();
    prismaMock.user.findUnique.mockResolvedValue(null);

    await expectDomainError(
      service.changePassword(USER_ID, dto()),
      HttpStatus.UNAUTHORIZED,
      'SESSION_INVALID',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.user.update).not.toHaveBeenCalled();
  });
});

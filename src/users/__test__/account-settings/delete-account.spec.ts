import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Role } from '../../../generated/prisma/client';
import { DomainException } from '../../../common';
import { useAccountSettingsTestContext } from './helpers/setup';

/**
 * Note on DTO.confirm: `DeleteAccountDto` enforces the "DELETE" confirmation
 * via class-validator (`@Equals('DELETE')`), which the controller validates
 * before this service is called. The service intentionally ignores
 * `dto.confirm` — that split is deliberate and reviewed in the controller,
 * not testable from the service unit without mocking property access.
 */
describe('UserAccountSettingsService › deleteAccount', () => {
  const ctx = useAccountSettingsTestContext();

  const USER_ID = 'user-1';
  const REAL_EMAIL = 'old@x.com';
  const PASSWORD = 'Password123!';

  const dto = (
    over: Partial<{ currentPassword: string; confirm: string }> = {},
  ) => ({
    currentPassword: over.currentPassword ?? PASSWORD,
    confirm: over.confirm ?? 'DELETE',
  });

  /**
   * Hashes PASSWORD with real bcrypt (low rounds for speed) so the service's
   * real bcrypt.compare succeeds against dto().currentPassword. For the
   * wrong-password case, override passwordHash or pass a different dto.
   */
  const seedUser = async (
    prismaMock: ReturnType<typeof ctx>['prismaMock'],
    over: Partial<{
      id: string;
      email: string;
      role: string;
      passwordHash: string | null;
      deletedAt: Date | null;
    }> = {},
  ) => {
    const passwordHash =
      over.passwordHash === undefined
        ? await bcrypt.hash(PASSWORD, 4)
        : over.passwordHash;

    prismaMock.user.findUnique.mockResolvedValue({
      id: over.id ?? USER_ID,
      email: over.email ?? REAL_EMAIL,
      role: over.role ?? Role.USER,
      passwordHash,
      deletedAt: over.deletedAt ?? null,
    });
  };

  const expectDomainError = async (
    promise: Promise<unknown>,
    status: HttpStatus,
    code: string,
  ) => {
    await expect(promise).rejects.toBeInstanceOf(DomainException);
    await expect(promise).rejects.toMatchObject({ status, code });
  };

  /** The purge list — mirrors the deleteMany calls in deleteAccount. */
  const PURGE_DELETE_MANY = [
    'userProfile',
    'authIdentity',
    'refreshToken',
    'passwordResetToken',
    'passwordResetOtp',
    'emailVerificationOtp',
    'emailChangeOtp',
    'userSkill',
    'userPathway',
    'userPathwayStep',
    'userTask',
    'userTaskChecklistItem',
    'userResourceCompletion',
    'activityLedger',
    'userBadge',
    'userCareer',
    'userSavedOpportunity',
    'notification',
    'notificationPreference',
    'quizAttempt',
    'dataExport',
    'dataExportRequest',
    'assessment',
  ] as const;

  // ── 1. happy path ──────────────────────────────────────────────────

  it('purges every user-owned model and writes the placeholder row', async () => {
    const { service, prismaMock, txMock, notificationsMock, logSpy, warnSpy } =
      ctx();
    await seedUser(prismaMock);

    await expect(
      service.deleteAccount(USER_ID, dto()),
    ).resolves.toBeUndefined();

    for (const model of PURGE_DELETE_MANY) {
      const fn = txMock[model].deleteMany as jest.Mock;
      expect(fn).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    }

    // assessmentResponse only fires when assessments exist; default [].
    expect(txMock.assessmentResponse.deleteMany).not.toHaveBeenCalled();

    // Staff-side references nulled, never deleted.
    expect(txMock.contentFeedback.updateMany).toHaveBeenCalledWith({
      where: { submittedById: USER_ID },
      data: { submittedById: null, userEmail: null },
    });
    expect(txMock.source.updateMany).toHaveBeenCalledWith({
      where: { verifiedById: USER_ID },
      data: { verifiedById: null },
    });
    expect(txMock.career.updateMany).toHaveBeenCalledTimes(2);
    expect(txMock.career.updateMany).toHaveBeenCalledWith({
      where: { publishedById: USER_ID },
      data: { publishedById: null },
    });
    expect(txMock.career.updateMany).toHaveBeenCalledWith({
      where: { reviewedById: USER_ID },
      data: { reviewedById: null },
    });

    // Placeholder row.
    const updateArgs = txMock.user.update.mock.calls[0][0] as {
      where: { id: string };
      data: {
        email: string;
        passwordHash: string | null;
        deletedAt: Date;
        tokenVersion: { increment: number };
        analyticsEnabled: boolean;
      };
    };
    expect(updateArgs.where).toEqual({ id: USER_ID });
    expect(updateArgs.data.email).toBe(`deleted-${USER_ID}@deleted.invalid`);
    expect(updateArgs.data.email).toMatch(/@deleted\.invalid$/);
    expect(updateArgs.data.passwordHash).toBeNull();
    expect(updateArgs.data.deletedAt).toBeInstanceOf(Date);
    expect(updateArgs.data.tokenVersion).toEqual({ increment: 1 });
    expect(updateArgs.data.analyticsEnabled).toBe(false);

    // Email sent to the real address, before the placeholder replaces it.
    expect(notificationsMock.send).toHaveBeenCalledWith(
      REAL_EMAIL,
      'account-deleted',
      {},
    );

    // Success log is { userId } only.
    expect(logSpy).toHaveBeenCalledWith({ userId: USER_ID }, 'Account deleted');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // ── 2. placeholder format ─────────────────────────────────────────

  it('placeholder email is deterministic: deleted-<userId>@deleted.invalid', async () => {
    const { service, prismaMock, txMock } = ctx();
    await seedUser(prismaMock);
    await service.deleteAccount(USER_ID, dto());

    const data = (
      txMock.user.update.mock.calls[0][0] as {
        data: { email: string };
      }
    ).data;
    expect(data.email).toBe(`deleted-${USER_ID}@deleted.invalid`);
    expect(data.email).toMatch(/^deleted-[^@]+@deleted\.invalid$/);
  });

  // ── 3. staff refused ──────────────────────────────────────────────

  it.each([Role.EDITOR, Role.REVIEWER, Role.PUBLISHER, Role.ADMIN])(
    'staff role %s → 403 STAFF_CANNOT_DELETE, no writes, no email',
    async (role) => {
      const { service, prismaMock, txMock, notificationsMock, warnSpy } = ctx();
      await seedUser(prismaMock, { role });

      await expectDomainError(
        service.deleteAccount(USER_ID, dto()),
        HttpStatus.FORBIDDEN,
        'STAFF_CANNOT_DELETE',
      );

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(txMock.user.update).not.toHaveBeenCalled();
      expect(notificationsMock.send).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    },
  );

  // ── 4. google-only refused ────────────────────────────────────────

  it('passwordHash null → 400 PASSWORD_NOT_SET, no writes, no email', async () => {
    const { service, prismaMock, txMock, notificationsMock } = ctx();
    await seedUser(prismaMock, { passwordHash: null });

    await expectDomainError(
      service.deleteAccount(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'PASSWORD_NOT_SET',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(notificationsMock.send).not.toHaveBeenCalled();
  });

  // ── 5. wrong password ─────────────────────────────────────────────

  it('wrong password → 401 INVALID_CURRENT_PASSWORD + warn, no writes, no email', async () => {
    const { service, prismaMock, txMock, notificationsMock, warnSpy } = ctx();
    await seedUser(prismaMock);

    await expectDomainError(
      service.deleteAccount(
        USER_ID,
        dto({ currentPassword: 'wrong-password' }),
      ),
      HttpStatus.UNAUTHORIZED,
      'INVALID_CURRENT_PASSWORD',
    );

    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'BAD_CURRENT_PASSWORD' },
      'Account deletion failed',
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(notificationsMock.send).not.toHaveBeenCalled();
  });

  // ── 6. user missing ───────────────────────────────────────────────

  it('user gone between guard and service → 401 SESSION_INVALID', async () => {
    const { service, prismaMock } = ctx();
    prismaMock.user.findUnique.mockResolvedValue(null);

    await expectDomainError(
      service.deleteAccount(USER_ID, dto()),
      HttpStatus.UNAUTHORIZED,
      'SESSION_INVALID',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  // ── 7. already deleted ────────────────────────────────────────────

  it('already-deleted user → 401 SESSION_INVALID', async () => {
    const { service, prismaMock } = ctx();
    await seedUser(prismaMock, {
      deletedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await expectDomainError(
      service.deleteAccount(USER_ID, dto()),
      HttpStatus.UNAUTHORIZED,
      'SESSION_INVALID',
    );

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  // ── 8. email before transaction ───────────────────────────────────

  it('sends the email before the transaction runs (placeholder safety)', async () => {
    const { service, prismaMock, txMock, notificationsMock } = ctx();
    await seedUser(prismaMock);

    await service.deleteAccount(USER_ID, dto());

    const sendOrder = (notificationsMock.send.mock.invocationCallOrder ??
      [])[0];
    const firstDeleteOrder = (txMock.userProfile.deleteMany.mock
      .invocationCallOrder ?? [])[0];
    expect(sendOrder).toBeDefined();
    expect(firstDeleteOrder).toBeDefined();
    // Fired (scheduled) before the tx's first delete. `void` means the
    // promise isn't awaited, but the call — and its call order — is.
    expect(sendOrder).toBeLessThan(firstDeleteOrder);
  });

  // ── 9. email failure doesn't block deletion ──────────────────────

  it('send rejection is logged and swallowed; the transaction still runs', async () => {
    const { service, prismaMock, txMock, notificationsMock, warnSpy } = ctx();
    await seedUser(prismaMock);
    notificationsMock.send.mockRejectedValue(new Error('smtp down'));

    await expect(
      service.deleteAccount(USER_ID, dto()),
    ).resolves.toBeUndefined();

    // Let the fire-and-forget rejection handler run.
    await new Promise((r) => setImmediate(r));

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txMock.user.update).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID, reason: 'SEND_ERROR' }),
      expect.any(String),
    );
  });

  // ── 10. no PII in logs ────────────────────────────────────────────

  it('never logs the real email or the placeholder', async () => {
    const { service, prismaMock, logSpy, warnSpy } = ctx();
    await seedUser(prismaMock);
    await service.deleteAccount(USER_ID, dto());

    const allLogs = JSON.stringify({
      log: logSpy.mock.calls,
      warn: warnSpy.mock.calls,
    });
    expect(allLogs).not.toContain(REAL_EMAIL);
    expect(allLogs).not.toContain('deleted-');
    expect(allLogs).not.toContain(`deleted-${USER_ID}@deleted.invalid`);
  });
});

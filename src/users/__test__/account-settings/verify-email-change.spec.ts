import { describe, expect, it } from '@jest/globals';
import { HttpStatus } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { DomainException } from '../../../common';
import { useAccountSettingsTestContext } from '../helpers/setup';
import { hashToken } from '../../../auth/utils/hashToken';

describe('UserAccountSettingsService › verifyEmailChange', () => {
  const ctx = useAccountSettingsTestContext();

  const USER_ID = 'user-1';
  const TARGET = 'new@x.com';
  const CODE = '654321';

  const OTP_ROW = {
    id: 'otp-1',
    userId: USER_ID,
    targetEmail: TARGET,
    codeHash: 'hashed-code', // matched in tests via the hashToken mock
    attempts: 0,
    expiresAt: new Date('2026-12-31T00:00:00.000Z'),
    consumedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const HASH_OF_CODE = 'hashed-code';

  /**
   * The service calls `hashToken(dto.code)`. We can't reach into the imported
   * module easily, so instead we make findFirst return a row whose `codeHash`
   * matches what the service will compute — by patching the service's own
   * `hashToken` dependency via spy, or by choosing the row's codeHash to be
   * the string the real hashToken will produce. Since the unit runs against
   * the real hashToken, the simplest reliable approach is to require the
   * caller to pass `HASH_OF_CODE = hashToken(CODE)` as the row's codeHash:
   * we compute it once at module load (deterministic for a fixed CODE).
   */
  const dto = (over: Partial<{ code: string }> = {}) => ({
    code: over.code ?? CODE,
  });

  const userResponse = { id: USER_ID, email: TARGET, emailVerified: true };

  const seedFindFirst = (
    txMock: ReturnType<typeof ctx>['txMock'],
    row: typeof OTP_ROW | null,
  ) => {
    txMock.emailChangeOtp.findFirst.mockResolvedValue(row);
  };

  const expectDomainError = async (
    promise: Promise<unknown>,
    status: HttpStatus,
    code: string,
  ) => {
    await expect(promise).rejects.toBeInstanceOf(DomainException);
    await expect(promise).rejects.toMatchObject({ status, code });
  };

  // ── 1. happy path ──────────────────────────────────────────────────

  it('happy path: updates user email, bumps tokenVersion, revokes refresh tokens', async () => {
    const { service, txMock, usersMock, logSpy } = ctx();

    // The row's codeHash must equal hashToken(CODE). Easiest: construct the
    // row after computing the real hash.
    const matchingRow = { ...OTP_ROW, codeHash: hashToken(CODE) };
    seedFindFirst(txMock, matchingRow);
    txMock.emailChangeOtp.updateMany
      .mockResolvedValueOnce({ count: 1 }) // attempts increment
      .mockResolvedValueOnce({ count: 1 }); // consume all live
    usersMock.findById.mockResolvedValue({ id: USER_ID });
    usersMock.toUserResponse.mockReturnValue(userResponse);

    const result = await service.verifyEmailChange(USER_ID, dto());

    expect(result).toEqual(userResponse);
    // user.update: new email + verifiedAt + tokenVersion bump
    expect(txMock.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: {
        email: TARGET,
        emailVerifiedAt: expect.any(Date),
        tokenVersion: { increment: 1 },
      },
    });
    // consume-live updateMany (the second one)
    expect(txMock.emailChangeOtp.updateMany).toHaveBeenCalledTimes(2);
    expect(txMock.emailChangeOtp.updateMany.mock.calls[1][0]).toEqual({
      where: { userId: USER_ID, consumedAt: null },
      data: { consumedAt: expect.any(Date) },
    });
    // refresh tokens revoked
    expect(txMock.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    // final log only carries userId
    expect(logSpy).toHaveBeenCalledWith({ userId: USER_ID }, 'Email changed');
  });

  // ── 2. no live OTP row ─────────────────────────────────────────────

  it('no live OTP row → 400 INVALID_OR_EXPIRED_CODE + warn OTP_EXPIRED_OR_LOCKED, no writes', async () => {
    const { service, txMock, warnSpy } = ctx();
    seedFindFirst(txMock, null);

    await expectDomainError(
      service.verifyEmailChange(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'INVALID_OR_EXPIRED_CODE',
    );

    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'OTP_EXPIRED_OR_LOCKED' },
      'Email change verification failed',
    );
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  // ── 3. attempt cap hit ─────────────────────────────────────────────

  it('attempt cap hit → 400 INVALID_OR_EXPIRED_CODE, no user.update', async () => {
    const { service, txMock, warnSpy } = ctx();
    seedFindFirst(txMock, OTP_ROW);
    txMock.emailChangeOtp.updateMany.mockResolvedValueOnce({ count: 0 });

    await expectDomainError(
      service.verifyEmailChange(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'INVALID_OR_EXPIRED_CODE',
    );

    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'OTP_EXPIRED_OR_LOCKED' },
      'Email change verification failed',
    );
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  // ── 4. wrong code ──────────────────────────────────────────────────

  it('wrong code → 400 INVALID_OR_EXPIRED_CODE; increment IS committed; user.update NOT called', async () => {
    const { service, txMock, warnSpy } = ctx();
    // Row hash deliberately differs from the hash of submitted code.
    seedFindFirst(txMock, { ...OTP_ROW, codeHash: 'not-the-hash' });
    txMock.emailChangeOtp.updateMany.mockResolvedValueOnce({ count: 1 });

    await expectDomainError(
      service.verifyEmailChange(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'INVALID_OR_EXPIRED_CODE',
    );

    // Attempt was counted (the increment ran and committed inside the tx).
    expect(txMock.emailChangeOtp.updateMany).toHaveBeenCalledWith({
      where: { id: OTP_ROW.id, attempts: { lt: expect.any(Number) } },
      data: { attempts: { increment: 1 } },
    });
    expect(txMock.user.update).not.toHaveBeenCalled();
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'INVALID_OTP' },
      'Email change verification failed',
    );
  });

  // ── 5. model isolation ─────────────────────────────────────────────

  it('never touches emailVerificationOtp (absent on the mock — access would throw)', async () => {
    const { service, txMock } = ctx();

    seedFindFirst(txMock, { ...OTP_ROW, codeHash: hashToken(CODE) });
    txMock.emailChangeOtp.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    const { usersMock } = ctx();
    usersMock.findById.mockResolvedValue({ id: USER_ID });
    usersMock.toUserResponse.mockReturnValue(userResponse);

    // If the service accesses prisma.emailVerificationOtp, it is undefined
    // and this throws — which is the assertion.
    await expect(
      service.verifyEmailChange(USER_ID, dto()),
    ).resolves.toBeDefined();
  });

  // ── 6. P2002 race ──────────────────────────────────────────────────

  it('email taken at write time (P2002) → 400 INVALID_OR_EXPIRED_CODE, refresh not revoked', async () => {
    const { service, txMock, warnSpy } = ctx();
    seedFindFirst(txMock, { ...OTP_ROW, codeHash: hashToken(CODE) });
    txMock.emailChangeOtp.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });

    const p2002 = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`email`)',
      { code: 'P2002', clientVersion: 'test' },
    );
    txMock.user.update.mockRejectedValue(p2002);

    await expectDomainError(
      service.verifyEmailChange(USER_ID, dto()),
      HttpStatus.BAD_REQUEST,
      'INVALID_OR_EXPIRED_CODE',
    );

    // The catch returns `{ ok:false, reason:'OTP_EXPIRED_OR_LOCKED' }`.
    expect(warnSpy).toHaveBeenCalledWith(
      { userId: USER_ID, reason: 'OTP_EXPIRED_OR_LOCKED' },
      'Email change verification failed',
    );
    // refreshToken.updateMany must NOT run after the throw.
    expect(txMock.refreshToken.updateMany).not.toHaveBeenCalled();
    // users.findById / toUserResponse not reached.
    expect(ctx().usersMock.findById).not.toHaveBeenCalled();
  });

  // ── 7. no PII in logs ──────────────────────────────────────────────

  it('never logs the code, the code hash, or the target email', async () => {
    const { service, txMock, usersMock, logSpy, warnSpy } = ctx();
    seedFindFirst(txMock, { ...OTP_ROW, codeHash: hashToken(CODE) });
    txMock.emailChangeOtp.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    usersMock.findById.mockResolvedValue({ id: USER_ID });
    usersMock.toUserResponse.mockReturnValue(userResponse);

    await service.verifyEmailChange(USER_ID, dto());

    const allLogs = JSON.stringify({
      log: logSpy.mock.calls,
      warn: warnSpy.mock.calls,
    });
    expect(allLogs).not.toContain(CODE);
    expect(allLogs).not.toContain(hashToken(CODE));
    expect(allLogs).not.toContain(TARGET);
  });
});

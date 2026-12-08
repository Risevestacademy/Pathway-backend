import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { jest } from '@jest/globals';
import { DomainException } from '../../common';
import { UserSessionLookup } from '../../users/user-session-lookup.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let findActive: jest.Mock<(userId: string) => Promise<unknown>>;

  const JWT_SECRET = 'test-access-secret';

  const activeRow = {
    id: 'user-1',
    email: 'dev@example.com',
    role: 'USER',
    tokenVersion: 3,
    deletedAt: null,
  };

  const basePayload: JwtPayload = {
    sub: 'user-1',
    email: 'dev@example.com',
    role: 'USER',
    tv: 3,
  };

  const expectSessionInvalid = async (promise: Promise<unknown>) => {
    await expect(promise).rejects.toBeInstanceOf(DomainException);
    await expect(promise).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
      code: 'SESSION_INVALID',
    });
  };

  beforeEach(async () => {
    findActive = jest.fn<(userId: string) => Promise<unknown>>();
    findActive.mockResolvedValue(activeRow);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: UserSessionLookup, useValue: { findActive } },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'JWT_ACCESS_SECRET') return JWT_SECRET;
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
  });

  describe('validate', () => {
    it('returns { id, email, role } when the session row matches', async () => {
      const result = await strategy.validate({ ...basePayload });

      expect(result).toEqual({
        id: activeRow.id,
        email: activeRow.email,
        role: activeRow.role,
      });
    });

    it('returns the role from the DB row, not the payload', async () => {
      findActive.mockResolvedValue({ ...activeRow, role: 'EDITOR' });

      const result = await strategy.validate({ ...basePayload, role: 'ADMIN' });

      expect(result.role).toBe('EDITOR');
    });

    it('returns the email from the DB row, not the payload', async () => {
      const dbEmail = 'canonical@example.com';
      findActive.mockResolvedValue({ ...activeRow, email: dbEmail });

      const result = await strategy.validate({
        ...basePayload,
        email: dbEmail,
      });

      expect(result.email).toBe(dbEmail);
    });

    it('looks up the session by payload.sub', async () => {
      await strategy.validate({ ...basePayload });

      expect(findActive).toHaveBeenCalledWith('user-1');
    });

    it('throws SESSION_INVALID 401 when findActive returns null', async () => {
      findActive.mockResolvedValue(null);

      await expectSessionInvalid(strategy.validate({ ...basePayload }));
    });

    it('throws SESSION_INVALID 401 when the session is soft-deleted', async () => {
      findActive.mockResolvedValue({
        ...activeRow,
        deletedAt: new Date('2026-01-01T00:00:00.000Z'),
      });

      await expectSessionInvalid(strategy.validate({ ...basePayload }));
    });

    it('throws SESSION_INVALID 401 when payload.email does not match the row', async () => {
      findActive.mockResolvedValue({
        ...activeRow,
        email: 'someone-else@example.com',
      });

      await expectSessionInvalid(strategy.validate({ ...basePayload }));
    });

    it('throws SESSION_INVALID 401 when payload.tv does not match tokenVersion', async () => {
      await expectSessionInvalid(strategy.validate({ ...basePayload, tv: 4 }));
    });

    it('throws SESSION_INVALID 401 when payload.tv is undefined (hard cutover)', async () => {
      const { tv: _tv, ...withoutTv } = basePayload;

      await expectSessionInvalid(
        strategy.validate(withoutTv as unknown as JwtPayload),
      );
    });
  });
});

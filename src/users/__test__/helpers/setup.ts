import { beforeEach, afterEach, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { UserAccountSettingsService } from '../../user-account-settings.service';
import { PrismaService } from '../../../prisma';
import {
  makePrismaMock,
  makeTxMock,
  type PrismaMock,
  type TxMock,
} from './mocks';

export type AccountSettingsTestContext = {
  service: UserAccountSettingsService;
  txMock: TxMock;
  prismaMock: PrismaMock;
  logSpy: jest.SpiedFunction<Logger['log']>;
  warnSpy: jest.SpiedFunction<Logger['warn']>;
};

/**
 * Wire up the per-test scaffolding for a UserAccountSettingsService spec.
 *
 * Returns a getter so tests read `ctx().service` — the context is recreated
 * fresh in `beforeEach`, matching the publishing helper pattern.
 */
export const useAccountSettingsTestContext =
  (): (() => AccountSettingsTestContext) => {
    let ctx: AccountSettingsTestContext;

    beforeEach(async () => {
      jest.clearAllMocks();
      const txMock = makeTxMock();
      const prismaMock = makePrismaMock(txMock);

      // Default happy-path wiring; individual tests override with
      // `.mockResolvedValueOnce` / `.mockResolvedValue`.
      txMock.user.update.mockResolvedValue({});
      txMock.refreshToken.updateMany.mockResolvedValue({ count: 0 });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UserAccountSettingsService,
          { provide: PrismaService, useValue: prismaMock },
        ],
      }).compile();

      const service = module.get<UserAccountSettingsService>(
        UserAccountSettingsService,
      );

      const logSpy = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      ctx = { service, txMock, prismaMock, logSpy, warnSpy };
      (ctx as unknown as { _spies: jest.SpiedFunction<never>[] })._spies = [
        logSpy,
        warnSpy,
      ] as never;
    });

    afterEach(() => {
      const spies = (
        ctx as unknown as {
          _spies?: jest.SpiedFunction<never>[];
        }
      )._spies;
      spies?.forEach((s) => s.mockRestore());
    });

    return () => ctx;
  };

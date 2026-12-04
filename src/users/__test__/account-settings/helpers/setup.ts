import { jest } from '@jest/globals';
import { beforeEach, afterEach } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { UserAccountSettingsService } from '../../../user-account-settings.service';
import { PrismaService } from '../../../../prisma';
import { UsersService } from '../../../users.service';
import { NotificationService } from '../../../../notifications';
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
  usersMock: {
    findById: jest.Mock<() => Promise<unknown>>;
    toUserResponse: jest.Mock<(u: unknown) => unknown>;
  };
  notificationsMock: {
    send: jest.Mock<
      (to: string, template: string, data: object) => Promise<void>
    >;
  };
  logSpy: jest.SpiedFunction<Logger['log']>;
  warnSpy: jest.SpiedFunction<Logger['warn']>;
  errorSpy: jest.SpiedFunction<Logger['error']>;
};

export const useAccountSettingsTestContext =
  (): (() => AccountSettingsTestContext) => {
    let ctx: AccountSettingsTestContext;

    beforeEach(async () => {
      jest.clearAllMocks();
      const txMock = makeTxMock();
      const prismaMock = makePrismaMock(txMock);

      txMock.user.update.mockResolvedValue({});
      txMock.refreshToken.updateMany.mockResolvedValue({ count: 0 });
      txMock.emailChangeOtp.updateMany.mockResolvedValue({ count: 1 });
      txMock.emailChangeOtp.create.mockResolvedValue({});
      txMock.assessment.findMany.mockResolvedValue([]); // keep if you want explicit empty
      txMock.assessment.deleteMany.mockResolvedValue({ count: 0 }); // optional
      txMock.assessmentResponse.deleteMany.mockResolvedValue({ count: 0 }); // optional

      const usersMock = {
        findById: jest.fn<() => Promise<unknown>>(),
        toUserResponse: jest
          .fn<(u: unknown) => unknown>()
          .mockImplementation((u) => u),
      };
      const notificationsMock = {
        send: jest
          .fn<(to: string, template: string, data: object) => Promise<void>>()
          .mockResolvedValue(undefined),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UserAccountSettingsService,
          { provide: PrismaService, useValue: prismaMock },
          { provide: UsersService, useValue: usersMock },
          { provide: NotificationService, useValue: notificationsMock },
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
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      ctx = {
        service,
        txMock,
        prismaMock,
        usersMock,
        notificationsMock,
        logSpy,
        warnSpy,
        errorSpy,
      };
      (ctx as unknown as { _spies: jest.SpiedFunction<never>[] })._spies = [
        logSpy,
        warnSpy,
        errorSpy,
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

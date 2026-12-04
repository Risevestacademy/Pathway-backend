import { jest } from '@jest/globals';
import type { PrismaService } from '../../../prisma';
import type { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../../config';

export type DataExportPrismaMock = {
  dataExportRequest: {
    count: jest.Mock<
      (args: {
        where: { userId: string; succeededAt: { gte: Date } };
      }) => Promise<number>
    >;
    create: jest.Mock<
      (args: {
        data: {
          userId: string;
          export: {
            create: {
              userId: string;
              tokenHash: string;
              expiresAt: Date;
              status: 'PENDING';
            };
          };
        };
      }) => Promise<unknown>
    >;
  };
  dataExport: {
    findUnique: jest.Mock<() => Promise<unknown>>;
  };
  $queryRaw: jest.Mock<() => Promise<unknown>>;
  $transaction: jest.Mock<
    (cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>
  >;
};

export type DataExportConfigMock = {
  get: jest.Mock<(key: string, opts?: unknown) => unknown>;
};

export function createPrismaMock(): DataExportPrismaMock {
  const tx = {
    dataExportRequest: {
      count: jest.fn<() => Promise<number>>().mockResolvedValue(0),
      create: jest
        .fn<(args: unknown) => Promise<unknown>>()
        .mockResolvedValue({}),
    },
  };

  return {
    dataExportRequest: tx.dataExportRequest,
    dataExport: {
      findUnique: jest.fn<() => Promise<unknown>>().mockResolvedValue(null),
    },
    $queryRaw: jest.fn<() => Promise<unknown>>().mockResolvedValue([]),
    $transaction: jest
      .fn<(cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>>()
      .mockImplementation((cb) => cb(tx)),
  };
}

export function createConfigMock(): DataExportConfigMock {
  return {
    get: jest.fn((key: string) => {
      if (key === 'DATA_EXPORT_DAILY_LIMIT') return 1;
      if (key === 'DATA_EXPORT_TOKEN_TTL_MINUTES') return 10080;
      return undefined;
    }),
  };
}

/** Convenience: coerce the loose mock into the shape DataExportsService expects. */
export const asPrisma = (m: DataExportPrismaMock) =>
  m as unknown as PrismaService;

export const asConfig = (m: DataExportConfigMock) =>
  m as unknown as ConfigService<EnvironmentVariables, true>;

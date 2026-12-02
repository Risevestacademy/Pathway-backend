import { jest } from '@jest/globals';

export const makeTxMock = () => ({
  user: {
    update: jest.fn<() => Promise<unknown>>(),
  },
  refreshToken: {
    updateMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  emailChangeOtp: {
    updateMany: jest.fn<() => Promise<{ count: number }>>(),
    create: jest.fn<() => Promise<unknown>>(),
    findFirst: jest.fn<() => Promise<unknown>>(),
  },
});

export type TxMock = ReturnType<typeof makeTxMock>;

export const makePrismaMock = (txMock: TxMock) => ({
  user: {
    findUnique: jest.fn<() => Promise<unknown>>(),
  },
  // The service must NOT touch emailVerificationOtp — leaving it undefined
  // means any accidental access throws and fails the test loudly (case 5).
  $transaction: jest.fn(async (cb: (tx: TxMock) => Promise<unknown>) =>
    cb(txMock),
  ),
});

export type PrismaMock = ReturnType<typeof makePrismaMock>;

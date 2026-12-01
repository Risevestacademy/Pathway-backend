import { jest } from '@jest/globals';

export const makeTxMock = () => ({
  user: {
    update: jest.fn<() => Promise<unknown>>(),
  },
  refreshToken: {
    updateMany: jest.fn<() => Promise<{ count: number }>>(),
  },
});

export type TxMock = ReturnType<typeof makeTxMock>;

export const makePrismaMock = (txMock: TxMock) => ({
  user: {
    findUnique: jest.fn<() => Promise<unknown>>(),
  },
  $transaction: jest.fn(async (cb: (tx: TxMock) => Promise<unknown>) =>
    cb(txMock),
  ),
});

export type PrismaMock = ReturnType<typeof makePrismaMock>;

import { jest } from '@jest/globals';

export const makeTxMock = () => ({
  user: {
    update: jest.fn<() => Promise<unknown>>(),
  },
  refreshToken: {
    updateMany: jest.fn<() => Promise<{ count: number }>>(),
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  emailChangeOtp: {
    updateMany: jest.fn<() => Promise<{ count: number }>>(),
    create: jest.fn<() => Promise<unknown>>(),
    findFirst: jest.fn<() => Promise<unknown>>(),
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },

  // ── delete-account purge list ───────────────────────────────────────
  userProfile: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  authIdentity: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  passwordResetToken: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  passwordResetOtp: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  emailVerificationOtp: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  userSkill: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userPathway: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userPathwayStep: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userTask: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userTaskChecklistItem: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  userResourceCompletion: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  activityLedger: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userBadge: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userCareer: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  userSavedOpportunity: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  notification: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  notificationPreference: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  quizAttempt: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  dataExport: { deleteMany: jest.fn<() => Promise<{ count: number }>>() },
  dataExportRequest: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  assessment: {
    findMany: jest.fn<() => Promise<Array<{ id: string }>>>(),
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  assessmentResponse: {
    deleteMany: jest.fn<() => Promise<{ count: number }>>(),
  },
  contentFeedback: { updateMany: jest.fn<() => Promise<{ count: number }>>() },
  source: { updateMany: jest.fn<() => Promise<{ count: number }>>() },
  career: { updateMany: jest.fn<() => Promise<{ count: number }>>() },
});

export type TxMock = ReturnType<typeof makeTxMock>;

export const makePrismaMock = (txMock: TxMock) => ({
  user: {
    findUnique: jest.fn<() => Promise<unknown>>(),
  },
  // emailVerificationOtp deliberately absent on the *root* client — the
  // service only touches it inside the transaction (purge), so any
  // accidental root-level access throws loudly.
  $transaction: jest.fn(async (cb: (tx: TxMock) => Promise<unknown>) =>
    cb(txMock),
  ),
});

export type PrismaMock = ReturnType<typeof makePrismaMock>;

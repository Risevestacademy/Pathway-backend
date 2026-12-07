import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyOutlookPlan } from './outlook.apply';
import type { OutlookSnapshot } from './outlook.types';

const asTx = (t: TxMock): Prisma.TransactionClient =>
  t as unknown as Prisma.TransactionClient;

const plan = (operations: PlanOperation[]): RevisionPlan => ({
  operations,
  blockers: [],
  advisories: [],
  stale: false,
});

const update = (field: string, after: unknown): PlanOperation => ({
  kind: 'update',
  section: 'outlook',
  entityId: 'outlook-1',
  field,
  before: null,
  after,
});

const createSnap = (
  overrides: Partial<OutlookSnapshot> = {},
): OutlookSnapshot => ({
  schemaVersion: 1,
  id: 'new-1',
  careerId: 'career-1',
  type: 'SALARY',
  geography: 'UK',
  sourceId: null,
  period: '2025',
  median: '30000.00',
  percentile25: null,
  percentile75: null,
  currency: 'GBP',
  payPeriod: 'year',
  grossOrNet: 'gross',
  experienceLevel: null,
  baseYear: null,
  baseValue: null,
  projectedYear: null,
  projectedValue: null,
  growthPercent: null,
  demandLevel: null,
  ...overrides,
});

describe('applyOutlookPlan', () => {
  it('writes the decimal strings the snapshot carried in one update', async () => {
    const t = makeTxMock();

    const result = await applyOutlookPlan(
      asTx(t),
      plan([
        update('median', '35000.00'),
        update('growthPercent', '8.50'),
        update('sourceId', 'source-1'),
      ]),
      'outlook-1',
    );

    expect(t.outlookData.update).toHaveBeenCalledTimes(1);
    expect(t.outlookData.update).toHaveBeenCalledWith({
      where: { id: 'outlook-1' },
      data: {
        median: '35000.00',
        growthPercent: '8.50',
        sourceId: 'source-1',
      },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('creates an outlook row using careerId from the snapshot and records createdIds', async () => {
    const t = makeTxMock();
    t.outlookData.create.mockResolvedValue({ id: 'real-outlook-1' } as never);
    const snap = createSnap();

    const result = await applyOutlookPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'outlook', entityId: 'new-1', after: snap },
      ]),
      'new-1',
    );

    expect(t.outlookData.create).toHaveBeenCalledTimes(1);
    expect(t.outlookData.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        careerId: 'career-1',
        type: 'SALARY',
        geography: 'UK',
        period: '2025',
        median: '30000.00',
      }),
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-outlook-1']]));
  });

  it('falls back to ctx.contextId when snapshot.careerId is omitted on create', async () => {
    const t = makeTxMock();
    t.outlookData.create.mockResolvedValue({ id: 'real-outlook-2' } as never);
    const snap = createSnap({ careerId: undefined });

    const result = await applyOutlookPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'outlook', entityId: 'new-1', after: snap },
      ]),
      'new-1',
      { contextType: 'CAREER', contextId: 'career-from-ctx' },
    );

    expect(t.outlookData.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        careerId: 'career-from-ctx',
      }),
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-outlook-2']]));
  });

  it('throws when create has neither snapshot.careerId nor ctx.contextId', async () => {
    const t = makeTxMock();
    const snap = createSnap({ careerId: undefined });

    await expect(
      applyOutlookPlan(
        asTx(t),
        plan([
          {
            kind: 'create',
            section: 'outlook',
            entityId: 'new-1',
            after: snap,
          },
        ]),
        'new-1',
      ),
    ).rejects.toThrow('OUTLOOK apply: no careerId in snapshot or ctx');
  });

  it('deletes an outlook row by entityId', async () => {
    const t = makeTxMock();
    t.outlookData.delete.mockResolvedValue({} as never);

    const result = await applyOutlookPlan(
      asTx(t),
      plan([{ kind: 'delete', section: 'outlook', entityId: 'outlook-1' }]),
      'outlook-1',
    );

    expect(t.outlookData.delete).toHaveBeenCalledTimes(1);
    expect(t.outlookData.delete).toHaveBeenCalledWith({
      where: { id: 'outlook-1' },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyOutlookPlan(asTx(t), plan([]), 'outlook-1');

    expect(t.outlookData.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });
});

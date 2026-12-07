import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applySourcePlan } from './source.apply';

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
  section: 'sources',
  entityId: 'source-1',
  field,
  before: 'old',
  after,
});

describe('applySourcePlan', () => {
  it('groups field updates into one tx.source.update', async () => {
    const t = makeTxMock();

    const result = await applySourcePlan(
      asTx(t),
      plan([
        update('name', 'BLS'),
        update('url', null),
        update('lastCheckedAt', '2026-02-01T00:00:00.000Z'),
      ]),
      'source-1',
    );

    expect(t.source.update).toHaveBeenCalledTimes(1);
    expect(t.source.update).toHaveBeenCalledWith({
      where: { id: 'source-1' },
      data: {
        name: 'BLS',
        url: null,
        lastCheckedAt: '2026-02-01T00:00:00.000Z',
      },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applySourcePlan(asTx(t), plan([]), 'source-1');

    expect(t.source.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('creates a source and maps its temp ID to the created ID', async () => {
    const t = makeTxMock();
    t.source.create.mockResolvedValue({ id: 'real-1' } as never);

    const result = await applySourcePlan(
      asTx(t),
      plan([
        {
          kind: 'create',
          section: 'sources',
          entityId: 'new-1',
          after: {
            schemaVersion: 1,
            id: 'new-1',
            name: 'O*NET',
            url: 'https://www.onetonline.org',
            lastCheckedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      ]),
      'new-1',
    );

    expect(t.source.create).toHaveBeenCalledTimes(1);
    expect(t.source.create).toHaveBeenCalledWith({
      data: {
        name: 'O*NET',
        url: 'https://www.onetonline.org',
        lastCheckedAt: '2026-01-01T00:00:00.000Z',
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-1']]));
  });

  it('deletes a source and returns empty createdIds', async () => {
    const t = makeTxMock();
    t.source.delete.mockResolvedValue({} as never);

    const result = await applySourcePlan(
      asTx(t),
      plan([
        {
          kind: 'delete',
          section: 'sources',
          entityId: 'source-1',
          before: { id: 'source-1', name: 'Bureau of Labor Statistics' },
        },
      ]),
      'source-1',
    );

    expect(t.source.delete).toHaveBeenCalledTimes(1);
    expect(t.source.delete).toHaveBeenCalledWith({
      where: { id: 'source-1' },
    });
    expect(t.source.update).not.toHaveBeenCalled();
    expect(result.createdIds.size).toBe(0);
  });
});

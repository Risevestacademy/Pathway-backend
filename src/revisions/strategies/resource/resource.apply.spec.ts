import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyResourcePlan } from './resource.apply';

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
  section: 'resources',
  entityId: 'resource-1',
  field,
  before: 'old',
  after,
});

describe('applyResourcePlan', () => {
  it('groups every field update into one tx.resource.update', async () => {
    const t = makeTxMock();

    const result = await applyResourcePlan(
      asTx(t),
      plan([
        update('title', 'New title'),
        update('certificationCost', '120.50'),
        update('lastCheckedDate', '2026-02-01T00:00:00.000Z'),
        update('outcomes', ['A', 'B']),
      ]),
      'resource-1',
    );

    expect(t.resource.update).toHaveBeenCalledTimes(1);
    expect(t.resource.update).toHaveBeenCalledWith({
      where: { id: 'resource-1' },
      data: {
        title: 'New title',
        certificationCost: '120.50',
        lastCheckedDate: '2026-02-01T00:00:00.000Z',
        outcomes: ['A', 'B'],
      },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('applies a currency-only change', async () => {
    const t = makeTxMock();

    await applyResourcePlan(
      asTx(t),
      plan([update('certificationCurrency', 'GBP')]),
      'resource-1',
    );

    expect(t.resource.update).toHaveBeenCalledWith({
      where: { id: 'resource-1' },
      data: { certificationCurrency: 'GBP' },
    });
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyResourcePlan(asTx(t), plan([]), 'resource-1');

    expect(t.resource.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('writes a cleared optional field as null', async () => {
    const t = makeTxMock();

    await applyResourcePlan(
      asTx(t),
      plan([update('badgeImageUrl', null)]),
      'resource-1',
    );

    expect(t.resource.update).toHaveBeenCalledWith({
      where: { id: 'resource-1' },
      data: { badgeImageUrl: null },
    });
  });

  it('creates a resource and maps its temp ID to the created ID', async () => {
    const t = makeTxMock();
    t.resource.create.mockResolvedValue({ id: 'real-1' } as never);

    const createSnap = {
      schemaVersion: 1 as const,
      id: 'new-1',
      title: 'New Resource',
      description: null,
      url: 'https://example.com/new',
      type: 'COURSE' as const,
      provider: 'Acme',
      costStatus: 'FREE' as const,
      certificationCost: null,
      certificationCurrency: null,
      curationRationale: 'Solid intro.',
      lastCheckedDate: '2026-01-01T00:00:00.000Z',
      status: 'ACTIVE' as const,
      estimatedWeeks: 2,
      badgeImageUrl: null,
      outcomes: ['Learn basics'],
    };

    const result = await applyResourcePlan(
      asTx(t),
      plan([
        {
          kind: 'create',
          section: 'resources',
          entityId: 'new-1',
          after: createSnap,
        },
      ]),
      'new-1',
    );

    expect(t.resource.create).toHaveBeenCalledTimes(1);
    const { id: _id, schemaVersion: _sv, ...expectedData } = createSnap;
    expect(t.resource.create).toHaveBeenCalledWith({
      data: expectedData,
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-1']]));
  });

  it('deletes a resource and returns empty createdIds', async () => {
    const t = makeTxMock();
    t.resource.delete.mockResolvedValue({} as never);

    const result = await applyResourcePlan(
      asTx(t),
      plan([
        {
          kind: 'delete',
          section: 'resources',
          entityId: 'resource-1',
          before: { id: 'resource-1', title: 'Old' },
        },
      ]),
      'resource-1',
    );

    expect(t.resource.delete).toHaveBeenCalledTimes(1);
    expect(t.resource.delete).toHaveBeenCalledWith({
      where: { id: 'resource-1' },
    });
    expect(t.resource.update).not.toHaveBeenCalled();
    expect(result.createdIds.size).toBe(0);
  });
});

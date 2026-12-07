import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyPathwayPlan } from './pathway.apply';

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
  section: 'pathway',
  entityId: 'pathway-1',
  field,
  before: 'old',
  after,
});

describe('applyPathwayPlan', () => {
  it('groups every field update into one tx.pathway.update', async () => {
    const t = makeTxMock();

    const result = await applyPathwayPlan(
      asTx(t),
      plan([update('title', 'New title'), update('description', null)]),
      'pathway-1',
    );

    expect(t.pathway.update).toHaveBeenCalledTimes(1);
    expect(t.pathway.update).toHaveBeenCalledWith({
      where: { id: 'pathway-1' },
      data: { title: 'New title', description: null },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyPathwayPlan(asTx(t), plan([]), 'pathway-1');

    expect(t.pathway.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('never writes careerId, even if an operation names it', async () => {
    const t = makeTxMock();

    await applyPathwayPlan(
      asTx(t),
      plan([update('careerId', 'career-9'), update('title', 'New title')]),
      'pathway-1',
    );

    expect(t.pathway.update).toHaveBeenCalledWith({
      where: { id: 'pathway-1' },
      data: { title: 'New title' },
    });
  });

  it('makes no write when the only operation names careerId', async () => {
    const t = makeTxMock();

    await applyPathwayPlan(
      asTx(t),
      plan([update('careerId', 'career-9')]),
      'pathway-1',
    );

    expect(t.pathway.update).not.toHaveBeenCalled();
  });

  it('ignores operations from other sections', async () => {
    const t = makeTxMock();

    await applyPathwayPlan(
      asTx(t),
      plan([{ ...update('title', 'Other'), section: 'stages' }]),
      'pathway-1',
    );

    expect(t.pathway.update).not.toHaveBeenCalled();
  });

  it('creates a pathway using careerId from the snapshot and maps its temp ID', async () => {
    const t = makeTxMock();
    t.pathway.create.mockResolvedValue({ id: 'real-1' } as never);

    const result = await applyPathwayPlan(
      asTx(t),
      plan([
        {
          kind: 'create',
          section: 'pathway',
          entityId: 'new-1',
          after: {
            schemaVersion: 1,
            id: 'new-1',
            careerId: 'career-1',
            title: 'Solar Installer Path',
            description: null,
          },
        },
      ]),
      'new-1',
    );

    expect(t.pathway.create).toHaveBeenCalledTimes(1);
    expect(t.pathway.create).toHaveBeenCalledWith({
      data: {
        careerId: 'career-1',
        title: 'Solar Installer Path',
        description: null,
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-1']]));
  });

  it('creates a pathway using careerId fallback from ctx when absent in snapshot', async () => {
    const t = makeTxMock();
    t.pathway.create.mockResolvedValue({ id: 'real-2' } as never);

    const result = await applyPathwayPlan(
      asTx(t),
      plan([
        {
          kind: 'create',
          section: 'pathway',
          entityId: 'new-1',
          after: {
            schemaVersion: 1,
            id: 'new-1',
            title: 'Solar Installer Path',
            description: null,
          },
        },
      ]),
      'new-1',
      { contextType: 'CAREER', contextId: 'career-ctx' },
    );

    expect(t.pathway.create).toHaveBeenCalledWith({
      data: {
        careerId: 'career-ctx',
        title: 'Solar Installer Path',
        description: null,
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-2']]));
  });

  it('deletes a pathway and returns empty createdIds', async () => {
    const t = makeTxMock();
    t.pathway.delete.mockResolvedValue({} as never);

    const result = await applyPathwayPlan(
      asTx(t),
      plan([
        {
          kind: 'delete',
          section: 'pathway',
          entityId: 'pathway-1',
          before: { id: 'pathway-1', title: 'Become an Electrician' },
        },
      ]),
      'pathway-1',
    );

    expect(t.pathway.delete).toHaveBeenCalledTimes(1);
    expect(t.pathway.delete).toHaveBeenCalledWith({
      where: { id: 'pathway-1' },
    });
    expect(t.pathway.update).not.toHaveBeenCalled();
    expect(result.createdIds.size).toBe(0);
  });
});

import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyStagePlan } from './pathway-stage.apply';
import type { PathwayStageSnapshot } from './pathway-stage.types';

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
  section: 'stages',
  entityId: 'stage-1',
  field,
  before: 'old',
  after,
});

describe('applyStagePlan', () => {
  it('groups every field update into one tx.pathwayStage.update', async () => {
    const t = makeTxMock();

    const result = await applyStagePlan(
      asTx(t),
      plan([update('title', 'New title'), update('description', null)]),
      'stage-1',
    );

    expect(t.pathwayStage.update).toHaveBeenCalledTimes(1);
    expect(t.pathwayStage.update).toHaveBeenCalledWith({
      where: { id: 'stage-1' },
      data: { title: 'New title', description: null },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyStagePlan(asTx(t), plan([]), 'stage-1');

    expect(t.pathwayStage.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('never writes order or pathwayId, even if an operation names them', async () => {
    const t = makeTxMock();

    await applyStagePlan(
      asTx(t),
      plan([
        update('order', 1),
        update('pathwayId', 'pathway-9'),
        update('title', 'New title'),
      ]),
      'stage-1',
    );

    expect(t.pathwayStage.update).toHaveBeenCalledWith({
      where: { id: 'stage-1' },
      data: { title: 'New title' },
    });
  });

  it('makes no write when the only operation names order', async () => {
    const t = makeTxMock();

    await applyStagePlan(asTx(t), plan([update('order', 1)]), 'stage-1');

    expect(t.pathwayStage.update).not.toHaveBeenCalled();
  });

  it('creates a stage using pathwayId from the snapshot and records createdIds', async () => {
    const t = makeTxMock();
    t.pathwayStage.create.mockResolvedValue({ id: 'real-stage-1' } as never);
    const snap: PathwayStageSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      pathwayId: 'pathway-1',
      title: 'New Stage',
      description: 'Desc',
      order: 3,
    };

    const result = await applyStagePlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'stages', entityId: 'new-1', after: snap },
      ]),
      'new-1',
    );

    expect(t.pathwayStage.create).toHaveBeenCalledTimes(1);
    expect(t.pathwayStage.create).toHaveBeenCalledWith({
      data: {
        pathwayId: 'pathway-1',
        title: 'New Stage',
        description: 'Desc',
        order: 3,
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-stage-1']]));
  });

  it('falls back to ctx.contextId when snapshot.pathwayId is omitted on create', async () => {
    const t = makeTxMock();
    t.pathwayStage.create.mockResolvedValue({ id: 'real-stage-2' } as never);
    const snap: PathwayStageSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      title: 'New Stage',
      description: null,
      order: 1,
    };

    const result = await applyStagePlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'stages', entityId: 'new-1', after: snap },
      ]),
      'new-1',
      { contextType: 'PATHWAY', contextId: 'pathway-from-ctx' },
    );

    expect(t.pathwayStage.create).toHaveBeenCalledWith({
      data: {
        pathwayId: 'pathway-from-ctx',
        title: 'New Stage',
        description: null,
        order: 1,
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-stage-2']]));
  });

  it('throws when create has neither snapshot.pathwayId nor ctx.contextId', async () => {
    const t = makeTxMock();
    const snap: PathwayStageSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      title: 'New Stage',
      description: null,
      order: 1,
    };

    await expect(
      applyStagePlan(
        asTx(t),
        plan([
          { kind: 'create', section: 'stages', entityId: 'new-1', after: snap },
        ]),
        'new-1',
      ),
    ).rejects.toThrow('PATHWAY_STAGE apply: no pathwayId in snapshot or ctx');
  });

  it('deletes a stage by entityId', async () => {
    const t = makeTxMock();
    t.pathwayStage.delete.mockResolvedValue({} as never);

    const result = await applyStagePlan(
      asTx(t),
      plan([{ kind: 'delete', section: 'stages', entityId: 'stage-1' }]),
      'stage-1',
    );

    expect(t.pathwayStage.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStage.delete).toHaveBeenCalledWith({
      where: { id: 'stage-1' },
    });
    expect(result.createdIds.size).toBe(0);
  });
});

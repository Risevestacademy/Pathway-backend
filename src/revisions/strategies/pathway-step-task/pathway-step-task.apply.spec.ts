import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyTaskPlan } from './pathway-step-task.apply';
import type { PathwayStepTaskSnapshot } from './pathway-step-task.types';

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
  section: 'tasks',
  entityId: 'task-1',
  field,
  before: 'old',
  after,
});

describe('applyTaskPlan', () => {
  it('groups every field update into one tx.pathwayStepTask.update', async () => {
    const t = makeTxMock();

    const result = await applyTaskPlan(
      asTx(t),
      plan([
        update('title', 'New title'),
        update('estimatedWeeks', null),
        update('whatToMake', ['a', 'b']),
        update('hints', []),
      ]),
      'task-1',
    );

    expect(t.pathwayStepTask.update).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepTask.update).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: {
        title: 'New title',
        estimatedWeeks: null,
        whatToMake: ['a', 'b'],
        hints: [],
      },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyTaskPlan(asTx(t), plan([]), 'task-1');

    expect(t.pathwayStepTask.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('never writes order or stepId, even if an operation names them', async () => {
    const t = makeTxMock();

    await applyTaskPlan(
      asTx(t),
      plan([
        update('order', 5),
        update('stepId', 'step-9'),
        update('title', 'New title'),
      ]),
      'task-1',
    );

    expect(t.pathwayStepTask.update).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: { title: 'New title' },
    });
  });

  it('makes no write when the only operation names order', async () => {
    const t = makeTxMock();

    await applyTaskPlan(asTx(t), plan([update('order', 1)]), 'task-1');

    expect(t.pathwayStepTask.update).not.toHaveBeenCalled();
  });

  it('creates a task using stepId from the snapshot and records createdIds', async () => {
    const t = makeTxMock();
    t.pathwayStepTask.create.mockResolvedValue({ id: 'real-task-1' } as never);
    const snap: PathwayStepTaskSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      stepId: 'step-1',
      title: 'New Task',
      goal: 'Goal',
      estimatedWeeks: 1,
      whatToMake: ['item'],
      hints: ['hint'],
      order: 2,
    };

    const result = await applyTaskPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'tasks', entityId: 'new-1', after: snap },
      ]),
      'new-1',
    );

    expect(t.pathwayStepTask.create).toHaveBeenCalledWith({
      data: {
        stepId: 'step-1',
        title: 'New Task',
        goal: 'Goal',
        estimatedWeeks: 1,
        whatToMake: ['item'],
        hints: ['hint'],
        order: 2,
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-task-1']]));
  });

  it('falls back to ctx.contextId when snapshot.stepId is omitted on create', async () => {
    const t = makeTxMock();
    t.pathwayStepTask.create.mockResolvedValue({ id: 'real-task-2' } as never);
    const snap: PathwayStepTaskSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      title: 'New Task',
      goal: 'Goal',
      estimatedWeeks: null,
      whatToMake: [],
      hints: [],
      order: 1,
    };

    const result = await applyTaskPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'tasks', entityId: 'new-1', after: snap },
      ]),
      'new-1',
      { contextType: 'PATHWAY_STEP', contextId: 'step-from-ctx' },
    );

    expect(t.pathwayStepTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        stepId: 'step-from-ctx',
      }),
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-task-2']]));
  });

  it('throws when create has neither snapshot.stepId nor ctx.contextId', async () => {
    const t = makeTxMock();
    const snap: PathwayStepTaskSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      title: 'New Task',
      goal: 'Goal',
      estimatedWeeks: null,
      whatToMake: [],
      hints: [],
      order: 1,
    };

    await expect(
      applyTaskPlan(
        asTx(t),
        plan([
          { kind: 'create', section: 'tasks', entityId: 'new-1', after: snap },
        ]),
        'new-1',
      ),
    ).rejects.toThrow('PATHWAY_STEP_TASK apply: no stepId in snapshot or ctx');
  });

  it('deletes a task by entityId', async () => {
    const t = makeTxMock();
    t.pathwayStepTask.delete.mockResolvedValue({} as never);

    const result = await applyTaskPlan(
      asTx(t),
      plan([{ kind: 'delete', section: 'tasks', entityId: 'task-1' }]),
      'task-1',
    );

    expect(t.pathwayStepTask.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepTask.delete).toHaveBeenCalledWith({
      where: { id: 'task-1' },
    });
    expect(result.createdIds.size).toBe(0);
  });
});

import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyTaskPlan } from './pathway-step-task.apply';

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
});

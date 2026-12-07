import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import {
  loadLivePathwayStepTask,
  lockPathwayStepTask,
} from './pathway-step-task.live';

const asTx = (t: TxMock): Prisma.TransactionClient =>
  t as unknown as Prisma.TransactionClient;

describe('loadLivePathwayStepTask', () => {
  it('queries the PathwayStepTask row by id with completions count', async () => {
    const t = makeTxMock();
    t.pathwayStepTask.findUnique.mockResolvedValue({
      id: 'task-1',
      stepId: 'step-1',
      title: 'Build a login screen',
      goal: 'Practice navigation and forms',
      estimatedWeeks: 2,
      order: 1,
      whatToMake: ['a'],
      hints: [],
      _count: { completions: 3 },
    } as never);

    const result = await loadLivePathwayStepTask(asTx(t), 'task-1');

    expect(t.pathwayStepTask.findUnique).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepTask.findUnique).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      include: { _count: { select: { completions: true } } },
    });
    expect(result).toEqual({
      id: 'task-1',
      stepId: 'step-1',
      title: 'Build a login screen',
      goal: 'Practice navigation and forms',
      estimatedWeeks: 2,
      order: 1,
      whatToMake: ['a'],
      hints: [],
      progressCount: 3,
    });
  });

  it('returns null when the row is missing', async () => {
    const t = makeTxMock();
    t.pathwayStepTask.findUnique.mockResolvedValue(null as never);

    expect(await loadLivePathwayStepTask(asTx(t), 'task-1')).toBeNull();
  });
});

describe('lockPathwayStepTask', () => {
  it('locks the PathwayStepTask row for update', async () => {
    const t = makeTxMock();

    await lockPathwayStepTask(asTx(t), 'task-1');

    expect(t.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, id] = t.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(strings.join('?')).toBe(
      'SELECT 1 FROM "PathwayStepTask" WHERE "id" = ? FOR UPDATE',
    );
    expect(id).toBe('task-1');
  });
});

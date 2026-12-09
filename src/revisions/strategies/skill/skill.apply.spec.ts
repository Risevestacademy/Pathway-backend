import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applySkillPlan } from './skill.apply';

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
  section: 'skills',
  entityId: 'skill-1',
  field,
  before: 'old',
  after,
});

describe('applySkillPlan', () => {
  it('groups name and description into one tx.skill.update', async () => {
    const t = makeTxMock();

    const result = await applySkillPlan(
      asTx(t),
      plan([update('name', 'Circuits'), update('description', null)]),
      'skill-1',
    );

    expect(t.skill.update).toHaveBeenCalledTimes(1);
    expect(t.skill.update).toHaveBeenCalledWith({
      where: { id: 'skill-1' },
      data: { name: 'Circuits', description: null },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applySkillPlan(asTx(t), plan([]), 'skill-1');

    expect(t.skill.update).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('creates a skill and maps its temp ID to the created ID', async () => {
    const t = makeTxMock();
    t.skill.create.mockResolvedValue({ id: 'real-1' } as never);

    const result = await applySkillPlan(
      asTx(t),
      plan([
        {
          kind: 'create',
          section: 'skills',
          entityId: 'new-1',
          after: {
            schemaVersion: 1,
            id: 'new-1',
            name: 'Soldering',
            description: 'Through-hole soldering.',
          },
        },
      ]),
      'new-1',
    );

    expect(t.skill.create).toHaveBeenCalledTimes(1);
    expect(t.skill.create).toHaveBeenCalledWith({
      data: {
        name: 'Soldering',
        description: 'Through-hole soldering.',
      },
      select: { id: true },
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-1']]));
  });

  it('deletes a skill and returns empty createdIds', async () => {
    const t = makeTxMock();
    t.skill.delete.mockResolvedValue({} as never);

    const result = await applySkillPlan(
      asTx(t),
      plan([
        {
          kind: 'delete',
          section: 'skills',
          entityId: 'skill-1',
          before: { id: 'skill-1', name: 'Circuit Design' },
        },
      ]),
      'skill-1',
    );

    expect(t.skill.delete).toHaveBeenCalledTimes(1);
    expect(t.skill.delete).toHaveBeenCalledWith({
      where: { id: 'skill-1' },
    });
    expect(t.skill.update).not.toHaveBeenCalled();
    expect(result.createdIds.size).toBe(0);
  });
});

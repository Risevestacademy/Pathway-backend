import { describe, expect, it } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type {
  PlanOperation,
  RevisionPlan,
} from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from '../../__test__/helpers/mocks';
import { applyStepPlan } from './pathway-step.apply';
import type { PathwayStepSnapshot } from './pathway-step.types';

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
  section: 'steps',
  entityId: 'step-1',
  field,
  before: 'old',
  after,
});

const link = (
  section: 'stepSkills' | 'stepResources',
  id: string,
): PlanOperation => ({
  kind: 'link',
  section,
  entityId: id,
  parentId: 'step-1',
});

const unlink = (
  section: 'stepSkills' | 'stepResources',
  id: string,
): PlanOperation => ({
  kind: 'unlink',
  section,
  entityId: id,
  parentId: 'step-1',
});

describe('applyStepPlan', () => {
  it('groups every field update into one tx.pathwayStep.update', async () => {
    const t = makeTxMock();

    const result = await applyStepPlan(
      asTx(t),
      plan([
        update('title', 'New title'),
        update('learningObjective', 'New objective'),
        update('stageId', null),
      ]),
      'step-1',
    );

    expect(t.pathwayStep.update).toHaveBeenCalledTimes(1);
    expect(t.pathwayStep.update).toHaveBeenCalledWith({
      where: { id: 'step-1' },
      data: {
        title: 'New title',
        learningObjective: 'New objective',
        stageId: null,
      },
    });
    expect(result.createdIds.size).toBe(0);
  });

  it('creates a PathwayStepSkill row for a skill link', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([link('stepSkills', 'skill-c')]),
      'step-1',
    );

    expect(t.pathwayStepSkill.create).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepSkill.create).toHaveBeenCalledWith({
      data: { pathwayStepId: 'step-1', skillId: 'skill-c' },
    });
  });

  it('deletes a PathwayStepSkill row by its composite key for a skill unlink', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([unlink('stepSkills', 'skill-b')]),
      'step-1',
    );

    expect(t.pathwayStepSkill.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepSkill.delete).toHaveBeenCalledWith({
      where: {
        pathwayStepId_skillId: { pathwayStepId: 'step-1', skillId: 'skill-b' },
      },
    });
  });

  it('creates a PathwayStepResource row, with no usageNote, for a resource link', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([link('stepResources', 'res-c')]),
      'step-1',
    );

    expect(t.pathwayStepResource.create).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepResource.create).toHaveBeenCalledWith({
      data: { pathwayStepId: 'step-1', resourceId: 'res-c' },
    });
  });

  it('deletes a PathwayStepResource row by its composite key for a resource unlink', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([unlink('stepResources', 'res-b')]),
      'step-1',
    );

    expect(t.pathwayStepResource.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepResource.delete).toHaveBeenCalledWith({
      where: {
        pathwayStepId_resourceId: {
          pathwayStepId: 'step-1',
          resourceId: 'res-b',
        },
      },
    });
  });

  it('makes one call per link op when two ops hit the same table', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([
        link('stepSkills', 'skill-c'),
        link('stepSkills', 'skill-d'),
        unlink('stepSkills', 'skill-a'),
        unlink('stepResources', 'res-a'),
        link('stepResources', 'res-b'),
      ]),
      'step-1',
    );

    expect(t.pathwayStepSkill.create).toHaveBeenCalledTimes(2);
    expect(t.pathwayStepSkill.create).toHaveBeenNthCalledWith(1, {
      data: { pathwayStepId: 'step-1', skillId: 'skill-c' },
    });
    expect(t.pathwayStepSkill.create).toHaveBeenNthCalledWith(2, {
      data: { pathwayStepId: 'step-1', skillId: 'skill-d' },
    });
    expect(t.pathwayStepSkill.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepResource.create).toHaveBeenCalledTimes(1);
    expect(t.pathwayStepResource.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStep.update).not.toHaveBeenCalled();
  });

  it('writes nothing for an empty plan', async () => {
    const t = makeTxMock();

    const result = await applyStepPlan(asTx(t), plan([]), 'step-1');

    expect(t.pathwayStep.update).not.toHaveBeenCalled();
    expect(t.pathwayStepSkill.create).not.toHaveBeenCalled();
    expect(t.pathwayStepSkill.delete).not.toHaveBeenCalled();
    expect(t.pathwayStepResource.create).not.toHaveBeenCalled();
    expect(t.pathwayStepResource.delete).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map());
  });

  it('never writes order, pathwayId or the step itself', async () => {
    const t = makeTxMock();

    await applyStepPlan(
      asTx(t),
      plan([
        update('order', 5),
        update('pathwayId', 'pathway-9'),
        update('title', 'New title'),
      ]),
      'step-1',
    );

    expect(t.pathwayStep.update).toHaveBeenCalledWith({
      where: { id: 'step-1' },
      data: { title: 'New title' },
    });
  });

  it('creates a step with its skill and resource links and records createdIds', async () => {
    const t = makeTxMock();
    t.pathwayStep.create.mockResolvedValue({ id: 'real-step-1' } as never);
    const snap: PathwayStepSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      pathwayId: 'pathway-1',
      stageId: 'stage-1',
      title: 'New Step',
      description: null,
      learningObjective: 'Objective',
      prerequisites: null,
      expectedActivity: 'Activity',
      order: 3,
      skillIds: ['skill-a', 'skill-b'],
      resourceIds: ['res-a'],
    };

    const result = await applyStepPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'steps', entityId: 'new-1', after: snap },
      ]),
      'new-1',
    );

    expect(t.pathwayStep.create).toHaveBeenCalledWith({
      data: {
        pathwayId: 'pathway-1',
        stageId: 'stage-1',
        title: 'New Step',
        description: null,
        learningObjective: 'Objective',
        prerequisites: null,
        expectedActivity: 'Activity',
        order: 3,
      },
      select: { id: true },
    });
    expect(t.pathwayStepSkill.createMany).toHaveBeenCalledWith({
      data: [
        { pathwayStepId: 'real-step-1', skillId: 'skill-a' },
        { pathwayStepId: 'real-step-1', skillId: 'skill-b' },
      ],
    });
    expect(t.pathwayStepResource.createMany).toHaveBeenCalledWith({
      data: [{ pathwayStepId: 'real-step-1', resourceId: 'res-a' }],
    });
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-step-1']]));
  });

  it('falls back to ctx.contextId and skips createMany when link lists are empty', async () => {
    const t = makeTxMock();
    t.pathwayStep.create.mockResolvedValue({ id: 'real-step-2' } as never);
    const snap: PathwayStepSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      stageId: null,
      title: 'New Step',
      description: null,
      learningObjective: 'Objective',
      prerequisites: null,
      expectedActivity: 'Activity',
      order: 1,
      skillIds: [],
      resourceIds: [],
    };

    const result = await applyStepPlan(
      asTx(t),
      plan([
        { kind: 'create', section: 'steps', entityId: 'new-1', after: snap },
      ]),
      'new-1',
      { contextType: 'PATHWAY', contextId: 'pathway-from-ctx' },
    );

    expect(t.pathwayStep.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        pathwayId: 'pathway-from-ctx',
        stageId: null,
      }),
      select: { id: true },
    });
    expect(t.pathwayStepSkill.createMany).not.toHaveBeenCalled();
    expect(t.pathwayStepResource.createMany).not.toHaveBeenCalled();
    expect(result.createdIds).toEqual(new Map([['new-1', 'real-step-2']]));
  });

  it('throws when create has neither snapshot.pathwayId nor ctx.contextId', async () => {
    const t = makeTxMock();
    const snap: PathwayStepSnapshot = {
      schemaVersion: 1,
      id: 'new-1',
      stageId: null,
      title: 'New Step',
      description: null,
      learningObjective: 'Objective',
      prerequisites: null,
      expectedActivity: 'Activity',
      order: 1,
      skillIds: [],
      resourceIds: [],
    };

    await expect(
      applyStepPlan(
        asTx(t),
        plan([
          { kind: 'create', section: 'steps', entityId: 'new-1', after: snap },
        ]),
        'new-1',
      ),
    ).rejects.toThrow('PATHWAY_STEP apply: no pathwayId in snapshot or ctx');
  });

  it('deletes a step by entityId', async () => {
    const t = makeTxMock();
    t.pathwayStep.delete.mockResolvedValue({} as never);

    const result = await applyStepPlan(
      asTx(t),
      plan([{ kind: 'delete', section: 'steps', entityId: 'step-1' }]),
      'step-1',
    );

    expect(t.pathwayStep.delete).toHaveBeenCalledTimes(1);
    expect(t.pathwayStep.delete).toHaveBeenCalledWith({
      where: { id: 'step-1' },
    });
    expect(result.createdIds.size).toBe(0);
  });
});

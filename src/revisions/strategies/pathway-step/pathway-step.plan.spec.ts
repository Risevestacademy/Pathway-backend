import { describe, expect, it } from '@jest/globals';
import { buildStepPlan } from './pathway-step.plan';
import type {
  LivePathwayStepForPlan,
  PathwayStepSnapshot,
} from './pathway-step.types';

const snapshot = (
  overrides: Partial<PathwayStepSnapshot> = {},
): PathwayStepSnapshot => ({
  schemaVersion: 1,
  title: 'Learn circuits',
  description: 'Basics of circuits.',
  learningObjective: 'Read a circuit diagram',
  prerequisites: null,
  expectedActivity: 'Build a simple circuit',
  stageId: 'stage-1',
  order: 2,
  skillIds: ['skill-a', 'skill-b'],
  resourceIds: ['res-a'],
  ...overrides,
});

const live = (
  overrides: Partial<LivePathwayStepForPlan> = {},
): LivePathwayStepForPlan => ({
  id: 'step-1',
  pathwayId: 'pathway-1',
  stageId: 'stage-1',
  title: 'Learn circuits',
  description: 'Basics of circuits.',
  learningObjective: 'Read a circuit diagram',
  prerequisites: null,
  expectedActivity: 'Build a simple circuit',
  order: 2,
  skills: [{ skillId: 'skill-a' }, { skillId: 'skill-b' }],
  resources: [{ resourceId: 'res-a' }],
  progressCount: 0,
  taskCount: 0,
  ...overrides,
});

describe('buildStepPlan', () => {
  it('emits nothing when the live row matches', () => {
    expect(buildStepPlan({ live: live(), snapshot: snapshot() })).toEqual({
      operations: [],
      blockers: [],
    });
  });

  describe('fields', () => {
    it('emits one update per changed field', () => {
      const { operations, blockers } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ title: 'New', prerequisites: 'Algebra' }),
      });

      expect(operations).toEqual([
        {
          kind: 'update',
          section: 'steps',
          entityId: 'step-1',
          field: 'title',
          before: 'Learn circuits',
          after: 'New',
        },
        {
          kind: 'update',
          section: 'steps',
          entityId: 'step-1',
          field: 'prerequisites',
          before: null,
          after: 'Algebra',
        },
      ]);
      expect(blockers).toEqual([]);
    });

    it.each(['title', 'learningObjective', 'expectedActivity'] as const)(
      'emits a MISSING_STEP_FIELD blocker for an empty %s',
      (field) => {
        const { blockers } = buildStepPlan({
          live: live(),
          snapshot: snapshot({ [field]: '' }),
        });
        expect(blockers).toEqual([
          {
            code: 'MISSING_STEP_FIELD',
            message: `Step field "${field}" is required`,
            section: 'steps',
            entityId: 'step-1',
          },
        ]);
      },
    );

    it('emits an update when stageId changes to another stage', () => {
      const { operations } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ stageId: 'stage-2' }),
      });
      expect(operations).toEqual([
        {
          kind: 'update',
          section: 'steps',
          entityId: 'step-1',
          field: 'stageId',
          before: 'stage-1',
          after: 'stage-2',
        },
      ]);
    });

    it('emits an update when stageId is cleared, and none when null stays null', () => {
      expect(
        buildStepPlan({ live: live(), snapshot: snapshot({ stageId: null }) })
          .operations,
      ).toEqual([
        expect.objectContaining({
          field: 'stageId',
          before: 'stage-1',
          after: null,
        }),
      ]);
      expect(
        buildStepPlan({
          live: live({ stageId: null }),
          snapshot: snapshot({ stageId: null }),
        }).operations,
      ).toEqual([]);
    });
  });

  describe('order', () => {
    it('emits the blocker and no update or move when order changed', () => {
      const { operations, blockers } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ order: 1 }),
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'SIBLING_REORDER_NOT_SUPPORTED',
          message:
            'Step order is changed via a pathway revision, not a step revision. Reorder through the pathway editor.',
          section: 'steps',
          entityId: 'step-1',
        },
      ]);
    });

    it('treats an omitted order as unchanged', () => {
      const { order: _order, ...rest } = snapshot();
      expect(
        buildStepPlan({
          live: live(),
          snapshot: rest as PathwayStepSnapshot,
        }),
      ).toEqual({ operations: [], blockers: [] });
    });
  });

  describe('skills', () => {
    it('links a skill that is new in the snapshot', () => {
      const { operations } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ skillIds: ['skill-a', 'skill-b', 'skill-c'] }),
      });
      expect(operations).toEqual([
        {
          kind: 'link',
          section: 'stepSkills',
          entityId: 'skill-c',
          parentId: 'step-1',
        },
      ]);
    });

    it('unlinks a skill that is gone from the snapshot', () => {
      const { operations } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ skillIds: ['skill-a'] }),
      });
      expect(operations).toEqual([
        {
          kind: 'unlink',
          section: 'stepSkills',
          entityId: 'skill-b',
          parentId: 'step-1',
        },
      ]);
    });

    it('ignores the order of the ids', () => {
      expect(
        buildStepPlan({
          live: live(),
          snapshot: snapshot({ skillIds: ['skill-b', 'skill-a'] }),
        }).operations,
      ).toEqual([]);
    });
  });

  describe('resources', () => {
    it('links a new resource and unlinks a removed one in the same plan', () => {
      const { operations } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ resourceIds: ['res-b'] }),
      });
      expect(operations).toEqual([
        {
          kind: 'link',
          section: 'stepResources',
          entityId: 'res-b',
          parentId: 'step-1',
        },
        {
          kind: 'unlink',
          section: 'stepResources',
          entityId: 'res-a',
          parentId: 'step-1',
        },
      ]);
    });
  });

  it('plans fields and both link-sets together, in that order', () => {
    const { operations } = buildStepPlan({
      live: live(),
      snapshot: snapshot({
        title: 'New',
        skillIds: ['skill-a'],
        resourceIds: ['res-a', 'res-b'],
      }),
    });
    expect(operations.map((op) => `${op.section}:${op.kind}`)).toEqual([
      'steps:update',
      'stepSkills:unlink',
      'stepResources:link',
    ]);
  });

  describe('parent, create, and delete', () => {
    it('blocks with PARENT_IMMUTABLE if the snapshot changes pathwayId', () => {
      const { operations, blockers } = buildStepPlan({
        live: live(),
        snapshot: snapshot({ pathwayId: 'pathway-9' }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'PARENT_IMMUTABLE',
          message: 'A step cannot be moved to a different pathway',
          section: 'steps',
          entityId: 'step-1',
        },
      ]);
    });

    it('emits a create op when snapshot has a temp ID, explicit pathwayId, and order', () => {
      const snap = snapshot({ id: 'new-1', pathwayId: 'pathway-1' });
      const { operations, blockers } = buildStepPlan({
        live: null,
        snapshot: snap,
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'steps',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('emits a create op using pathwayIdFromCtx when omitted in snapshot', () => {
      const snap = snapshot({ id: 'new-1' });
      const { operations, blockers } = buildStepPlan({
        live: null,
        snapshot: snap,
        pathwayIdFromCtx: 'pathway-1',
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'steps',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('blocks create with MISSING_PARENT when neither snapshot nor context supplies pathwayId', () => {
      const { operations, blockers } = buildStepPlan({
        live: null,
        snapshot: snapshot({ id: 'new-1' }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_PARENT',
          message: 'A new step requires a pathwayId',
          section: 'steps',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks create with PARENT_MISMATCH when snapshot pathwayId differs from session pathway', () => {
      const { operations, blockers } = buildStepPlan({
        live: null,
        snapshot: snapshot({ id: 'new-1', pathwayId: 'pathway-other' }),
        pathwayIdFromCtx: 'pathway-1',
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'PARENT_MISMATCH',
          message: "The step's pathwayId does not match the session's pathway",
          section: 'steps',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks create with MISSING_STEP_FIELD when order is omitted', () => {
      const { order: _order, ...rest } = snapshot({
        id: 'new-1',
        pathwayId: 'pathway-1',
      });
      const { operations, blockers } = buildStepPlan({
        live: null,
        snapshot: rest as PathwayStepSnapshot,
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_STEP_FIELD',
          message: 'Step field "order" is required for a new step',
          section: 'steps',
          entityId: 'new-1',
        },
      ]);
    });

    // Confirms STEP_HAS_PROGRESS and STEP_HAS_TASKS delete blockers fire to prevent erasing learner progress or tasks.
    it('blocks delete with STEP_HAS_PROGRESS when progressCount > 0', () => {
      const { operations, blockers } = buildStepPlan({
        live: live({ progressCount: 4 }),
        snapshot: snapshot({ id: 'step-1', deleted: true }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'STEP_HAS_PROGRESS',
          message: 'Cannot delete a step with 4 learners in progress',
          section: 'steps',
          entityId: 'step-1',
          entityTitle: 'Learn circuits',
          learnersAffected: 4,
        },
      ]);
    });

    it('blocks delete with STEP_HAS_TASKS when taskCount > 0', () => {
      const { operations, blockers } = buildStepPlan({
        live: live({ taskCount: 3 }),
        snapshot: snapshot({ id: 'step-1', deleted: true }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'STEP_HAS_TASKS',
          message: 'Cannot delete a step with 3 tasks; delete the tasks first',
          section: 'steps',
          entityId: 'step-1',
          entityTitle: 'Learn circuits',
        },
      ]);
    });

    it('emits both STEP_HAS_PROGRESS and STEP_HAS_TASKS when both exist', () => {
      const { operations, blockers } = buildStepPlan({
        live: live({ progressCount: 1, taskCount: 1 }),
        snapshot: snapshot({ id: 'step-1', deleted: true }),
      });
      expect(operations).toEqual([]);
      expect(blockers.map((b) => b.code)).toEqual([
        'STEP_HAS_PROGRESS',
        'STEP_HAS_TASKS',
      ]);
    });

    it('emits a delete op when progressCount and taskCount are 0', () => {
      const row = live({ progressCount: 0, taskCount: 0 });
      const { operations, blockers } = buildStepPlan({
        live: row,
        snapshot: snapshot({ id: 'step-1', deleted: true }),
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'delete',
          section: 'steps',
          entityId: 'step-1',
          before: row,
        },
      ]);
    });
  });
});

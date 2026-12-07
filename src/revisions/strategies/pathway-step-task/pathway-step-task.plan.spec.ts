import { describe, expect, it } from '@jest/globals';
import { buildTaskPlan } from './pathway-step-task.plan';
import type {
  LivePathwayStepTaskForPlan,
  PathwayStepTaskSnapshot,
} from './pathway-step-task.types';

const snapshot = (
  overrides: Partial<PathwayStepTaskSnapshot> = {},
): PathwayStepTaskSnapshot => ({
  schemaVersion: 1,
  title: 'Build a login screen',
  goal: 'Practice navigation and forms',
  estimatedWeeks: 2,
  whatToMake: ['a', 'b'],
  hints: ['Start small'],
  order: 3,
  ...overrides,
});

const live = (
  overrides: Partial<LivePathwayStepTaskForPlan> = {},
): LivePathwayStepTaskForPlan => ({
  id: 'task-1',
  stepId: 'step-1',
  title: 'Build a login screen',
  goal: 'Practice navigation and forms',
  estimatedWeeks: 2,
  order: 3,
  whatToMake: ['a', 'b'],
  hints: ['Start small'],
  progressCount: 0,
  ...overrides,
});

describe('buildTaskPlan', () => {
  it('emits nothing when the live row matches', () => {
    expect(buildTaskPlan({ live: live(), snapshot: snapshot() })).toEqual({
      operations: [],
      blockers: [],
    });
  });

  describe('scalar fields', () => {
    it('emits one update per changed field', () => {
      const { operations, blockers } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ title: 'New', estimatedWeeks: null }),
      });

      expect(operations).toEqual([
        {
          kind: 'update',
          section: 'tasks',
          entityId: 'task-1',
          field: 'title',
          before: 'Build a login screen',
          after: 'New',
        },
        {
          kind: 'update',
          section: 'tasks',
          entityId: 'task-1',
          field: 'estimatedWeeks',
          before: 2,
          after: null,
        },
      ]);
      expect(blockers).toEqual([]);
    });

    it.each(['title', 'goal'] as const)(
      'emits a MISSING_TASK_FIELD blocker for an empty %s',
      (field) => {
        const { blockers } = buildTaskPlan({
          live: live(),
          snapshot: snapshot({ [field]: '' }),
        });
        expect(blockers).toEqual([
          {
            code: 'MISSING_TASK_FIELD',
            message: `Task field "${field}" is required`,
            section: 'tasks',
            entityId: 'task-1',
          },
        ]);
      },
    );
  });

  describe('array fields', () => {
    it('emits an update when an item is added to whatToMake', () => {
      const { operations } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ whatToMake: ['a', 'b', 'c'] }),
      });
      expect(operations).toEqual([
        {
          kind: 'update',
          section: 'tasks',
          entityId: 'task-1',
          field: 'whatToMake',
          before: ['a', 'b'],
          after: ['a', 'b', 'c'],
        },
      ]);
    });

    it('emits an update when hints are cleared', () => {
      const { operations } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ hints: [] }),
      });
      expect(operations).toEqual([
        expect.objectContaining({
          kind: 'update',
          field: 'hints',
          before: ['Start small'],
          after: [],
        }),
      ]);
    });

    it('treats the same items in a different order as a change', () => {
      const { operations } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ whatToMake: ['b', 'a'] }),
      });
      expect(operations).toEqual([
        expect.objectContaining({ kind: 'update', field: 'whatToMake' }),
      ]);
    });

    it('plans both arrays when both change', () => {
      const { operations } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ whatToMake: ['x'], hints: ['y'] }),
      });
      expect(operations.map((op) => op.field)).toEqual(['whatToMake', 'hints']);
    });
  });

  describe('order', () => {
    it('emits the blocker and no update or move when order changed', () => {
      const { operations, blockers } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ order: 1 }),
      });

      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'SIBLING_REORDER_NOT_SUPPORTED',
          message:
            'Task order cannot be changed in a task revision (live 3, draft 1)',
          section: 'tasks',
          entityId: 'task-1',
        },
      ]);
    });

    it('still plans a field change alongside the order blocker, and never a move', () => {
      const { operations, blockers } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ title: 'New', order: 4 }),
      });
      expect(operations.map((op) => [op.kind, op.field])).toEqual([
        ['update', 'title'],
      ]);
      expect(blockers.map((b) => b.code)).toEqual([
        'SIBLING_REORDER_NOT_SUPPORTED',
      ]);
    });

    it('treats an omitted order as unchanged', () => {
      const { order: _order, ...rest } = snapshot();
      expect(
        buildTaskPlan({
          live: live(),
          snapshot: rest as PathwayStepTaskSnapshot,
        }),
      ).toEqual({ operations: [], blockers: [] });
    });
  });

  describe('parent, create, and delete', () => {
    it('blocks with PARENT_IMMUTABLE if the snapshot changes stepId', () => {
      const { operations, blockers } = buildTaskPlan({
        live: live(),
        snapshot: snapshot({ stepId: 'step-9' }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'PARENT_IMMUTABLE',
          message: 'A task cannot be moved to a different step',
          section: 'tasks',
          entityId: 'task-1',
        },
      ]);
    });

    it('emits a create op when snapshot has a temp ID, explicit stepId, and order', () => {
      const snap = snapshot({ id: 'new-1', stepId: 'step-1' });
      const { operations, blockers } = buildTaskPlan({
        live: null,
        snapshot: snap,
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'tasks',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('emits a create op using stepIdFromCtx when omitted in snapshot', () => {
      const snap = snapshot({ id: 'new-1' });
      const { operations, blockers } = buildTaskPlan({
        live: null,
        snapshot: snap,
        stepIdFromCtx: 'step-1',
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'create',
          section: 'tasks',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('blocks create with MISSING_PARENT when neither snapshot nor context supplies stepId', () => {
      const { operations, blockers } = buildTaskPlan({
        live: null,
        snapshot: snapshot({ id: 'new-1' }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_PARENT',
          message: 'A new task requires a stepId',
          section: 'tasks',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks create with PARENT_MISMATCH when snapshot stepId differs from session step', () => {
      const { operations, blockers } = buildTaskPlan({
        live: null,
        snapshot: snapshot({ id: 'new-1', stepId: 'step-other' }),
        stepIdFromCtx: 'step-1',
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'PARENT_MISMATCH',
          message: "The task's stepId does not match the session's step",
          section: 'tasks',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks create with MISSING_TASK_FIELD when order is omitted', () => {
      const { order: _order, ...rest } = snapshot({
        id: 'new-1',
        stepId: 'step-1',
      });
      const { operations, blockers } = buildTaskPlan({
        live: null,
        snapshot: rest as PathwayStepTaskSnapshot,
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'MISSING_TASK_FIELD',
          message: 'Task field "order" is required for a new task',
          section: 'tasks',
          entityId: 'new-1',
        },
      ]);
    });

    // Confirms TASK_HAS_PROGRESS delete blocker fires to prevent erasing learner completions.
    it('blocks delete with TASK_HAS_PROGRESS when progressCount > 0', () => {
      const { operations, blockers } = buildTaskPlan({
        live: live({ progressCount: 5 }),
        snapshot: snapshot({ id: 'task-1', deleted: true }),
      });
      expect(operations).toEqual([]);
      expect(blockers).toEqual([
        {
          code: 'TASK_HAS_PROGRESS',
          message: 'Cannot delete a task with 5 learner completions',
          section: 'tasks',
          entityId: 'task-1',
          entityTitle: 'Build a login screen',
          learnersAffected: 5,
        },
      ]);
    });

    it('emits a delete op when progressCount is 0', () => {
      const row = live({ progressCount: 0 });
      const { operations, blockers } = buildTaskPlan({
        live: row,
        snapshot: snapshot({ id: 'task-1', deleted: true }),
      });
      expect(blockers).toEqual([]);
      expect(operations).toEqual([
        {
          kind: 'delete',
          section: 'tasks',
          entityId: 'task-1',
          before: row,
        },
      ]);
    });
  });
});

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
});

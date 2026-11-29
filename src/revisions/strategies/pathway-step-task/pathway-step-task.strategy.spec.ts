import { describe, expect, it } from '@jest/globals';
import { makeTxMock } from '../../__test__/helpers/mocks';
import {
  runStrategyConformanceTests,
  type ConformanceSeed,
} from '../../__test__/helpers/strategy-conformance';
import { PATHWAY_STEP_TASK_FIELD_CONFIG } from './pathway-step-task.config';
import { PathwayStepTaskRevisionStrategy } from './pathway-step-task.strategy';
import type {
  LivePathwayStepTaskForPlan,
  PathwayStepTaskSnapshot,
} from './pathway-step-task.types';

const baseSnapshot = (): PathwayStepTaskSnapshot => ({
  schemaVersion: 1,
  title: 'Build a login screen',
  goal: 'Practice navigation and forms',
  estimatedWeeks: 2,
  whatToMake: ['a'],
  hints: [],
  order: 1,
});

const liveFromSnapshot = (
  s: PathwayStepTaskSnapshot,
): LivePathwayStepTaskForPlan => ({
  id: 'task-1',
  stepId: 'step-1',
  title: s.title,
  goal: s.goal,
  estimatedWeeks: s.estimatedWeeks,
  order: s.order,
  whatToMake: [...s.whatToMake],
  hints: [...s.hints],
});

const taskSeed: ConformanceSeed<
  PathwayStepTaskSnapshot,
  LivePathwayStepTaskForPlan
> = {
  contentId: 'task-1',
  validSnapshot: () => baseSnapshot(),
  invalidSnapshot: () => ({ ...baseSnapshot(), goal: '' }),
  liveMatching: (snapshot) => liveFromSnapshot(snapshot),
  liveWithOneFieldChanged: (snapshot) => ({
    live: { ...liveFromSnapshot(snapshot), title: 'Changed' },
    changedField: 'title',
  }),
  makeTx: () => makeTxMock(),
  seedLive: (t, live) => {
    t.pathwayStepTask.findUnique.mockResolvedValue(live as never);
  },
};

runStrategyConformanceTests({
  strategy: new PathwayStepTaskRevisionStrategy(),
  seed: taskSeed,
});

const strategy = new PathwayStepTaskRevisionStrategy();
const emptyPlan = {
  operations: [],
  blockers: [],
  advisories: [],
  stale: false,
};
const ctx = {
  revisionId: 'revision-1',
  baseVersion: 0,
  liveVersion: 0,
  sessionId: 'session-1',
};

describe('PathwayStepTaskRevisionStrategy', () => {
  describe('config', () => {
    it('lists the task columns, with title and goal required', () => {
      expect(PATHWAY_STEP_TASK_FIELD_CONFIG.map((e) => e.field)).toEqual([
        'title',
        'goal',
        'estimatedWeeks',
        'whatToMake',
        'hints',
      ]);
      expect(
        PATHWAY_STEP_TASK_FIELD_CONFIG.filter((e) => e.required).map(
          (e) => e.field,
        ),
      ).toEqual(['title', 'goal']);
    });

    it('compares whatToMake and hints as arrays', () => {
      expect(
        PATHWAY_STEP_TASK_FIELD_CONFIG.filter((e) => e.kind === 'array').map(
          (e) => e.field,
        ),
      ).toEqual(['whatToMake', 'hints']);
    });

    it('leaves out order and stepId', () => {
      const fields = PATHWAY_STEP_TASK_FIELD_CONFIG.map((e) => e.field);
      expect(fields).not.toContain('order');
      expect(fields).not.toContain('stepId');
    });
  });

  describe('validate', () => {
    it.each(['title', 'goal'])('reports an empty %s', (field) => {
      expect(strategy.validate({ ...baseSnapshot(), [field]: '' })).toEqual([
        `${field}: required`,
      ]);
    });

    it('accepts a null estimatedWeeks and empty lists', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          estimatedWeeks: null,
          whatToMake: [],
          hints: [],
        }),
      ).toEqual([]);
    });

    it('reports values of the wrong type', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          estimatedWeeks: '3',
          whatToMake: 'a',
          hints: ['ok', 3],
        } as unknown as PathwayStepTaskSnapshot),
      ).toEqual([
        'estimatedWeeks: must be an integer',
        'whatToMake: must be a list of strings',
        'hints: must be a list of strings',
      ]);
    });
  });

  describe('plan', () => {
    it('blocks with PATHWAY_STEP_TASK_NOT_FOUND when the live row is missing', () => {
      expect(strategy.plan(null, baseSnapshot(), 0)).toEqual({
        operations: [],
        blockers: [
          {
            code: 'PATHWAY_STEP_TASK_NOT_FOUND',
            message: 'Pathway step task not found',
            section: 'tasks',
          },
        ],
        advisories: [],
        stale: false,
      });
    });
  });

  describe('diff', () => {
    it('renders an edited array as before and after under the task title', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot = {
        ...baseSnapshot(),
        whatToMake: ['a', 'b'],
        hints: ['Start small'],
      };
      const plan = strategy.plan(live, snapshot, 0);

      const sections = await strategy.diff(plan, snapshot, ctx);

      expect(sections).toEqual([
        {
          section: 'tasks',
          contentType: 'PATHWAY_STEP_TASK',
          changed: [
            {
              entityId: 'task-1',
              entityTitle: 'Build a login screen',
              changes: [
                {
                  field: 'whatToMake',
                  label: 'What To Make',
                  before: ['a'],
                  after: ['a', 'b'],
                },
                {
                  field: 'hints',
                  label: 'Hints',
                  before: [],
                  after: ['Start small'],
                },
              ],
            },
          ],
          added: [],
          removed: [],
          moved: [],
        },
      ]);
    });

    it('returns no sections for an empty plan', async () => {
      expect(await strategy.diff(emptyPlan, baseSnapshot(), ctx)).toEqual([]);
    });
  });

  describe('titleFor', () => {
    it('reads the title', () => {
      expect(strategy.titleFor(baseSnapshot())).toBe('Build a login screen');
    });

    it('falls back to Unknown', () => {
      expect(strategy.titleFor(null)).toBe('Unknown');
      expect(strategy.titleFor({ title: '' })).toBe('Unknown');
    });
  });

  it('declares no temp-id fields and touches no nested roots', () => {
    expect(strategy.tempIdFields).toEqual([]);
    expect(strategy.nestedRootsTouched(emptyPlan)).toEqual([]);
  });
});

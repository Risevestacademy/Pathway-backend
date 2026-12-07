import { describe, expect, it } from '@jest/globals';
import { makeTxMock } from '../../__test__/helpers/mocks';
import {
  runStrategyConformanceTests,
  type ConformanceSeed,
} from '../../__test__/helpers/strategy-conformance';
import { PATHWAY_STAGE_FIELD_CONFIG } from './pathway-stage.config';
import { PathwayStageRevisionStrategy } from './pathway-stage.strategy';
import type {
  LivePathwayStageForPlan,
  PathwayStageSnapshot,
} from './pathway-stage.types';

const baseSnapshot = (): PathwayStageSnapshot => ({
  schemaVersion: 1,
  title: 'Foundations',
  description: 'Learn the basics.',
  order: 2,
});

const liveFromSnapshot = (
  s: PathwayStageSnapshot,
): LivePathwayStageForPlan => ({
  id: 'stage-1',
  pathwayId: s.pathwayId ?? 'pathway-1',
  title: s.title,
  description: s.description,
  order: s.order,
  stepCount: 0,
  hasQuiz: false,
});

const stageSeed: ConformanceSeed<
  PathwayStageSnapshot,
  LivePathwayStageForPlan
> = {
  contentId: 'stage-1',
  validSnapshot: () => ({
    ...baseSnapshot(),
    id: 'stage-1',
    pathwayId: 'pathway-1',
  }),
  invalidSnapshot: () => ({ ...baseSnapshot(), title: '' }),
  liveMatching: (snapshot) => liveFromSnapshot(snapshot),
  liveWithOneFieldChanged: (snapshot) => ({
    live: { ...liveFromSnapshot(snapshot), title: 'Changed' },
    changedField: 'title',
  }),
  makeTx: () => makeTxMock(),
  seedLive: (t, live) => {
    if (!live) {
      t.pathwayStage.findUnique.mockResolvedValue(null as never);
      return;
    }
    t.pathwayStage.findUnique.mockResolvedValue({
      id: live.id,
      pathwayId: live.pathwayId,
      title: live.title,
      description: live.description,
      order: live.order,
      _count: { steps: live.stepCount },
      quiz: live.hasQuiz ? { id: 'quiz-1' } : null,
    } as never);
  },
  createSnapshot: () => ({
    ...baseSnapshot(),
    id: 'new-1',
    pathwayId: 'pathway-1',
  }),
  deleteSnapshot: (live) => ({
    ...baseSnapshot(),
    id: live.id,
    deleted: true,
  }),
  makeCreateTx: () => {
    const t = makeTxMock();
    t.pathwayStage.create.mockResolvedValue({ id: 'real-1' } as never);
    return t;
  },
  makeDeleteTx: () => {
    const t = makeTxMock();
    t.pathwayStage.delete.mockResolvedValue({} as never);
    return t;
  },
};

runStrategyConformanceTests({
  strategy: new PathwayStageRevisionStrategy(),
  seed: stageSeed,
});

const strategy = new PathwayStageRevisionStrategy();
const emptyPlan = {
  operations: [],
  blockers: [],
  advisories: [],
  stale: false,
};

describe('PathwayStageRevisionStrategy', () => {
  describe('config', () => {
    it('has only title and description, with title required', () => {
      expect(PATHWAY_STAGE_FIELD_CONFIG.map((e) => e.field)).toEqual([
        'title',
        'description',
      ]);
      expect(
        PATHWAY_STAGE_FIELD_CONFIG.filter((e) => e.required).map(
          (e) => e.field,
        ),
      ).toEqual(['title']);
    });

    it('leaves out order and pathwayId', () => {
      const fields = PATHWAY_STAGE_FIELD_CONFIG.map((e) => e.field);
      expect(fields).not.toContain('order');
      expect(fields).not.toContain('pathwayId');
    });
  });

  describe('validate', () => {
    it('reports an empty title', () => {
      expect(strategy.validate({ ...baseSnapshot(), title: '' })).toEqual([
        'title: required',
      ]);
    });

    it('accepts a null description', () => {
      expect(
        strategy.validate({ ...baseSnapshot(), description: null }),
      ).toEqual([]);
    });

    it('accepts a delete snapshot without checking fields', () => {
      expect(
        strategy.validate({
          ...baseSnapshot(),
          title: '',
          id: 'stage-1',
          deleted: true,
        }),
      ).toEqual([]);
    });
  });
});

describe('plan', () => {
  const live = liveFromSnapshot(baseSnapshot());

  it('blocks with PATHWAY_STAGE_NOT_FOUND when the live row is missing', () => {
    expect(strategy.plan(null, baseSnapshot(), 0)).toEqual({
      operations: [],
      blockers: [
        {
          code: 'PATHWAY_STAGE_NOT_FOUND',
          message: 'Pathway stage not found',
          section: 'stages',
        },
      ],
      advisories: [],
      stale: false,
    });
  });

  it('emits a MISSING_STAGE_FIELD blocker for an empty title', () => {
    const plan = strategy.plan(live, { ...baseSnapshot(), title: '' }, 0);
    expect(plan.blockers).toEqual([
      {
        code: 'MISSING_STAGE_FIELD',
        message: 'Stage field "title" is required',
        section: 'stages',
        entityId: 'stage-1',
      },
    ]);
  });

  it('emits one update per changed field', () => {
    const plan = strategy.plan(
      live,
      { ...baseSnapshot(), title: 'New', description: null },
      0,
    );
    expect(plan.operations.map((op) => op.field)).toEqual([
      'title',
      'description',
    ]);
    expect(plan.blockers).toEqual([]);
  });

  it('emits nothing when the live row matches', () => {
    expect(strategy.plan(live, baseSnapshot(), 0)).toEqual(emptyPlan);
  });

  it('emits the blocker and no update when order changed', () => {
    const plan = strategy.plan(live, { ...baseSnapshot(), order: 1 }, 0);

    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'SIBLING_REORDER_NOT_SUPPORTED',
        message:
          'Stage order is changed via a pathway revision, not a stage revision. Reorder through the pathway editor.',
        section: 'stages',
        entityId: 'stage-1',
      },
    ]);
  });

  it('still plans a title change alongside the order blocker, and never a move', () => {
    const plan = strategy.plan(
      live,
      { ...baseSnapshot(), title: 'New', order: 3 },
      0,
    );

    expect(plan.operations.map((op) => [op.kind, op.field])).toEqual([
      ['update', 'title'],
    ]);
    expect(plan.blockers.map((b) => b.code)).toEqual([
      'SIBLING_REORDER_NOT_SUPPORTED',
    ]);
  });

  it('treats an omitted order as unchanged', () => {
    const { order: _order, ...rest } = baseSnapshot();
    const plan = strategy.plan(live, rest as PathwayStageSnapshot, 0);
    expect(plan).toEqual(emptyPlan);
  });

  it('blocks with PARENT_IMMUTABLE if the snapshot changes pathwayId', () => {
    const plan = strategy.plan(
      live,
      { ...baseSnapshot(), pathwayId: 'pathway-9' },
      0,
    );
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'PARENT_IMMUTABLE',
        message: 'A stage cannot be moved to a different pathway',
        section: 'stages',
        entityId: 'stage-1',
      },
    ]);
  });

  it('emits a create op when snapshot has a temp ID, explicit pathwayId, and order', () => {
    const snap = {
      ...baseSnapshot(),
      id: 'new-1',
      pathwayId: 'pathway-1',
    };
    const plan = strategy.plan(null, snap, 0);
    expect(plan.blockers).toEqual([]);
    expect(plan.operations).toEqual([
      {
        kind: 'create',
        section: 'stages',
        entityId: 'new-1',
        after: snap,
      },
    ]);
  });

  it('emits a create op using pathwayId from session context when omitted in snapshot', () => {
    const snap = { ...baseSnapshot(), id: 'new-1' };
    const plan = strategy.plan(null, snap, 0, {
      contextType: 'PATHWAY',
      contextId: 'pathway-1',
    });
    expect(plan.blockers).toEqual([]);
    expect(plan.operations).toEqual([
      {
        kind: 'create',
        section: 'stages',
        entityId: 'new-1',
        after: snap,
      },
    ]);
  });

  it('blocks create with MISSING_PARENT when neither snapshot nor context supplies pathwayId', () => {
    const snap = { ...baseSnapshot(), id: 'new-1' };
    const plan = strategy.plan(null, snap, 0);
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'MISSING_PARENT',
        message: 'A new stage requires a pathwayId',
        section: 'stages',
        entityId: 'new-1',
      },
    ]);
  });

  it('blocks create with PARENT_MISMATCH when snapshot pathwayId differs from session pathway', () => {
    const snap = {
      ...baseSnapshot(),
      id: 'new-1',
      pathwayId: 'pathway-other',
    };
    const plan = strategy.plan(null, snap, 0, {
      contextType: 'PATHWAY',
      contextId: 'pathway-1',
    });
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'PARENT_MISMATCH',
        message: "The stage's pathwayId does not match the session's pathway",
        section: 'stages',
        entityId: 'new-1',
      },
    ]);
  });

  it('blocks create with MISSING_STAGE_FIELD when order is omitted', () => {
    const { order: _order, ...rest } = baseSnapshot();
    const snap = {
      ...rest,
      id: 'new-1',
      pathwayId: 'pathway-1',
    } as PathwayStageSnapshot;
    const plan = strategy.plan(null, snap, 0);
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'MISSING_STAGE_FIELD',
        message: 'Stage field "order" is required for a new stage',
        section: 'stages',
        entityId: 'new-1',
      },
    ]);
  });

  // Confirms STAGE_HAS_STEPS and STAGE_HAS_QUIZ delete blockers fire to prevent orphaned steps or lost quiz data.
  it('blocks delete with STAGE_HAS_STEPS when stepCount > 0', () => {
    const plan = strategy.plan(
      { ...live, stepCount: 2 },
      { ...baseSnapshot(), id: live.id, deleted: true },
      0,
    );
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'STAGE_HAS_STEPS',
        message:
          'Cannot delete a stage with 2 steps; move or delete them first',
        section: 'stages',
        entityId: 'stage-1',
        entityTitle: 'Foundations',
        learnersAffected: 2,
      },
    ]);
  });

  it('blocks delete with STAGE_HAS_QUIZ when hasQuiz is true', () => {
    const plan = strategy.plan(
      { ...live, hasQuiz: true },
      { ...baseSnapshot(), id: live.id, deleted: true },
      0,
    );
    expect(plan.operations).toEqual([]);
    expect(plan.blockers).toEqual([
      {
        code: 'STAGE_HAS_QUIZ',
        message: 'Cannot delete a stage with a quiz; delete the quiz first',
        section: 'stages',
        entityId: 'stage-1',
        entityTitle: 'Foundations',
      },
    ]);
  });

  it('emits both STAGE_HAS_STEPS and STAGE_HAS_QUIZ when both exist', () => {
    const plan = strategy.plan(
      { ...live, stepCount: 1, hasQuiz: true },
      { ...baseSnapshot(), id: live.id, deleted: true },
      0,
    );
    expect(plan.operations).toEqual([]);
    expect(plan.blockers.map((b) => b.code)).toEqual([
      'STAGE_HAS_STEPS',
      'STAGE_HAS_QUIZ',
    ]);
  });

  it('emits a delete op when stepCount is 0 and hasQuiz is false', () => {
    const plan = strategy.plan(
      { ...live, stepCount: 0, hasQuiz: false },
      { ...baseSnapshot(), id: live.id, deleted: true },
      0,
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.operations).toEqual([
      {
        kind: 'delete',
        section: 'stages',
        entityId: 'stage-1',
        before: { ...live, stepCount: 0, hasQuiz: false },
      },
    ]);
  });

  describe('diff', () => {
    it('labels each changed field under the stage title', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot = { ...baseSnapshot(), title: 'Core Skills' };
      const plan = strategy.plan(live, snapshot, 0);

      const sections = await strategy.diff(plan, snapshot, {
        revisionId: 'revision-1',
        baseVersion: 0,
        liveVersion: 0,
        sessionId: 'session-1',
      });

      expect(sections).toEqual([
        {
          section: 'stages',
          contentType: 'PATHWAY_STAGE',
          changed: [
            {
              entityId: 'stage-1',
              entityTitle: 'Core Skills',
              changes: [
                {
                  field: 'title',
                  label: 'Title',
                  before: 'Foundations',
                  after: 'Core Skills',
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
      const sections = await strategy.diff(emptyPlan, baseSnapshot(), {
        revisionId: 'revision-1',
        baseVersion: 0,
        liveVersion: 0,
        sessionId: 'session-1',
      });
      expect(sections).toEqual([]);
    });
  });

  describe('titleFor', () => {
    it('reads the title', () => {
      expect(strategy.titleFor(baseSnapshot())).toBe('Foundations');
    });

    it('falls back to Unknown', () => {
      expect(strategy.titleFor(null)).toBe('Unknown');
      expect(strategy.titleFor({ title: '' })).toBe('Unknown');
    });
  });

  it('declares temp-id fields for id and pathwayId and touches no nested roots', () => {
    expect(strategy.tempIdFields).toEqual([
      { path: 'id', kind: 'scalar' },
      { path: 'pathwayId', kind: 'scalar' },
    ]);
    expect(strategy.nestedRootsTouched(emptyPlan)).toEqual([]);
  });
});

import { describe, expect, it } from '@jest/globals';
import { makeTxMock } from '../../__test__/helpers/mocks';
import {
  runStrategyConformanceTests,
  type ConformanceSeed,
} from '../../__test__/helpers/strategy-conformance';
import { PATHWAY_FIELD_CONFIG } from './pathway.config';
import { PathwayRevisionStrategy } from './pathway.strategy';
import type { LivePathwayForPlan, PathwaySnapshot } from './pathway.types';

const baseSnapshot = (): PathwaySnapshot => ({
  schemaVersion: 1,
  title: 'Become an Electrician',
  description: 'From apprentice to qualified.',
});

const liveFromSnapshot = (s: PathwaySnapshot): LivePathwayForPlan => ({
  id: 'pathway-1',
  careerId: s.careerId ?? 'career-1',
  title: s.title,
  description: s.description,
  stageCount: 0,
});

const pathwaySeed: ConformanceSeed<PathwaySnapshot, LivePathwayForPlan> = {
  contentId: 'pathway-1',
  validSnapshot: () => ({
    ...baseSnapshot(),
    id: 'pathway-1',
    careerId: 'conformance-context-id',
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
      t.pathway.findUnique.mockResolvedValue(null as never);
      return;
    }
    t.pathway.findUnique.mockResolvedValue({
      id: live.id,
      careerId: live.careerId,
      title: live.title,
      description: live.description,
      _count: { stages: live.stageCount },
    } as never);
  },
  createSnapshot: () => ({
    ...baseSnapshot(),
    id: 'new-1',
    careerId: 'conformance-context-id',
  }),
  deleteSnapshot: (live) => ({
    ...baseSnapshot(),
    id: live.id,
    deleted: true,
  }),
  makeCreateTx: () => {
    const t = makeTxMock();
    t.pathway.create.mockResolvedValue({ id: 'real-1' } as never);
    return t;
  },
  makeDeleteTx: () => {
    const t = makeTxMock();
    t.pathway.delete.mockResolvedValue({} as never);
    return t;
  },
};

runStrategyConformanceTests({
  strategy: new PathwayRevisionStrategy(),
  seed: pathwaySeed,
});

const strategy = new PathwayRevisionStrategy();
const emptyPlan = {
  operations: [],
  blockers: [],
  advisories: [],
  stale: false,
};

describe('PathwayRevisionStrategy', () => {
  describe('config', () => {
    it('has only title and description, with title required', () => {
      expect(PATHWAY_FIELD_CONFIG.map((e) => e.field)).toEqual([
        'title',
        'description',
      ]);
      expect(
        PATHWAY_FIELD_CONFIG.filter((e) => e.required).map((e) => e.field),
      ).toEqual(['title']);
    });

    it('leaves out careerId, stages and steps', () => {
      const fields = PATHWAY_FIELD_CONFIG.map((e) => e.field);
      expect(fields).not.toContain('careerId');
      expect(fields).not.toContain('stages');
      expect(fields).not.toContain('steps');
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
          id: 'pathway-1',
          deleted: true,
        }),
      ).toEqual([]);
    });
  });

  describe('plan', () => {
    const live = liveFromSnapshot(baseSnapshot());

    it('blocks with PATHWAY_NOT_FOUND when the live row is missing', () => {
      expect(strategy.plan(null, baseSnapshot(), 0)).toEqual({
        operations: [],
        blockers: [
          {
            code: 'PATHWAY_NOT_FOUND',
            message: 'Pathway not found',
            section: 'pathway',
          },
        ],
        advisories: [],
        stale: false,
      });
    });

    it('emits a MISSING_PATHWAY_FIELD blocker for an empty title', () => {
      const plan = strategy.plan(live, { ...baseSnapshot(), title: '' }, 0);
      expect(plan.blockers).toEqual([
        {
          code: 'MISSING_PATHWAY_FIELD',
          message: 'Pathway field "title" is required',
          section: 'pathway',
          entityId: 'pathway-1',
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
      expect(strategy.plan(live, baseSnapshot(), 0).operations).toEqual([]);
    });

    it('raises no blocker when the live career matches the session career', () => {
      const plan = strategy.plan(live, baseSnapshot(), 0, {
        contextType: 'CAREER',
        contextId: 'career-1',
      });
      expect(plan.blockers).toEqual([]);
    });

    it('blocks when the live pathway belongs to another career', () => {
      const plan = strategy.plan(live, baseSnapshot(), 0, {
        contextType: 'CAREER',
        contextId: 'career-2',
      });
      expect(plan.blockers).toEqual([
        expect.objectContaining({
          code: 'PATHWAY_CAREER_MISMATCH',
          section: 'pathway',
          entityId: 'pathway-1',
        }),
      ]);
      expect(plan.operations).toEqual([]);
    });

    it('blocks with PARENT_IMMUTABLE if the snapshot changes careerId', () => {
      const snapshot = {
        ...baseSnapshot(),
        careerId: 'career-9',
      };
      const plan = strategy.plan(live, snapshot, 0);
      expect(plan.operations).toEqual([]);
      expect(plan.blockers).toEqual([
        {
          code: 'PARENT_IMMUTABLE',
          message: 'A pathway cannot be moved to a different career',
          section: 'pathway',
          entityId: 'pathway-1',
        },
      ]);
    });

    it('emits a create op when snapshot has a temp ID and explicit careerId', () => {
      const snap = {
        ...baseSnapshot(),
        id: 'new-1',
        careerId: 'career-1',
      };
      const plan = strategy.plan(null, snap, 0);
      expect(plan.blockers).toEqual([]);
      expect(plan.operations).toEqual([
        {
          kind: 'create',
          section: 'pathway',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('emits a create op using careerId from session context when omitted in snapshot', () => {
      const snap = { ...baseSnapshot(), id: 'new-1' };
      const plan = strategy.plan(null, snap, 0, {
        contextType: 'CAREER',
        contextId: 'career-1',
      });
      expect(plan.blockers).toEqual([]);
      expect(plan.operations).toEqual([
        {
          kind: 'create',
          section: 'pathway',
          entityId: 'new-1',
          after: snap,
        },
      ]);
    });

    it('blocks create with MISSING_PARENT when neither snapshot nor context supplies careerId', () => {
      const snap = { ...baseSnapshot(), id: 'new-1' };
      const plan = strategy.plan(null, snap, 0);
      expect(plan.operations).toEqual([]);
      expect(plan.blockers).toEqual([
        {
          code: 'MISSING_PARENT',
          message: 'A new pathway requires a careerId',
          section: 'pathway',
          entityId: 'new-1',
        },
      ]);
    });

    it('blocks delete with PATHWAY_HAS_STAGES when stageCount > 0', () => {
      const plan = strategy.plan(
        { ...live, stageCount: 2 },
        { ...baseSnapshot(), id: live.id, deleted: true },
        0,
      );
      expect(plan.operations).toEqual([]);
      expect(plan.blockers).toEqual([
        {
          code: 'PATHWAY_HAS_STAGES',
          message: 'Cannot delete a pathway with 2 stage(s); delete them first',
          section: 'pathway',
          entityId: 'pathway-1',
          entityTitle: 'Become an Electrician',
        },
      ]);
    });

    it('emits a delete op when stageCount is 0', () => {
      const plan = strategy.plan(
        { ...live, stageCount: 0 },
        { ...baseSnapshot(), id: live.id, deleted: true },
        0,
      );
      expect(plan.blockers).toEqual([]);
      expect(plan.operations).toEqual([
        {
          kind: 'delete',
          section: 'pathway',
          entityId: 'pathway-1',
          before: { ...live, stageCount: 0 },
        },
      ]);
    });
  });

  describe('diff', () => {
    it('labels each changed field under the pathway title', async () => {
      const live = liveFromSnapshot(baseSnapshot());
      const snapshot = { ...baseSnapshot(), title: 'Electrician Path' };
      const plan = strategy.plan(live, snapshot, 0);

      const sections = await strategy.diff(plan, snapshot, {
        revisionId: 'revision-1',
        baseVersion: 0,
        liveVersion: 0,
        sessionId: 'session-1',
      });

      expect(sections).toEqual([
        {
          section: 'pathway',
          contentType: 'PATHWAY',
          changed: [
            {
              entityId: 'pathway-1',
              entityTitle: 'Electrician Path',
              changes: [
                {
                  field: 'title',
                  label: 'Title',
                  before: 'Become an Electrician',
                  after: 'Electrician Path',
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
      expect(strategy.titleFor(baseSnapshot())).toBe('Become an Electrician');
    });

    it('falls back to Unknown', () => {
      expect(strategy.titleFor(null)).toBe('Unknown');
      expect(strategy.titleFor({ title: '' })).toBe('Unknown');
    });
  });

  it('declares temp-id fields for id and careerId and touches no nested roots', () => {
    expect(strategy.tempIdFields).toEqual([
      { path: 'id', kind: 'scalar' },
      { path: 'careerId', kind: 'scalar' },
    ]);
    expect(strategy.nestedRootsTouched(emptyPlan)).toEqual([]);
  });
});

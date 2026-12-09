import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  ContentRef,
  DiffContext,
  LinkSetDeclaration,
  PlanContext,
  RevisionPlan,
  RevisionStrategy,
  SectionChanges,
  TempIdField,
} from '../../envelope/strategy.types';
import { isRevisionStale } from '../../envelope/strategy.types';
import { makeTxMock, type TxMock } from './mocks';
import {
  runStrategyConformanceTests,
  type ConformanceSeed,
} from './strategy-conformance';

interface MockEntity {
  id: string;
  parentId: string;
  title: string;
  deleted?: boolean;
}

class MockCreateDeleteStrategy implements RevisionStrategy<MockEntity> {
  readonly contentType = 'RESOURCE' as const;
  readonly contentTypeLabel = 'Mock Entity';
  readonly sectionLabel = 'Resources';
  readonly fieldLabels = { title: 'Title' } as const;
  readonly tempIdFields: readonly TempIdField[] = [
    { path: 'id', kind: 'scalar' },
    { path: 'parentId', kind: 'scalar' },
  ];
  readonly linkSetDeclarations: readonly LinkSetDeclaration[] = [];

  validate(snapshot: MockEntity): string[] {
    if (snapshot.deleted) return [];
    return snapshot.title.trim().length === 0 ? ['Title is required'] : [];
  }

  async loadLive(
    tx: Prisma.TransactionClient,
    contentId: string,
  ): Promise<MockEntity | null> {
    const row = await tx.resource.findUnique({ where: { id: contentId } });
    return (row as unknown as MockEntity | null) ?? null;
  }

  async lock(
    _tx: Prisma.TransactionClient,
    _contentId: string,
  ): Promise<void> {}

  plan(
    live: MockEntity | null,
    snapshot: MockEntity,
    _baseVersion: number,
    _ctx?: PlanContext,
  ): RevisionPlan {
    if (live === null) {
      return {
        operations: [
          {
            kind: 'create',
            section: 'resources',
            entityId: snapshot.id,
            after: snapshot,
          },
        ],
        blockers: [],
        advisories: [],
        stale: false,
      };
    }

    if (snapshot.deleted) {
      return {
        operations: [
          {
            kind: 'delete',
            section: 'resources',
            entityId: live.id,
            before: live,
          },
        ],
        blockers: [],
        advisories: [],
        stale: false,
      };
    }

    if (live.title !== snapshot.title) {
      return {
        operations: [
          {
            kind: 'update',
            section: 'resources',
            entityId: live.id,
            field: 'title',
            before: live.title,
            after: snapshot.title,
          },
        ],
        blockers: [],
        advisories: [],
        stale: false,
      };
    }

    return { operations: [], blockers: [], advisories: [], stale: false };
  }

  async diff(
    plan: RevisionPlan,
    snapshot: MockEntity,
    _ctx: DiffContext,
  ): Promise<SectionChanges[]> {
    const changed = plan.operations
      .filter((op) => op.kind === 'update')
      .map((op) => ({
        entityId: op.entityId ?? snapshot.id,
        entityTitle: snapshot.title,
        changes: [
          {
            field: op.field ?? 'title',
            label: 'Title',
            before: op.before,
            after: op.after,
          },
        ],
      }));
    const added = plan.operations
      .filter((op) => op.kind === 'create')
      .map((op) => ({
        id: op.entityId ?? snapshot.id,
        title: snapshot.title,
      }));
    const removed = plan.operations
      .filter((op) => op.kind === 'delete')
      .map((op) => ({
        id: op.entityId ?? snapshot.id,
        title: snapshot.title,
      }));

    return [
      {
        section: 'resources',
        contentType: this.contentType,
        changed,
        added,
        removed,
        moved: [],
      },
    ];
  }

  async apply(
    _tx: Prisma.TransactionClient,
    plan: RevisionPlan,
    _live: MockEntity | null,
    _contentId: string,
    _ctx?: PlanContext,
  ): Promise<ApplyResult> {
    const createdIds = new Map<string, string>();
    for (const op of plan.operations) {
      if (op.kind === 'create' && op.entityId) {
        createdIds.set(op.entityId, 'real-1');
      }
    }
    return { createdIds };
  }

  isStale(baseVersion: number, currentVersion: number): boolean {
    return isRevisionStale(baseVersion, currentVersion);
  }

  nestedRootsTouched(_plan: RevisionPlan): ContentRef[] {
    return [];
  }

  titleFor(entity: unknown): string {
    if (!entity || typeof entity !== 'object') return 'Unknown';
    const title = (entity as Record<string, unknown>).title;
    return typeof title === 'string' && title.length > 0 ? title : 'Unknown';
  }
}

const seed: ConformanceSeed<MockEntity, MockEntity> = {
  contentId: 'entity-1',
  validSnapshot: () => ({
    id: 'entity-1',
    parentId: 'parent-1',
    title: 'Valid Title',
  }),
  invalidSnapshot: () => ({
    id: 'entity-1',
    parentId: 'parent-1',
    title: '',
  }),
  liveMatching: (snapshot) => ({ ...snapshot }),
  liveWithOneFieldChanged: (snapshot) => ({
    live: { ...snapshot, title: 'Old Title' },
    changedField: 'title',
  }),
  makeTx: () => makeTxMock(),
  seedLive: (tx: TxMock, live: MockEntity | null) => {
    tx.resource.findUnique.mockResolvedValue(live);
  },
  createSnapshot: () => ({
    id: 'new-1',
    parentId: 'parent-1',
    title: 'Created Title',
  }),
  deleteSnapshot: (live) => ({
    ...live,
    deleted: true,
  }),
  makeCreateTx: () => makeTxMock(),
  makeDeleteTx: () => makeTxMock(),
};

runStrategyConformanceTests({
  strategy: new MockCreateDeleteStrategy(),
  seed,
});

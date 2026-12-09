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
import { applyPathwayPlan } from './pathway.apply';
import { PATHWAY_STRATEGY_FIELD_LABELS } from './pathway.config';
import { findSnapshotProblems } from './pathway.consistency';
import { pathwayDiffSections } from './pathway.diff';
import { loadLivePathway, lockPathway } from './pathway.live';
import { buildPathwayPlan } from './pathway.plan';
import type { LivePathwayForPlan, PathwaySnapshot } from './pathway.types';

/**
 * Owns the Pathway row (title, description) as well as atomic stage and step
 * ordering (via `stageOrder` and `stepOrder`). Stage/step creation and deletion
 * still belong to `PATHWAY_STAGE` and `PATHWAY_STEP`.
 */
export class PathwayRevisionStrategy implements RevisionStrategy<PathwaySnapshot> {
  readonly contentType = 'PATHWAY' as const;
  readonly contentTypeLabel = 'Pathway';
  readonly sectionLabel = 'Pathway';
  readonly fieldLabels = PATHWAY_STRATEGY_FIELD_LABELS;
  readonly tempIdFields: readonly TempIdField[] = [
    { path: 'id', kind: 'scalar' },
    { path: 'careerId', kind: 'scalar' },
    { path: 'stageOrder', kind: 'array' },
    { path: 'stepOrder', kind: 'array' },
  ];
  readonly linkSetDeclarations: readonly LinkSetDeclaration[] = [];

  validate(snapshot: PathwaySnapshot): string[] {
    return findSnapshotProblems(snapshot);
  }

  async loadLive(
    tx: Prisma.TransactionClient,
    contentId: string,
  ): Promise<LivePathwayForPlan | null> {
    return loadLivePathway(tx, contentId);
  }

  async lock(tx: Prisma.TransactionClient, contentId: string): Promise<void> {
    await lockPathway(tx, contentId);
  }

  plan(
    live: LivePathwayForPlan | null,
    snapshot: PathwaySnapshot,
    _baseVersion: number,
    context?: PlanContext,
  ): RevisionPlan {
    const careerIdFromCtx =
      context?.contextType === 'CAREER' ? context.contextId : undefined;
    const built = buildPathwayPlan({
      live,
      snapshot,
      context,
      careerIdFromCtx,
    });
    return {
      operations: built.operations,
      blockers: built.blockers,
      advisories: [],
      stale: false,
    };
  }

  async diff(
    plan: RevisionPlan,
    snapshot: PathwaySnapshot,
    _ctx: DiffContext,
  ): Promise<SectionChanges[]> {
    return pathwayDiffSections(plan, snapshot);
  }

  async apply(
    tx: Prisma.TransactionClient,
    plan: RevisionPlan,
    _live: LivePathwayForPlan | null,
    contentId: string,
    _ctx?: PlanContext,
  ): Promise<ApplyResult> {
    return applyPathwayPlan(tx, plan, contentId, _ctx);
  }

  isStale(baseVersion: number, currentVersion: number): boolean {
    return isRevisionStale(baseVersion, currentVersion);
  }

  titleFor(entity: unknown): string {
    if (!entity || typeof entity !== 'object') return 'Unknown';
    const title = (entity as Record<string, unknown>).title;
    return typeof title === 'string' && title.length > 0 ? title : 'Unknown';
  }

  nestedRootsTouched(plan: RevisionPlan): ContentRef[] {
    const refs: ContentRef[] = [];
    for (const op of plan.operations) {
      if (op.kind === 'move' && op.section === 'stages' && op.entityId) {
        refs.push({ contentType: 'PATHWAY_STAGE', contentId: op.entityId });
      }
      if (op.kind === 'move' && op.section === 'steps' && op.entityId) {
        refs.push({ contentType: 'PATHWAY_STEP', contentId: op.entityId });
      }
    }
    return refs;
  }
}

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
import { applyStepPlan } from './pathway-step.apply';
import { PATHWAY_STEP_STRATEGY_FIELD_LABELS } from './pathway-step.config';
import { findSnapshotProblems } from './pathway-step.consistency';
import { stepDiffSections } from './pathway-step.diff';
import { loadLivePathwayStep, lockPathwayStep } from './pathway-step.live';
import { buildStepPlan } from './pathway-step.plan';
import type {
  LivePathwayStepForPlan,
  PathwayStepSnapshot,
} from './pathway-step.types';

/**
 * Owns the PathwayStep row, its skillIds[] link-set and its resourceIds[]
 * link-set. It does not own PathwayStepTask (PATHWAY_STEP_TASK), Pathway,
 * PathwayStage, Skill or Resource. Order is not editable; a changed order is a
 * plan blocker.
 */
export class PathwayStepRevisionStrategy implements RevisionStrategy<PathwayStepSnapshot> {
  readonly contentType = 'PATHWAY_STEP' as const;
  readonly contentTypeLabel = 'Pathway Step';
  readonly sectionLabel = 'Pathway Steps';
  readonly fieldLabels = PATHWAY_STEP_STRATEGY_FIELD_LABELS;
  readonly tempIdFields: readonly TempIdField[] = [
    { path: 'id', kind: 'scalar' },
    { path: 'pathwayId', kind: 'scalar' },
    { path: 'stageId', kind: 'scalar' },
  ];
  readonly linkSetDeclarations: readonly LinkSetDeclaration[] = [
    {
      snapshotField: 'skillIds',
      entity: 'SKILL',
      missingLabel: 'Skill no longer exists',
    },
    {
      snapshotField: 'resourceIds',
      entity: 'RESOURCE',
      missingLabel: 'Resource no longer exists',
    },
  ];

  validate(snapshot: PathwayStepSnapshot): string[] {
    return findSnapshotProblems(snapshot);
  }

  async loadLive(
    tx: Prisma.TransactionClient,
    contentId: string,
  ): Promise<LivePathwayStepForPlan | null> {
    return loadLivePathwayStep(tx, contentId);
  }

  async lock(tx: Prisma.TransactionClient, contentId: string): Promise<void> {
    await lockPathwayStep(tx, contentId);
  }

  plan(
    live: LivePathwayStepForPlan | null,
    snapshot: PathwayStepSnapshot,
    _baseVersion: number,
    ctx?: PlanContext,
  ): RevisionPlan {
    const pathwayIdFromCtx =
      ctx?.contextType === 'PATHWAY' ? ctx.contextId : undefined;
    const built = buildStepPlan({ live, snapshot, pathwayIdFromCtx });
    return {
      operations: built.operations,
      blockers: built.blockers,
      advisories: [],
      stale: false,
    };
  }

  async diff(
    plan: RevisionPlan,
    snapshot: PathwayStepSnapshot,
    ctx: DiffContext,
  ): Promise<SectionChanges[]> {
    return stepDiffSections(plan, snapshot, ctx);
  }

  async apply(
    tx: Prisma.TransactionClient,
    plan: RevisionPlan,
    _live: LivePathwayStepForPlan | null,
    contentId: string,
    _ctx?: PlanContext,
  ): Promise<ApplyResult> {
    return applyStepPlan(tx, plan, contentId, _ctx);
  }

  isStale(baseVersion: number, currentVersion: number): boolean {
    return isRevisionStale(baseVersion, currentVersion);
  }

  titleFor(entity: unknown): string {
    if (!entity || typeof entity !== 'object') return 'Unknown';
    const title = (entity as Record<string, unknown>).title;
    return typeof title === 'string' && title.length > 0 ? title : 'Unknown';
  }

  nestedRootsTouched(_plan: RevisionPlan): ContentRef[] {
    // The step's own publish event is enough. Step ordering is not edited here
    // (it will live on the pathway revision), so no other root is touched.
    return [];
  }
}

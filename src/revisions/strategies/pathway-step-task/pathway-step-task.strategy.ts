import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  ContentRef,
  DiffContext,
  PlanContext,
  RevisionPlan,
  RevisionStrategy,
  SectionChanges,
  TempIdField,
} from '../../envelope/strategy.types';
import { isRevisionStale } from '../../envelope/strategy.types';
import { applyTaskPlan } from './pathway-step-task.apply';
import { PATHWAY_STEP_TASK_STRATEGY_FIELD_LABELS } from './pathway-step-task.config';
import { findSnapshotProblems } from './pathway-step-task.consistency';
import { taskDiffSections } from './pathway-step-task.diff';
import {
  loadLivePathwayStepTask,
  lockPathwayStepTask,
} from './pathway-step-task.live';
import { buildTaskPlan } from './pathway-step-task.plan';
import type {
  LivePathwayStepTaskForPlan,
  PathwayStepTaskSnapshot,
} from './pathway-step-task.types';

/**
 * Owns the task row (title, goal, estimatedWeeks, whatToMake[], hints[]).
 * `stepId` is the parent FK. It does not own PathwayTaskChecklistItem or
 * PathwayTaskResource: the task revision edits the task row only. Order is not
 * editable; a changed order is a plan blocker.
 */
export class PathwayStepTaskRevisionStrategy implements RevisionStrategy<PathwayStepTaskSnapshot> {
  readonly contentType = 'PATHWAY_STEP_TASK' as const;
  readonly contentTypeLabel = 'Pathway Step Task';
  readonly sectionLabel = 'Pathway Step Tasks';
  readonly fieldLabels = PATHWAY_STEP_TASK_STRATEGY_FIELD_LABELS;
  readonly tempIdFields: readonly TempIdField[] = [];

  validate(snapshot: PathwayStepTaskSnapshot): string[] {
    return findSnapshotProblems(snapshot);
  }

  async loadLive(
    tx: Prisma.TransactionClient,
    contentId: string,
  ): Promise<LivePathwayStepTaskForPlan | null> {
    return loadLivePathwayStepTask(tx, contentId);
  }

  async lock(tx: Prisma.TransactionClient, contentId: string): Promise<void> {
    await lockPathwayStepTask(tx, contentId);
  }

  plan(
    live: LivePathwayStepTaskForPlan | null,
    snapshot: PathwayStepTaskSnapshot,
    _baseVersion: number,
    _ctx?: PlanContext,
  ): RevisionPlan {
    if (!live) {
      return {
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
      };
    }

    const built = buildTaskPlan({ live, snapshot });
    return {
      operations: built.operations,
      blockers: built.blockers,
      advisories: [],
      stale: false,
    };
  }

  async diff(
    plan: RevisionPlan,
    snapshot: PathwayStepTaskSnapshot,
    _ctx: DiffContext,
  ): Promise<SectionChanges[]> {
    return taskDiffSections(plan, snapshot);
  }

  async apply(
    tx: Prisma.TransactionClient,
    plan: RevisionPlan,
    _live: LivePathwayStepTaskForPlan | null,
    contentId: string,
    _ctx?: PlanContext,
  ): Promise<ApplyResult> {
    return applyTaskPlan(tx, plan, contentId);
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
    return [];
  }
}

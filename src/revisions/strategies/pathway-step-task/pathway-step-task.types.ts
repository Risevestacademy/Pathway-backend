import type { PathwayStepTask } from '../../../generated/prisma/client';

export const PATHWAY_STEP_TASK_SNAPSHOT_SCHEMA_VERSION = 1 as const;

/**
 * The editable part of a task, plus `order` for the defensive check only.
 * `stepId` is the parent FK, set when the session opens, and is not in the
 * snapshot. `order` is carried so `plan` can block an attempted reorder; it is
 * not in the field config and is never written.
 */
export type PathwayStepTaskSnapshot = {
  schemaVersion: typeof PATHWAY_STEP_TASK_SNAPSHOT_SCHEMA_VERSION;
  title: string;
  goal: string;
  estimatedWeeks: number | null;
  whatToMake: string[];
  hints: string[];
  order: number;
  /** Present on a create: the temp ID (new-N). Absent on an update. */
  id?: string;
  /**
   * The parent step FK. Present on a create (a real UUID, or omitted to
   * fall back to ctx.contextId). On an update, must match live.stepId or
   * the plan blocks it. Always a real UUID by the time plan sees it.
   */
  stepId?: string;
  /** Present on a delete: true. Absent otherwise. */
  deleted?: boolean;
};

export type LivePathwayStepTaskForPlan = Pick<
  PathwayStepTask,
  | 'id'
  | 'stepId'
  | 'title'
  | 'goal'
  | 'estimatedWeeks'
  | 'order'
  | 'whatToMake'
  | 'hints'
> & {
  /** Number of UserTask rows for this task. Drives TASK_HAS_PROGRESS. */
  progressCount: number;
};

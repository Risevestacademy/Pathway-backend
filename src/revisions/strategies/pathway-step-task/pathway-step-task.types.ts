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
>;

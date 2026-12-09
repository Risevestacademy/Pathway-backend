import type { PathwayStep } from '../../../generated/prisma/client';

export const PATHWAY_STEP_SNAPSHOT_SCHEMA_VERSION = 1 as const;

/**
 * The editable part of a step plus its two link-sets.
 *
 * - `stageId` is a nullable FK to PathwayStage, compared as a scalar. It is not
 *   a link-set and is not a temp-id field: a stage must already exist.
 * - `order` is carried for the defensive check only. It is not in the field
 *   config and is never written (see pathway-step.plan.ts).
 * - `skillIds` and `resourceIds` are required lists of real ids. Validation
 *   rejects a snapshot that omits them, because the link-set comparison treats
 *   a missing list as empty and would unlink everything.
 */
export type PathwayStepSnapshot = {
  schemaVersion: typeof PATHWAY_STEP_SNAPSHOT_SCHEMA_VERSION;
  title: string;
  description: string | null;
  learningObjective: string;
  prerequisites: string | null;
  expectedActivity: string;
  stageId: string | null;
  order: number;
  skillIds: string[];
  resourceIds: string[];
  /** Present on a create: the temp ID (new-N). Absent on an update. */
  id?: string;
  /**
   * The parent pathway FK. Present on a create (a real UUID, or omitted to
   * fall back to ctx.contextId). On an update, must match live.pathwayId or
   * the plan blocks it. Always a real UUID by the time plan sees it.
   */
  pathwayId?: string;
  /** Present on a delete: true. Absent otherwise. */
  deleted?: boolean;
};

export type LivePathwayStepForPlan = Pick<
  PathwayStep,
  | 'id'
  | 'pathwayId'
  | 'stageId'
  | 'title'
  | 'description'
  | 'learningObjective'
  | 'prerequisites'
  | 'expectedActivity'
  | 'order'
> & {
  skills: { skillId: string }[];
  resources: { resourceId: string }[];
  /** Number of UserPathwayStep rows for this step. Drives STEP_HAS_PROGRESS. */
  progressCount: number;
  /** Number of PathwayStepTask rows for this step. Drives STEP_HAS_TASKS. */
  taskCount: number;
};

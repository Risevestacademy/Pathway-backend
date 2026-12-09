import type { PathwayStage } from '../../../generated/prisma/client';

export const PATHWAY_STAGE_SNAPSHOT_SCHEMA_VERSION = 1 as const;

/**
 * The editable part of a stage, plus `order` for the defensive check only.
 * `pathwayId` is the parent FK, set when the session opens, and is not in the
 * snapshot. `order` is carried so `plan` can block an attempted reorder; it is
 * not in the field config and is never written.
 */
export type PathwayStageSnapshot = {
  schemaVersion: typeof PATHWAY_STAGE_SNAPSHOT_SCHEMA_VERSION;
  title: string;
  description: string | null;
  order: number;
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

export type LivePathwayStageForPlan = Pick<
  PathwayStage,
  'id' | 'pathwayId' | 'title' | 'description' | 'order'
> & {
  /** Number of PathwayStep rows with stageId = this.id. Drives STAGE_HAS_STEPS. */
  stepCount: number;
  /** True if a StageQuiz row exists for this stage. Drives STAGE_HAS_QUIZ. */
  hasQuiz: boolean;
};

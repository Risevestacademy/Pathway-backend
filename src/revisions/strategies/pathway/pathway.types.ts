import type { Pathway } from '../../../generated/prisma/client';

export const PATHWAY_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type PathwaySnapshot = {
  schemaVersion: typeof PATHWAY_SNAPSHOT_SCHEMA_VERSION;
  title: string;
  description: string | null;
  /** Present on a create: the temp ID (new-N). Absent on an update. */
  id?: string;
  /**
   * The parent career FK. Present on a create (a real UUID, or omitted to
   * fall back to ctx.contextId). On an update, must match live.careerId or
   * the plan blocks it.
   */
  careerId?: string;
  /** Present on a delete: true. Absent otherwise. */
  deleted?: boolean;
  /**
   * Ordered list of stage IDs for this pathway. Present only when reordering.
   * Must be an exact permutation of the pathway's live stages.
   */
  stageOrder?: string[];
  /**
   * Ordered list of step IDs for this pathway. Present only when reordering.
   * Must be an exact permutation of the pathway's live steps.
   */
  stepOrder?: string[];
};

export type LivePathwayChild = {
  id: string;
  order: number;
  title: string;
};

/**
 * `careerId` is loaded only so `plan` can run a defensive check against the
 * session's career. It is not in the snapshot and `apply` never writes it.
 */
export type LivePathwayForPlan = Pick<
  Pathway,
  'id' | 'careerId' | 'title' | 'description'
> & {
  stageCount: number;
  stages: LivePathwayChild[];
  steps: LivePathwayChild[];
};

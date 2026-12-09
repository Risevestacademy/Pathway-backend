import type {
  Demand,
  OutlookData,
  OutlookType,
} from '../../../generated/prisma/client';

export const OUTLOOK_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type OutlookSnapshot = {
  schemaVersion: typeof OUTLOOK_SNAPSHOT_SCHEMA_VERSION;
  type: OutlookType;
  geography: string;
  sourceId: string | null;
  period: string;
  median: string | null;
  percentile25: string | null;
  percentile75: string | null;
  currency: string | null;
  payPeriod: string | null;
  grossOrNet: string | null;
  experienceLevel: string | null;
  baseYear: number | null;
  baseValue: number | null;
  projectedYear: number | null;
  projectedValue: number | null;
  growthPercent: string | null;
  demandLevel: Demand | null;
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
};

export type LiveOutlookForPlan = Omit<OutlookData, 'createdAt' | 'updatedAt'>;

import type { Source } from '../../../generated/prisma/client';

export const SOURCE_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type SourceSnapshot = {
  schemaVersion: typeof SOURCE_SNAPSHOT_SCHEMA_VERSION;
  name: string;
  url: string | null;
  lastCheckedAt: string | null;
  /** Present on a create: the temp ID (new-N). Absent on an update. */
  id?: string;
  /** Present on a delete: true. Absent on a create or update. */
  deleted?: boolean;
};

export type LiveSourceForPlan = Pick<
  Source,
  'id' | 'name' | 'url' | 'lastCheckedAt'
>;

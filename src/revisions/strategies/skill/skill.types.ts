import type { Skill } from '../../../generated/prisma/client';

export const SKILL_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export type SkillSnapshot = {
  schemaVersion: typeof SKILL_SNAPSHOT_SCHEMA_VERSION;
  name: string;
  description: string | null;
  /** Present on a create: the temp ID (new-N). Absent on an update. */
  id?: string;
  /** Present on a delete: true. Absent on a create or update. */
  deleted?: boolean;
};

export type LiveSkillForPlan = Pick<Skill, 'id' | 'name' | 'description'>;

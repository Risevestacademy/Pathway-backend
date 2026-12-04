import { OpportunityVerification } from '../generated/prisma/client';
import type { OpportunityStatusResultDto } from './dto/update-opportunity-status.dto';
import type { OpportunityCompletenessInput } from './opportunities.rules';

/**
 * The only verification moves allowed through the status endpoint. A move to
 * the same state, and any move to DRAFT, is refused.
 */
export const ALLOWED_VERIFICATION_TRANSITIONS: Readonly<
  Record<OpportunityVerification, readonly OpportunityVerification[]>
> = {
  [OpportunityVerification.DRAFT]: [OpportunityVerification.VERIFIED],
  [OpportunityVerification.VERIFIED]: [OpportunityVerification.WITHDRAWN],
  [OpportunityVerification.WITHDRAWN]: [OpportunityVerification.VERIFIED],
};

export function isAllowedTransition(
  from: OpportunityVerification,
  to: OpportunityVerification,
): boolean {
  return ALLOWED_VERIFICATION_TRANSITIONS[from].includes(to);
}

/** A move to VERIFIED needs the completeness check and the creator rule. */
export function needsVerifierChecks(to: OpportunityVerification): boolean {
  return to === OpportunityVerification.VERIFIED;
}

export const OPPORTUNITY_STATUS_SELECT = {
  id: true,
  verification: true,
  verifiedById: true,
  verifiedAt: true,
  lastCheckedAt: true,
  createdById: true,
  updatedAt: true,
  organisation: true,
  applyUrl: true,
  location: true,
  description: true,
  audience: true,
  deadline: true,
  deadlineUnknown: true,
  careers: { select: { careerId: true } },
} as const;

export interface OpportunityStatusRow {
  id: string;
  verification: OpportunityVerification;
  verifiedById: string | null;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  createdById: string | null;
  updatedAt: Date;
  organisation: string;
  applyUrl: string;
  location: string;
  description: string;
  audience: string[];
  deadline: Date | null;
  deadlineUnknown: boolean;
  careers: { careerId: string }[];
}

export function toCompletenessInput(
  row: OpportunityStatusRow,
): OpportunityCompletenessInput {
  return {
    organisation: row.organisation,
    applyUrl: row.applyUrl,
    location: row.location,
    description: row.description,
    audience: row.audience,
    careerIds: row.careers.map(({ careerId }) => careerId),
    deadline: row.deadline,
    deadlineUnknown: row.deadlineUnknown,
  };
}

export interface StatusChange {
  target?: OpportunityVerification;
  markChecked: boolean;
  userId: string;
  now: Date;
}

/**
 * The fields to write. The verifier and the times come from the caller and the
 * clock, never from the request body. A withdrawal changes only verification,
 * so the last verifier and time stay on the row.
 */
export function buildStatusUpdateData(change: StatusChange) {
  const { target, markChecked, userId, now } = change;

  return {
    ...(target !== undefined && { verification: target }),
    ...(target === OpportunityVerification.VERIFIED && {
      verifiedById: userId,
      verifiedAt: now,
    }),
    ...(markChecked && { lastCheckedAt: now }),
  };
}

export function toStatusResult(row: {
  id: string;
  verification: OpportunityVerification;
  verifiedById: string | null;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
}): OpportunityStatusResultDto {
  return {
    id: row.id,
    verification: row.verification,
    verifiedById: row.verifiedById,
    verifiedAt: row.verifiedAt,
    lastCheckedAt: row.lastCheckedAt,
  };
}

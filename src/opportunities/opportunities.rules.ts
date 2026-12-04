import type { OpportunityVerification, Role } from '../generated/prisma/client';

export const CLOSING_SOON_DAYS = 7;
export const CLOSING_SOON_THRESHOLD_MS =
  CLOSING_SOON_DAYS * 24 * 60 * 60 * 1000;

/**
 * The minimal shape the rules need. This allows passing Prisma records,
 * but also makes unit testing easy without a database.
 */
export interface OpportunityRuleInput {
  verification: OpportunityVerification;
  deadline: Date | null;
  deadlineUnknown: boolean;
}

export type OpportunityStatus = 'OPEN' | 'CLOSING_SOON' | 'CLOSED' | 'ROLLING';

/**
 * Determines if an opportunity should be shown in the public directory.
 * Drafts and withdrawn listings are always hidden.
 * A listing with no deadline is open-ended, so it is visible (it shows as ROLLING).
 * Closed listings are hidden (except on the detail page, which checks status directly).
 */
export function isVisible(
  opportunity: OpportunityRuleInput,
  now: Date,
): boolean {
  if (opportunity.verification !== 'VERIFIED') return false;

  if (!opportunity.deadline) return true;

  return opportunity.deadline.getTime() > now.getTime();
}

/**
 * Calculates the user-facing status label based on the deadline.
 * No deadline is ROLLING, whatever deadlineUnknown says, so a missing deadline
 * is never shown as plain OPEN. A listing with no deadline and deadlineUnknown
 * false is invalid and cannot be verified (see findCompletenessProblems).
 */
export function deriveStatus(
  opportunity: OpportunityRuleInput,
  now: Date,
): OpportunityStatus {
  if (!opportunity.deadline) return 'ROLLING';

  const timeUntilDeadline = opportunity.deadline.getTime() - now.getTime();

  if (timeUntilDeadline <= 0) return 'CLOSED';
  if (timeUntilDeadline <= CLOSING_SOON_THRESHOLD_MS) return 'CLOSING_SOON';
  return 'OPEN';
}

export type CompletenessProblemCode =
  | 'MISSING_ORGANISATION'
  | 'MISSING_APPLY_URL'
  | 'MISSING_LOCATION'
  | 'MISSING_DESCRIPTION'
  | 'MISSING_CAREER_LINK'
  | 'MISSING_AUDIENCE'
  | 'DEADLINE_REQUIRED'
  | 'DEADLINE_AND_UNKNOWN';

export interface CompletenessProblem {
  code: CompletenessProblemCode;
  field: string;
  message: string;
}

/** What a listing needs before it can be VERIFIED. Careers are passed as ids. */
export interface OpportunityCompletenessInput {
  organisation: string;
  applyUrl: string;
  location: string;
  description: string;
  audience: readonly string[];
  careerIds: readonly string[];
  deadline: Date | null;
  deadlineUnknown: boolean;
}

const REQUIRED_TEXT = [
  ['organisation', 'MISSING_ORGANISATION', 'Organisation is required'],
  ['applyUrl', 'MISSING_APPLY_URL', 'Apply URL is required'],
  ['location', 'MISSING_LOCATION', 'Location is required'],
  ['description', 'MISSING_DESCRIPTION', 'Description is required'],
] as const;

const isBlank = (value: string): boolean => value.trim().length === 0;

/**
 * A listing has either a deadline or deadlineUnknown, never both and never
 * neither. Returns the problem, or null when the invariant holds.
 */
export function findDeadlineProblem(
  opportunity: Pick<
    OpportunityCompletenessInput,
    'deadline' | 'deadlineUnknown'
  >,
): CompletenessProblem | null {
  const hasDeadline = opportunity.deadline !== null;

  if (hasDeadline && opportunity.deadlineUnknown) {
    return {
      code: 'DEADLINE_AND_UNKNOWN',
      field: 'deadline',
      message: 'A listing cannot have a deadline and also be marked rolling',
    };
  }

  if (!hasDeadline && !opportunity.deadlineUnknown) {
    return {
      code: 'DEADLINE_REQUIRED',
      field: 'deadline',
      message: 'Set a deadline, or mark the listing as rolling',
    };
  }

  return null;
}

/**
 * The pure check that runs before any move to VERIFIED. An empty list means
 * the listing is complete. Each missing item gets its own problem, in a fixed
 * order, so the caller can show every reason at once.
 */
export function findCompletenessProblems(
  opportunity: OpportunityCompletenessInput,
): CompletenessProblem[] {
  const problems: CompletenessProblem[] = [];

  for (const [field, code, message] of REQUIRED_TEXT) {
    if (isBlank(opportunity[field])) problems.push({ code, field, message });
  }

  if (opportunity.careerIds.length === 0) {
    problems.push({
      code: 'MISSING_CAREER_LINK',
      field: 'careers',
      message: 'Link at least one career',
    });
  }

  // The audience entries are the eligibility statement.
  if (opportunity.audience.every(isBlank)) {
    problems.push({
      code: 'MISSING_AUDIENCE',
      field: 'audience',
      message: 'Add at least one audience entry (who can apply)',
    });
  }

  const deadlineProblem = findDeadlineProblem(opportunity);
  if (deadlineProblem) problems.push(deadlineProblem);

  return problems;
}

/**
 * The verifier cannot be the creator, unless they are an ADMIN. Listings with
 * no recorded creator (older rows) can be verified by anyone allowed to verify.
 */
export function canVerify(
  opportunity: { createdById: string | null },
  verifier: { id: string; role: Role },
): boolean {
  return verifier.role === 'ADMIN' || opportunity.createdById !== verifier.id;
}

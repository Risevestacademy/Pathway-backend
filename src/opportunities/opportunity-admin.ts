import { HttpStatus } from '@nestjs/common';
import {
  OpportunityVerification,
  type Prisma,
} from '../generated/prisma/client';
import { DomainException } from '../common';
import type {
  AdminOpportunityDto,
  AdminOpportunityListItemDto,
  CreateOpportunityDto,
  GetAdminOpportunitiesQueryDto,
  OpportunityVerifierDto,
  UpdateOpportunityDto,
} from './dto/admin-opportunity.dto';
import {
  CLOSING_SOON_THRESHOLD_MS,
  deriveStatus,
  type OpportunityCompletenessInput,
  type OpportunityStatus,
} from './opportunities.rules';

const DAY_MS = 24 * 60 * 60 * 1000;

export type AdminOpportunityFilter = Pick<
  GetAdminOpportunitiesQueryDto,
  'verification' | 'type' | 'status' | 'lastCheckedOlderThanDays'
>;

/**
 * The deadline condition for each derived status, mirroring deriveStatus:
 * no deadline is ROLLING, a deadline at or before now is CLOSED, one within
 * seven days (inclusive) is CLOSING_SOON, and anything later is OPEN.
 */
export const buildStatusWhere = (
  status: OpportunityStatus,
  now: Date,
): Prisma.OpportunityWhereInput => {
  const closingSoonEdge = new Date(now.getTime() + CLOSING_SOON_THRESHOLD_MS);

  switch (status) {
    case 'ROLLING':
      return { deadline: null };
    case 'CLOSED':
      return { deadline: { lte: now } };
    case 'CLOSING_SOON':
      return { deadline: { gt: now, lte: closingSoonEdge } };
    case 'OPEN':
      return { deadline: { gt: closingSoonEdge } };
  }
};

export const buildAdminOpportunityWhere = (
  filter: AdminOpportunityFilter,
  now: Date,
): Prisma.OpportunityWhereInput => ({
  ...(filter.verification && { verification: filter.verification }),
  ...(filter.type && { type: filter.type }),
  ...(filter.status && buildStatusWhere(filter.status, now)),
  ...(filter.lastCheckedOlderThanDays !== undefined && {
    OR: [
      { lastCheckedAt: null },
      {
        lastCheckedAt: {
          lt: new Date(
            now.getTime() - filter.lastCheckedOlderThanDays * DAY_MS,
          ),
        },
      },
    ],
  }),
});

// Newest first, id for a stable page order
export const ADMIN_OPPORTUNITY_ORDER_BY: Prisma.OpportunityOrderByWithRelationInput[] =
  [{ createdAt: 'desc' }, { id: 'asc' }];

export const ADMIN_OPPORTUNITY_LIST_SELECT = {
  id: true,
  title: true,
  type: true,
  organisation: true,
  location: true,
  deadline: true,
  deadlineUnknown: true,
  verification: true,
  verifiedAt: true,
  lastCheckedAt: true,
  createdById: true,
  createdAt: true,
  verifiedBy: {
    select: {
      id: true,
      profile: {
        select: { fullName: true, firstName: true, lastName: true },
      },
    },
  },
} satisfies Prisma.OpportunitySelect;

export const ADMIN_OPPORTUNITY_SELECT = {
  ...ADMIN_OPPORTUNITY_LIST_SELECT,
  description: true,
  responsibilities: true,
  audience: true,
  pay: true,
  duration: true,
  startDate: true,
  applyUrl: true,
  isPrivateOrg: true,
  updatedAt: true,
  careers: {
    select: { career: { select: { id: true, title: true } } },
    orderBy: { career: { title: 'asc' } },
  },
} satisfies Prisma.OpportunitySelect;

export type AdminOpportunityListRow = Prisma.OpportunityGetPayload<{
  select: typeof ADMIN_OPPORTUNITY_LIST_SELECT;
}>;

export type AdminOpportunityRow = Prisma.OpportunityGetPayload<{
  select: typeof ADMIN_OPPORTUNITY_SELECT;
}>;

const toVerifier = (
  user: AdminOpportunityListRow['verifiedBy'],
): OpportunityVerifierDto | null => {
  if (!user) return null;

  const { fullName, firstName, lastName } = user.profile ?? {};
  const name =
    fullName?.trim() ||
    [firstName, lastName].filter(Boolean).join(' ').trim() ||
    null;

  return { id: user.id, name };
};

export const toAdminOpportunityListItem = (
  row: AdminOpportunityListRow,
  now: Date,
): AdminOpportunityListItemDto => ({
  id: row.id,
  title: row.title,
  type: row.type,
  organisation: row.organisation,
  location: row.location,
  status: deriveStatus(row, now),
  deadline: row.deadline,
  deadlineUnknown: row.deadlineUnknown,
  verification: row.verification,
  verifier: toVerifier(row.verifiedBy),
  verifiedAt: row.verifiedAt,
  lastCheckedAt: row.lastCheckedAt,
  createdById: row.createdById,
  createdAt: row.createdAt,
});

export const toAdminOpportunity = (
  row: AdminOpportunityRow,
  now: Date,
): AdminOpportunityDto => ({
  ...toAdminOpportunityListItem(row, now),
  description: row.description,
  responsibilities: row.responsibilities,
  audience: row.audience,
  pay: row.pay,
  duration: row.duration,
  startDate: row.startDate,
  applyUrl: row.applyUrl,
  isPrivateOrg: row.isPrivateOrg,
  careers: row.careers.map(({ career }) => career),
  updatedAt: row.updatedAt,
});

/**
 * The data for a new listing, built field by field. Nothing is spread from the
 * request, so a client can never set the creator or the verification fields.
 */
export const toCreateData = (
  dto: CreateOpportunityDto,
  userId: string,
): Prisma.OpportunityUncheckedCreateInput => ({
  title: dto.title,
  type: dto.type,
  organisation: dto.organisation,
  isPrivateOrg: dto.isPrivateOrg,
  location: dto.location,
  description: dto.description,
  responsibilities: dto.responsibilities,
  audience: dto.audience,
  pay: dto.pay,
  duration: dto.duration,
  startDate: dto.startDate,
  applyUrl: dto.applyUrl,
  deadline: dto.deadline,
  deadlineUnknown: dto.deadlineUnknown,
  verification: OpportunityVerification.DRAFT,
  createdById: userId,
  careers: {
    create: (dto.careerIds ?? []).map((careerId) => ({ careerId })),
  },
});

const EDITABLE_FIELDS = [
  'title',
  'type',
  'organisation',
  'isPrivateOrg',
  'location',
  'description',
  'responsibilities',
  'audience',
  'pay',
  'duration',
  'startDate',
  'applyUrl',
  'deadline',
  'deadlineUnknown',
] as const;

const NULLABLE_FIELDS: ReadonlySet<string> = new Set([
  'pay',
  'duration',
  'startDate',
  'deadline',
]);

/**
 * The fields an edit may change. Only these keys are copied, so verification
 * and the creator can never be written through an edit. A field that is not
 * sent is left alone; null clears only the fields that allow it.
 */
export const toUpdateData = (
  dto: UpdateOpportunityDto,
): Prisma.OpportunityUncheckedUpdateInput => {
  const data: Prisma.OpportunityUncheckedUpdateInput = {};

  for (const field of EDITABLE_FIELDS) {
    const value = dto[field];

    if (value === undefined) continue;

    if (value === null && !NULLABLE_FIELDS.has(field)) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${field} cannot be null`,
      );
    }

    Object.assign(data, { [field]: value });
  }

  return data;
};

type EditableState = Pick<
  AdminOpportunityRow,
  | 'organisation'
  | 'applyUrl'
  | 'location'
  | 'description'
  | 'audience'
  | 'deadline'
  | 'deadlineUnknown'
>;

/** What the listing would look like after the edit, for the completeness check. */
export const mergeForCompleteness = (
  existing: EditableState,
  dto: UpdateOpportunityDto,
  careerIds: readonly string[],
): OpportunityCompletenessInput => ({
  organisation: dto.organisation ?? existing.organisation,
  applyUrl: dto.applyUrl ?? existing.applyUrl,
  location: dto.location ?? existing.location,
  description: dto.description ?? existing.description,
  audience: dto.audience ?? existing.audience,
  careerIds,
  deadline: dto.deadline !== undefined ? dto.deadline : existing.deadline,
  deadlineUnknown: dto.deadlineUnknown ?? existing.deadlineUnknown,
});

import { DomainException } from '../common';
import {
  OpportunityType,
  OpportunityVerification,
} from '../generated/prisma/client';
import type {
  CreateOpportunityDto,
  UpdateOpportunityDto,
} from './dto/admin-opportunity.dto';
import { deriveStatus, type OpportunityStatus } from './opportunities.rules';
import {
  ADMIN_OPPORTUNITY_ORDER_BY,
  buildAdminOpportunityWhere,
  buildStatusWhere,
  mergeForCompleteness,
  toAdminOpportunity,
  toAdminOpportunityListItem,
  toCreateData,
  toUpdateData,
  type AdminOpportunityRow,
} from './opportunity-admin';

const now = new Date('2026-11-04T12:00:00.000Z');
const dayMs = 24 * 60 * 60 * 1000;
const minuteMs = 60 * 1000;

describe('buildStatusWhere', () => {
  type DeadlineCondition = null | { gt?: Date; lte?: Date };

  // Evaluates the deadline condition the way the database would: a null
  // deadline never matches a range.
  const matches = (condition: DeadlineCondition, deadline: Date | null) => {
    if (condition === null) return deadline === null;
    if (deadline === null) return false;
    if (condition.gt && !(deadline > condition.gt)) return false;
    if (condition.lte && !(deadline <= condition.lte)) return false;
    return true;
  };

  const deadlines: (Date | null)[] = [
    null,
    new Date(now.getTime() - dayMs),
    new Date(now.getTime() - minuteMs),
    now,
    new Date(now.getTime() + minuteMs),
    new Date(now.getTime() + 7 * dayMs - minuteMs),
    new Date(now.getTime() + 7 * dayMs),
    new Date(now.getTime() + 7 * dayMs + minuteMs),
    new Date(now.getTime() + 8 * dayMs),
    new Date(now.getTime() + 365 * dayMs),
  ];

  it.each<OpportunityStatus>(['OPEN', 'CLOSING_SOON', 'CLOSED', 'ROLLING'])(
    'selects exactly the listings that deriveStatus labels %s',
    (status) => {
      const { deadline } = buildStatusWhere(status, now) as {
        deadline: DeadlineCondition;
      };

      for (const date of deadlines) {
        const derived = deriveStatus(
          {
            verification: OpportunityVerification.VERIFIED,
            deadline: date,
            deadlineUnknown: date === null,
          },
          now,
        );

        expect(matches(deadline, date)).toBe(derived === status);
      }
    },
  );

  it('puts a deadline exactly seven days out in CLOSING_SOON, not OPEN', () => {
    const edge = new Date(now.getTime() + 7 * dayMs);

    expect(buildStatusWhere('CLOSING_SOON', now)).toEqual({
      deadline: { gt: now, lte: edge },
    });
    expect(buildStatusWhere('OPEN', now)).toEqual({ deadline: { gt: edge } });
  });
});

describe('buildAdminOpportunityWhere', () => {
  it('has no conditions when no filter is given, so every state is listed', () => {
    expect(buildAdminOpportunityWhere({}, now)).toEqual({});
  });

  it('filters by verification and type', () => {
    expect(
      buildAdminOpportunityWhere(
        {
          verification: OpportunityVerification.DRAFT,
          type: OpportunityType.JOB,
        },
        now,
      ),
    ).toEqual({
      verification: OpportunityVerification.DRAFT,
      type: OpportunityType.JOB,
    });
  });

  it('filters by derived status', () => {
    expect(buildAdminOpportunityWhere({ status: 'ROLLING' }, now)).toEqual({
      deadline: null,
    });
  });

  it('treats a listing that was never checked as older than any number of days', () => {
    expect(
      buildAdminOpportunityWhere({ lastCheckedOlderThanDays: 30 }, now),
    ).toEqual({
      OR: [
        { lastCheckedAt: null },
        { lastCheckedAt: { lt: new Date(now.getTime() - 30 * dayMs) } },
      ],
    });
  });

  it('accepts 0 days, which means every listing not checked just now', () => {
    expect(
      buildAdminOpportunityWhere({ lastCheckedOlderThanDays: 0 }, now),
    ).toHaveProperty('OR');
  });

  it('combines every filter', () => {
    expect(
      buildAdminOpportunityWhere(
        {
          verification: OpportunityVerification.VERIFIED,
          type: OpportunityType.INTERNSHIP,
          status: 'CLOSED',
          lastCheckedOlderThanDays: 7,
        },
        now,
      ),
    ).toMatchObject({
      verification: OpportunityVerification.VERIFIED,
      type: OpportunityType.INTERNSHIP,
      deadline: { lte: now },
      OR: expect.any(Array),
    });
  });
});

describe('ADMIN_OPPORTUNITY_ORDER_BY', () => {
  it('lists the newest first, then by id', () => {
    expect(ADMIN_OPPORTUNITY_ORDER_BY).toEqual([
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
  });
});

describe('toCreateData', () => {
  const dto: CreateOpportunityDto = {
    title: 'Intern',
    type: OpportunityType.INTERNSHIP,
    organisation: 'Org',
    location: 'Remote',
    description: 'Description.',
    applyUrl: 'https://example.com/apply',
    careerIds: ['career-1', 'career-2'],
  };

  it('creates a DRAFT with the caller as creator and the careers linked', () => {
    expect(toCreateData(dto, 'user-1')).toMatchObject({
      verification: OpportunityVerification.DRAFT,
      createdById: 'user-1',
      careers: {
        create: [{ careerId: 'career-1' }, { careerId: 'career-2' }],
      },
    });
  });

  it('ignores a creator or verification fields supplied by the client', () => {
    const hostile = {
      ...dto,
      createdById: 'attacker',
      verification: OpportunityVerification.VERIFIED,
      verifiedById: 'attacker',
      verifiedAt: new Date(),
      lastCheckedAt: new Date(),
    } as unknown as CreateOpportunityDto;

    const data = toCreateData(hostile, 'user-1');

    expect(data.createdById).toBe('user-1');
    expect(data.verification).toBe(OpportunityVerification.DRAFT);
    expect(data).not.toHaveProperty('verifiedById');
    expect(data).not.toHaveProperty('verifiedAt');
    expect(data).not.toHaveProperty('lastCheckedAt');
  });

  it('links no careers when none are sent', () => {
    const { careerIds, ...withoutCareers } = dto;
    void careerIds;

    expect(toCreateData(withoutCareers, 'user-1').careers).toEqual({
      create: [],
    });
  });
});

describe('toUpdateData', () => {
  it('copies only the fields that were sent', () => {
    expect(toUpdateData({ title: 'New', location: 'Abuja' })).toEqual({
      title: 'New',
      location: 'Abuja',
    });
  });

  it('copies nothing from an empty edit', () => {
    expect(toUpdateData({})).toEqual({});
  });

  it('never copies verification, the creator or the careers', () => {
    const hostile = {
      title: 'New',
      verification: OpportunityVerification.WITHDRAWN,
      createdById: 'attacker',
      verifiedById: 'attacker',
      careerIds: ['career-1'],
    } as unknown as UpdateOpportunityDto;

    expect(toUpdateData(hostile)).toEqual({ title: 'New' });
  });

  it('lets an edit clear the optional fields with null', () => {
    expect(
      toUpdateData({
        deadline: null,
        pay: null,
        duration: null,
        startDate: null,
      }),
    ).toEqual({ deadline: null, pay: null, duration: null, startDate: null });
  });

  it.each(['title', 'organisation', 'location', 'description', 'applyUrl'])(
    'rejects null for %s, which cannot be empty',
    (field) => {
      expect(() =>
        toUpdateData({ [field]: null } as unknown as UpdateOpportunityDto),
      ).toThrow(DomainException);
    },
  );
});

describe('mergeForCompleteness', () => {
  const existing = {
    organisation: 'Org',
    applyUrl: 'https://example.com/apply',
    location: 'Remote',
    description: 'Description.',
    audience: ['Students'],
    deadline: new Date('2027-01-31T00:00:00.000Z'),
    deadlineUnknown: false,
  };

  it('keeps the stored values for fields that were not sent', () => {
    expect(mergeForCompleteness(existing, {}, ['career-1'])).toEqual({
      ...existing,
      careerIds: ['career-1'],
    });
  });

  it('uses the sent values over the stored ones', () => {
    expect(
      mergeForCompleteness(
        existing,
        {
          location: 'Lagos',
          audience: [],
          deadline: null,
          deadlineUnknown: true,
        },
        [],
      ),
    ).toMatchObject({
      location: 'Lagos',
      audience: [],
      deadline: null,
      deadlineUnknown: true,
      careerIds: [],
    });
  });
});

describe('admin mappers', () => {
  const row: AdminOpportunityRow = {
    id: 'opp-1',
    title: 'Intern',
    type: OpportunityType.INTERNSHIP,
    organisation: 'Org',
    location: 'Remote',
    deadline: new Date('2026-11-09T12:00:00.000Z'),
    deadlineUnknown: false,
    verification: OpportunityVerification.VERIFIED,
    verifiedAt: new Date('2026-11-01T00:00:00.000Z'),
    lastCheckedAt: new Date('2026-11-02T00:00:00.000Z'),
    createdById: 'user-1',
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    verifiedBy: {
      id: 'user-2',
      profile: { fullName: null, firstName: 'Ada', lastName: 'Obi' },
    },
    description: 'Description.',
    responsibilities: ['Build'],
    audience: ['Students'],
    pay: null,
    duration: null,
    startDate: null,
    applyUrl: 'https://example.com/apply',
    isPrivateOrg: false,
    updatedAt: new Date('2026-11-03T00:00:00.000Z'),
    careers: [{ career: { id: 'career-1', title: 'Backend Engineer' } }],
  };

  it('shows the derived status whatever the verification state', () => {
    expect(toAdminOpportunityListItem(row, now).status).toBe('CLOSING_SOON');
    expect(
      toAdminOpportunityListItem(
        { ...row, verification: OpportunityVerification.DRAFT },
        now,
      ).status,
    ).toBe('CLOSING_SOON');
    expect(
      toAdminOpportunityListItem(
        { ...row, deadline: null, deadlineUnknown: true },
        now,
      ).status,
    ).toBe('ROLLING');
  });

  it('returns the verification, verifier, verified time and last-checked time', () => {
    expect(toAdminOpportunityListItem(row, now)).toMatchObject({
      verification: OpportunityVerification.VERIFIED,
      verifier: { id: 'user-2', name: 'Ada Obi' },
      verifiedAt: row.verifiedAt,
      lastCheckedAt: row.lastCheckedAt,
      createdById: 'user-1',
    });
  });

  it('prefers the full name for the verifier and tolerates a missing profile', () => {
    expect(
      toAdminOpportunityListItem(
        {
          ...row,
          verifiedBy: {
            id: 'user-2',
            profile: { fullName: 'Ada O.', firstName: 'Ada', lastName: 'Obi' },
          },
        },
        now,
      ).verifier,
    ).toEqual({ id: 'user-2', name: 'Ada O.' });
    expect(
      toAdminOpportunityListItem(
        { ...row, verifiedBy: { id: 'user-2', profile: null } },
        now,
      ).verifier,
    ).toEqual({ id: 'user-2', name: null });
  });

  it('has no verifier for a listing nobody has verified', () => {
    expect(
      toAdminOpportunityListItem({ ...row, verifiedBy: null }, now).verifier,
    ).toBeNull();
  });

  it('adds the full fields and flattens the careers on a single listing', () => {
    expect(toAdminOpportunity(row, now)).toMatchObject({
      description: 'Description.',
      applyUrl: 'https://example.com/apply',
      careers: [{ id: 'career-1', title: 'Backend Engineer' }],
    });
  });
});

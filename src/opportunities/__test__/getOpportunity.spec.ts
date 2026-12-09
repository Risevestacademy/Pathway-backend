import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { HttpStatus, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  OpportunityType,
  OpportunityVerification,
} from '../../generated/prisma/client';
import { PrismaService } from '../../prisma';
import { AdminOpportunitiesService } from '../admin-opportunities.service';
import {
  ADMIN_OPPORTUNITY_SELECT,
  type AdminOpportunityRow,
} from '../opportunity-admin';

const OPPORTUNITY_ID = '5f0c2a7e-1b3d-4c8a-9e6f-2d4b6a8c0e1f';

const row = (
  overrides: Partial<AdminOpportunityRow> = {},
): AdminOpportunityRow => ({
  id: OPPORTUNITY_ID,
  title: 'Backend Intern',
  type: OpportunityType.INTERNSHIP,
  organisation: 'Acme',
  location: 'Lagos',
  deadline: new Date('2099-01-31T00:00:00.000Z'),
  deadlineUnknown: false,
  verification: OpportunityVerification.DRAFT,
  verifiedAt: null,
  lastCheckedAt: null,
  createdById: 'creator-1',
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  verifiedBy: null,
  description: 'Build APIs.',
  responsibilities: ['Write endpoints'],
  audience: ['Students'],
  pay: 'Paid',
  duration: '3 months',
  startDate: new Date('2027-02-01T00:00:00.000Z'),
  applyUrl: 'https://example.com/apply',
  isPrivateOrg: false,
  updatedAt: new Date('2026-12-02T10:00:00.000Z'),
  careers: [
    { career: { id: 'career-1', title: 'Backend Engineer' } },
    { career: { id: 'career-2', title: 'Data Analyst' } },
  ],
  ...overrides,
});

const verifiedBy = {
  id: 'reviewer-1',
  profile: { fullName: null, firstName: 'Grace', lastName: 'Hopper' },
};

describe('AdminOpportunitiesService › getOpportunity', () => {
  let service: AdminOpportunitiesService;

  const tx = {
    opportunityCareer: {
      deleteMany: jest.fn<(args: unknown) => Promise<unknown>>(),
      createMany: jest.fn<(args: unknown) => Promise<unknown>>(),
    },
    opportunity: {
      update: jest.fn<(args: unknown) => Promise<AdminOpportunityRow>>(),
    },
  };
  const prisma = {
    opportunity: {
      findUnique:
        jest.fn<(args: unknown) => Promise<AdminOpportunityRow | null>>(),
      create: jest.fn<(args: unknown) => Promise<AdminOpportunityRow>>(),
    },
    career: {
      findMany: jest.fn<(args: unknown) => Promise<{ id: string }[]>>(),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        AdminOpportunitiesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(AdminOpportunitiesService);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  it('loads a draft in full with the shared select', async () => {
    prisma.opportunity.findUnique.mockResolvedValue(row());

    await expect(service.getOpportunity(OPPORTUNITY_ID)).resolves.toEqual({
      id: OPPORTUNITY_ID,
      title: 'Backend Intern',
      type: OpportunityType.INTERNSHIP,
      organisation: 'Acme',
      location: 'Lagos',
      status: 'OPEN',
      deadline: new Date('2099-01-31T00:00:00.000Z'),
      deadlineUnknown: false,
      verification: OpportunityVerification.DRAFT,
      verifier: null,
      verifiedAt: null,
      lastCheckedAt: null,
      createdById: 'creator-1',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      description: 'Build APIs.',
      responsibilities: ['Write endpoints'],
      audience: ['Students'],
      pay: 'Paid',
      duration: '3 months',
      startDate: new Date('2027-02-01T00:00:00.000Z'),
      applyUrl: 'https://example.com/apply',
      isPrivateOrg: false,
      careers: [
        { id: 'career-1', title: 'Backend Engineer' },
        { id: 'career-2', title: 'Data Analyst' },
      ],
      updatedAt: new Date('2026-12-02T10:00:00.000Z'),
    });
    expect(prisma.opportunity.findUnique).toHaveBeenCalledWith({
      where: { id: OPPORTUNITY_ID },
      select: ADMIN_OPPORTUNITY_SELECT,
    });
  });

  it('loads a verified listing with its verifier', async () => {
    const verifiedAt = new Date('2026-12-03T10:00:00.000Z');
    prisma.opportunity.findUnique.mockResolvedValue(
      row({
        verification: OpportunityVerification.VERIFIED,
        verifiedAt,
        lastCheckedAt: verifiedAt,
        verifiedBy,
      }),
    );

    await expect(service.getOpportunity(OPPORTUNITY_ID)).resolves.toMatchObject(
      {
        verification: OpportunityVerification.VERIFIED,
        verifier: { id: 'reviewer-1', name: 'Grace Hopper' },
        verifiedAt,
        lastCheckedAt: verifiedAt,
        createdById: 'creator-1',
      },
    );
  });

  it('loads a withdrawn listing, keeping its verifier', async () => {
    prisma.opportunity.findUnique.mockResolvedValue(
      row({ verification: OpportunityVerification.WITHDRAWN, verifiedBy }),
    );

    await expect(service.getOpportunity(OPPORTUNITY_ID)).resolves.toMatchObject(
      {
        verification: OpportunityVerification.WITHDRAWN,
        verifier: { id: 'reviewer-1', name: 'Grace Hopper' },
        careers: [
          { id: 'career-1', title: 'Backend Engineer' },
          { id: 'career-2', title: 'Data Analyst' },
        ],
      },
    );
  });

  it('returns 404 OPPORTUNITY_NOT_FOUND for an unknown id', async () => {
    prisma.opportunity.findUnique.mockResolvedValue(null);

    await expect(service.getOpportunity(OPPORTUNITY_ID)).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      code: 'OPPORTUNITY_NOT_FOUND',
    });
  });

  it('matches what create and edit return for the same listing', async () => {
    const listing = row();
    prisma.opportunity.findUnique.mockResolvedValue(listing);
    prisma.opportunity.create.mockResolvedValue(listing);
    prisma.career.findMany.mockResolvedValue([
      { id: 'career-1' },
      { id: 'career-2' },
    ]);
    tx.opportunity.update.mockResolvedValue(listing);

    const created = await service.createOpportunity('creator-1', {
      title: listing.title,
      type: listing.type,
      organisation: listing.organisation,
      location: listing.location,
      description: listing.description,
      applyUrl: listing.applyUrl,
      careerIds: ['career-1', 'career-2'],
    });
    const edited = await service.updateOpportunity('creator-1', listing.id, {
      title: listing.title,
    });
    const loaded = await service.getOpportunity(listing.id);

    expect(loaded).toEqual(created);
    expect(loaded).toEqual(edited);
  });
});

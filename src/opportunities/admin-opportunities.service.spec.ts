import { jest } from '@jest/globals';
import { Logger, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  OpportunityType,
  OpportunityVerification,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma';
import { AdminOpportunitiesService } from './admin-opportunities.service';
import type {
  CreateOpportunityDto,
  GetAdminOpportunitiesQueryDto,
} from './dto/admin-opportunity.dto';

type Fn = (...args: unknown[]) => Promise<unknown>;

const mockFn = () => jest.fn<Fn>();

describe('AdminOpportunitiesService', () => {
  let service: AdminOpportunitiesService;

  const tx = {
    opportunityCareer: { deleteMany: mockFn(), createMany: mockFn() },
    opportunity: { update: mockFn() },
  };
  const prisma = {
    opportunity: {
      create: mockFn(),
      findUnique: mockFn(),
      findMany: mockFn(),
      count: mockFn(),
    },
    career: { findMany: mockFn() },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  let logSpy: ReturnType<typeof jest.spyOn>;

  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'opp-1',
    title: 'Intern',
    type: OpportunityType.INTERNSHIP,
    organisation: 'Org',
    location: 'Remote',
    deadline: new Date('2027-01-31T00:00:00.000Z'),
    deadlineUnknown: false,
    verification: OpportunityVerification.DRAFT,
    verifiedAt: null,
    lastCheckedAt: null,
    createdById: 'user-1',
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    verifiedBy: null,
    description: 'Description.',
    responsibilities: [],
    audience: ['Students'],
    pay: null,
    duration: null,
    startDate: null,
    applyUrl: 'https://example.com/apply',
    isPrivateOrg: false,
    updatedAt: new Date('2026-10-01T00:00:00.000Z'),
    careers: [{ career: { id: 'career-1', title: 'Backend Engineer' } }],
    ...overrides,
  });

  const createDto: CreateOpportunityDto = {
    title: 'Intern',
    type: OpportunityType.INTERNSHIP,
    organisation: 'Org',
    location: 'Remote',
    description: 'Description.',
    applyUrl: 'https://example.com/apply',
    careerIds: ['career-1'],
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminOpportunitiesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(AdminOpportunitiesService);
    // Spy after the module is built, so Nest's own startup logs are not counted
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    prisma.career.findMany.mockResolvedValue([{ id: 'career-1' }]);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  describe('listOpportunities', () => {
    it('lists every verification state, newest first, with the filtered total', async () => {
      prisma.opportunity.findMany.mockResolvedValue([row()]);
      prisma.opportunity.count.mockResolvedValue(41);
      const query = { page: 3, limit: 10 } as GetAdminOpportunitiesQueryDto;

      const result = await service.listOpportunities(query);

      expect(prisma.opportunity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 20,
          take: 10,
        }),
      );
      expect(result).toMatchObject({ total: 41, page: 3, limit: 10 });
      expect(result.items).toHaveLength(1);
    });

    it('counts with the same filter as the page', async () => {
      prisma.opportunity.findMany.mockResolvedValue([]);
      prisma.opportunity.count.mockResolvedValue(0);

      await service.listOpportunities({
        page: 1,
        limit: 20,
        verification: OpportunityVerification.DRAFT,
      } as GetAdminOpportunitiesQueryDto);

      expect(prisma.opportunity.count).toHaveBeenCalledWith({
        where: { verification: OpportunityVerification.DRAFT },
      });
    });
  });

  describe('createOpportunity', () => {
    it('creates a DRAFT with the caller as creator', async () => {
      prisma.opportunity.create.mockResolvedValue(row());

      const result = await service.createOpportunity('user-1', createDto);

      expect(prisma.opportunity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            verification: OpportunityVerification.DRAFT,
            createdById: 'user-1',
          }),
        }),
      );
      expect(result).toMatchObject({
        id: 'opp-1',
        verification: OpportunityVerification.DRAFT,
        createdById: 'user-1',
      });
    });

    it('ignores a createdById sent by the client', async () => {
      prisma.opportunity.create.mockResolvedValue(row());

      await service.createOpportunity('user-1', {
        ...createDto,
        createdById: 'someone-else',
        verification: OpportunityVerification.VERIFIED,
      } as unknown as CreateOpportunityDto);

      expect(prisma.opportunity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            verification: OpportunityVerification.DRAFT,
            createdById: 'user-1',
          }),
        }),
      );
    });

    it('rejects a listing with both a deadline and deadlineUnknown', async () => {
      await expect(
        service.createOpportunity('user-1', {
          ...createDto,
          deadline: new Date('2027-01-31T00:00:00.000Z'),
          deadlineUnknown: true,
        }),
      ).rejects.toMatchObject({ code: 'DEADLINE_AND_UNKNOWN' });

      expect(prisma.opportunity.create).not.toHaveBeenCalled();
    });

    it('allows a draft with neither a deadline nor deadlineUnknown', async () => {
      prisma.opportunity.create.mockResolvedValue(row({ deadline: null }));

      await expect(
        service.createOpportunity('user-1', createDto),
      ).resolves.toBeDefined();
    });

    it('rejects a career that does not exist', async () => {
      prisma.career.findMany.mockResolvedValue([]);

      await expect(
        service.createOpportunity('user-1', createDto),
      ).rejects.toMatchObject({
        code: 'CAREER_NOT_FOUND',
        details: { careerIds: ['career-1'] },
      });

      expect(prisma.opportunity.create).not.toHaveBeenCalled();
    });

    it('logs the listing id and the caller, never the field values', async () => {
      prisma.opportunity.create.mockResolvedValue(row());

      await service.createOpportunity('user-1', createDto);

      expect(logSpy).toHaveBeenCalledWith(
        { opportunityId: 'opp-1', userId: 'user-1' },
        'Opportunity created',
      );
    });
  });

  describe('updateOpportunity', () => {
    const verified = (overrides: Record<string, unknown> = {}) =>
      row({
        verification: OpportunityVerification.VERIFIED,
        verifiedAt: new Date('2026-11-01T00:00:00.000Z'),
        ...overrides,
      });

    it('returns 404 for an unknown listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(null);

      await expect(
        service.updateOpportunity('user-1', 'opp-1', { title: 'New' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('edits the fields and leaves verification alone', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      tx.opportunity.update.mockResolvedValue(verified({ title: 'New' }));

      const result = await service.updateOpportunity('user-1', 'opp-1', {
        title: 'New',
      });

      const call = tx.opportunity.update.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(call.data).toEqual({ title: 'New' });
      expect(call.data).not.toHaveProperty('verification');
      expect(result).toMatchObject({
        title: 'New',
        verification: OpportunityVerification.VERIFIED,
      });
    });

    it('ignores a verification sent in the body', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      tx.opportunity.update.mockResolvedValue(verified());

      await service.updateOpportunity('user-1', 'opp-1', {
        title: 'New',
        verification: OpportunityVerification.WITHDRAWN,
      } as never);

      const call = tx.opportunity.update.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(call.data).toEqual({ title: 'New' });
    });

    it('rejects an edit that removes the last career of a verified listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());

      await expect(
        service.updateOpportunity('user-1', 'opp-1', { careerIds: [] }),
      ).rejects.toMatchObject({
        code: 'OPPORTUNITY_INCOMPLETE',
        details: {
          problems: [expect.objectContaining({ code: 'MISSING_CAREER_LINK' })],
        },
      });

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an edit that blanks a required field of a verified listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());

      await expect(
        service.updateOpportunity('user-1', 'opp-1', { location: '' }),
      ).rejects.toMatchObject({
        code: 'OPPORTUNITY_INCOMPLETE',
        details: {
          problems: [expect.objectContaining({ code: 'MISSING_LOCATION' })],
        },
      });
    });

    it('rejects an edit that leaves a verified listing without a deadline', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());

      await expect(
        service.updateOpportunity('user-1', 'opp-1', { deadline: null }),
      ).rejects.toMatchObject({
        code: 'OPPORTUNITY_INCOMPLETE',
        details: {
          problems: [expect.objectContaining({ code: 'DEADLINE_REQUIRED' })],
        },
      });
    });

    it('lets a verified listing switch to rolling in one edit', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      tx.opportunity.update.mockResolvedValue(
        verified({ deadline: null, deadlineUnknown: true }),
      );

      await expect(
        service.updateOpportunity('user-1', 'opp-1', {
          deadline: null,
          deadlineUnknown: true,
        }),
      ).resolves.toMatchObject({ status: 'ROLLING' });
    });

    it('rejects setting a deadline on a rolling listing without clearing deadlineUnknown', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        verified({ deadline: null, deadlineUnknown: true }),
      );

      await expect(
        service.updateOpportunity('user-1', 'opp-1', {
          deadline: new Date('2027-03-01T00:00:00.000Z'),
        }),
      ).rejects.toMatchObject({ code: 'DEADLINE_AND_UNKNOWN' });
    });

    it('lets a draft be edited into an incomplete state', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(row());
      tx.opportunity.update.mockResolvedValue(row({ audience: [] }));

      await expect(
        service.updateOpportunity('user-1', 'opp-1', {
          audience: [],
          careerIds: [],
        }),
      ).resolves.toBeDefined();
    });

    it('replaces the career set when careerIds is sent', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      prisma.career.findMany.mockResolvedValue([
        { id: 'career-2' },
        { id: 'career-3' },
      ]);
      tx.opportunity.update.mockResolvedValue(verified());

      await service.updateOpportunity('user-1', 'opp-1', {
        careerIds: ['career-2', 'career-3'],
      });

      expect(tx.opportunityCareer.deleteMany).toHaveBeenCalledWith({
        where: { opportunityId: 'opp-1' },
      });
      expect(tx.opportunityCareer.createMany).toHaveBeenCalledWith({
        data: [
          { opportunityId: 'opp-1', careerId: 'career-2' },
          { opportunityId: 'opp-1', careerId: 'career-3' },
        ],
      });
    });

    it('leaves the careers alone when careerIds is not sent', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      tx.opportunity.update.mockResolvedValue(verified());

      await service.updateOpportunity('user-1', 'opp-1', { title: 'New' });

      expect(tx.opportunityCareer.deleteMany).not.toHaveBeenCalled();
      expect(tx.opportunityCareer.createMany).not.toHaveBeenCalled();
    });

    it('rejects a career that does not exist, before writing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      prisma.career.findMany.mockResolvedValue([]);

      await expect(
        service.updateOpportunity('user-1', 'opp-1', {
          careerIds: ['career-9'],
        }),
      ).rejects.toMatchObject({ code: 'CAREER_NOT_FOUND' });

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not write or log for an empty edit', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());

      await expect(
        service.updateOpportunity('user-1', 'opp-1', {}),
      ).resolves.toMatchObject({ id: 'opp-1' });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('logs the listing id and the caller, never the field values', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(verified());
      tx.opportunity.update.mockResolvedValue(verified({ title: 'Secret' }));

      await service.updateOpportunity('user-1', 'opp-1', { title: 'Secret' });

      expect(logSpy).toHaveBeenCalledWith(
        { opportunityId: 'opp-1', userId: 'user-1' },
        'Opportunity edited',
      );
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain('Secret');
    });
  });
});

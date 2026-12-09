import { jest } from '@jest/globals';
import { Logger, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { type AuthenticatedUser, DomainException } from '../common';
import { OpportunityVerification, Role } from '../generated/prisma/client';
import { PrismaService } from '../prisma';
import type { UpdateOpportunityStatusDto } from './dto/update-opportunity-status.dto';
import { OPPORTUNITY_STATUS_SELECT } from './opportunity-status';
import { OpportunityStatusService } from './opportunity-status.service';

const { DRAFT, VERIFIED, WITHDRAWN } = OpportunityVerification;

type Fn = (...args: unknown[]) => Promise<unknown>;

const mockFn = () => jest.fn<Fn>();

describe('OpportunityStatusService', () => {
  let service: OpportunityStatusService;
  let logSpy: ReturnType<typeof jest.spyOn>;

  const prisma = {
    opportunity: {
      findUnique: mockFn(),
      findUniqueOrThrow: mockFn(),
      updateMany: mockFn(),
    },
  };

  const now = new Date('2026-12-04T12:00:00.000Z');
  const updatedAt = new Date('2026-12-01T09:00:00.000Z');
  const reviewer: AuthenticatedUser = {
    id: 'reviewer-1',
    email: 'reviewer@test.com',
    role: Role.REVIEWER,
  };
  const admin: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@test.com',
    role: Role.ADMIN,
  };
  const opportunityId = 'opp-1';

  const row = (overrides: Record<string, unknown> = {}) => ({
    id: opportunityId,
    verification: DRAFT,
    verifiedById: null,
    verifiedAt: null,
    lastCheckedAt: null,
    createdById: 'editor-1',
    updatedAt,
    organisation: 'Org',
    applyUrl: 'https://example.com/apply',
    location: 'Remote',
    description: 'Description.',
    audience: ['Students'],
    deadline: new Date('2027-01-31T00:00:00.000Z'),
    deadlineUnknown: false,
    careers: [{ careerId: 'career-1' }],
    ...overrides,
  });

  const update = (
    dto: UpdateOpportunityStatusDto,
    user: AuthenticatedUser = reviewer,
  ) => service.updateStatus(user, opportunityId, dto);

  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return error as DomainException;
    }
    throw new Error('Expected the call to fail');
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpportunityStatusService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(OpportunityStatusService);
    // Spy after the module is built, so Nest's own startup logs are not counted
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    prisma.opportunity.findUnique.mockResolvedValue(row());
    prisma.opportunity.updateMany.mockResolvedValue({ count: 1 });
    prisma.opportunity.findUniqueOrThrow.mockResolvedValue(
      row({
        verification: VERIFIED,
        verifiedById: reviewer.id,
        verifiedAt: now,
      }),
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    logSpy.mockRestore();
  });

  describe('allowed moves', () => {
    it('verifies a complete draft and records the caller and the time', async () => {
      const result = await update({ verification: VERIFIED });

      expect(prisma.opportunity.findUnique).toHaveBeenCalledWith({
        where: { id: opportunityId },
        select: OPPORTUNITY_STATUS_SELECT,
      });
      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith({
        where: { id: opportunityId, verification: DRAFT, updatedAt },
        data: {
          verification: VERIFIED,
          verifiedById: reviewer.id,
          verifiedAt: now,
        },
      });
      expect(result).toEqual({
        id: opportunityId,
        verification: VERIFIED,
        verifiedById: reviewer.id,
        verifiedAt: now,
        lastCheckedAt: null,
      });
      expect(result).not.toHaveProperty('createdById');
    });

    it('withdraws a verified listing and changes nothing else', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({
          verification: VERIFIED,
          verifiedById: 'someone',
          createdById: reviewer.id,
        }),
      );

      await update({ verification: WITHDRAWN });

      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith({
        where: { id: opportunityId, verification: VERIFIED, updatedAt },
        data: { verification: WITHDRAWN },
      });
    });

    it('reinstates a withdrawn listing with the new verifier and time', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: WITHDRAWN, verifiedById: 'old-reviewer' }),
      );

      await update({ verification: VERIFIED });

      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith({
        where: { id: opportunityId, verification: WITHDRAWN, updatedAt },
        data: {
          verification: VERIFIED,
          verifiedById: reviewer.id,
          verifiedAt: now,
        },
      });
    });

    it('verifies a rolling listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ deadline: null, deadlineUnknown: true }),
      );

      await update({ verification: VERIFIED });

      expect(prisma.opportunity.updateMany).toHaveBeenCalled();
    });
  });

  describe('refused moves', () => {
    it.each<[string, OpportunityVerification, OpportunityVerification]>([
      ['DRAFT to WITHDRAWN', DRAFT, WITHDRAWN],
      ['DRAFT to DRAFT', DRAFT, DRAFT],
      ['VERIFIED to DRAFT', VERIFIED, DRAFT],
      ['VERIFIED to VERIFIED', VERIFIED, VERIFIED],
      ['WITHDRAWN to DRAFT', WITHDRAWN, DRAFT],
      ['WITHDRAWN to WITHDRAWN', WITHDRAWN, WITHDRAWN],
    ])(
      'refuses %s with 409 INVALID_VERIFICATION_TRANSITION',
      async (_label, from, to) => {
        prisma.opportunity.findUnique.mockResolvedValue(
          row({ verification: from, createdById: reviewer.id }),
        );

        const error = await failure(update({ verification: to }));

        expect(error).toBeInstanceOf(DomainException);
        expect(error.getStatus()).toBe(409);
        expect(error.code).toBe('INVALID_VERIFICATION_TRANSITION');
        expect(error.details).toEqual({ from, to });
        expect(prisma.opportunity.updateMany).not.toHaveBeenCalled();
        expect(logSpy).not.toHaveBeenCalled();
      },
    );

    it('refuses a refused move even when a check is sent with it', async () => {
      const error = await failure(
        update({ verification: WITHDRAWN, markChecked: true }),
      );

      expect(error.code).toBe('INVALID_VERIFICATION_TRANSITION');
      expect(prisma.opportunity.updateMany).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(null);

      await expect(update({ verification: VERIFIED })).rejects.toThrow(
        new NotFoundException('Opportunity not found'),
      );
    });

    it('returns 400 EMPTY_STATUS_UPDATE when nothing is sent', async () => {
      for (const dto of [{}, { markChecked: false }]) {
        const error = await failure(update(dto));

        expect(error.getStatus()).toBe(400);
        expect(error.code).toBe('EMPTY_STATUS_UPDATE');
      }
      expect(prisma.opportunity.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('creator rule', () => {
    it('blocks a reviewer from verifying their own listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ createdById: reviewer.id }),
      );

      const error = await failure(update({ verification: VERIFIED }));

      expect(error.getStatus()).toBe(403);
      expect(error.code).toBe('CREATOR_CANNOT_VERIFY');
      expect(prisma.opportunity.updateMany).not.toHaveBeenCalled();
    });

    it('blocks the creator from reinstating their own withdrawn listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: WITHDRAWN, createdById: reviewer.id }),
      );

      const error = await failure(update({ verification: VERIFIED }));

      expect(error.code).toBe('CREATOR_CANNOT_VERIFY');
    });

    it('lets an ADMIN verify a listing they created', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ createdById: admin.id }),
      );

      await update({ verification: VERIFIED }, admin);

      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ verifiedById: admin.id }),
        }),
      );
    });

    it('lets a reviewer verify a listing with no recorded creator', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ createdById: null }),
      );

      await update({ verification: VERIFIED });

      expect(prisma.opportunity.updateMany).toHaveBeenCalled();
    });

    it('does not apply when withdrawing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: VERIFIED, createdById: reviewer.id }),
      );

      await update({ verification: WITHDRAWN });

      expect(prisma.opportunity.updateMany).toHaveBeenCalled();
    });
  });

  describe('completeness', () => {
    it('refuses to verify an incomplete draft and lists every problem', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ location: '  ', audience: [], careers: [] }),
      );

      const error = await failure(update({ verification: VERIFIED }));
      const codes = (
        error.details as { problems: { code: string }[] }
      ).problems.map(({ code }) => code);

      expect(error.getStatus()).toBe(400);
      expect(error.code).toBe('OPPORTUNITY_INCOMPLETE');
      expect(codes).toEqual(
        expect.arrayContaining([
          'MISSING_LOCATION',
          'MISSING_AUDIENCE',
          'MISSING_CAREER_LINK',
        ]),
      );
      expect(prisma.opportunity.updateMany).not.toHaveBeenCalled();
    });

    it('refuses to verify with no deadline and deadlineUnknown false', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ deadline: null, deadlineUnknown: false }),
      );

      const error = await failure(update({ verification: VERIFIED }));

      expect(error.code).toBe('OPPORTUNITY_INCOMPLETE');
      expect(
        (error.details as { problems: { code: string }[] }).problems.map(
          ({ code }) => code,
        ),
      ).toContain('DEADLINE_REQUIRED');
    });

    it('refuses to reinstate an incomplete withdrawn listing', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: WITHDRAWN, careers: [] }),
      );

      const error = await failure(update({ verification: VERIFIED }));

      expect(error.code).toBe('OPPORTUNITY_INCOMPLETE');
    });

    it('does not check completeness on a withdrawal', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: VERIFIED, careers: [], createdById: null }),
      );

      await update({ verification: WITHDRAWN });

      expect(prisma.opportunity.updateMany).toHaveBeenCalled();
    });
  });

  describe('markChecked', () => {
    it.each([DRAFT, VERIFIED, WITHDRAWN])(
      'records the check on a %s listing without changing verification',
      async (verification) => {
        prisma.opportunity.findUnique.mockResolvedValue(
          row({ verification, careers: [], createdById: reviewer.id }),
        );

        await update({ markChecked: true });

        expect(prisma.opportunity.updateMany).toHaveBeenCalledWith({
          where: { id: opportunityId },
          data: { lastCheckedAt: now },
        });
      },
    );

    it('does a move and a check in one write', async () => {
      await update({ verification: VERIFIED, markChecked: true });

      expect(prisma.opportunity.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith({
        where: { id: opportunityId, verification: DRAFT, updatedAt },
        data: {
          verification: VERIFIED,
          verifiedById: reviewer.id,
          verifiedAt: now,
          lastCheckedAt: now,
        },
      });
    });
  });

  describe('verifiedById in the body', () => {
    it('is ignored: the verifier is always the caller', async () => {
      const dto = {
        verification: VERIFIED,
        verifiedById: 'someone-else',
        verifiedAt: new Date('2020-01-01T00:00:00.000Z'),
      } as UpdateOpportunityStatusDto;

      await update(dto);

      expect(prisma.opportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            verification: VERIFIED,
            verifiedById: reviewer.id,
            verifiedAt: now,
          },
        }),
      );
    });
  });

  describe('concurrent changes', () => {
    it('returns 409 OPPORTUNITY_CHANGED when the listing moved after it was read', async () => {
      prisma.opportunity.updateMany.mockResolvedValue({ count: 0 });

      const error = await failure(update({ verification: VERIFIED }));

      expect(error.getStatus()).toBe(409);
      expect(error.code).toBe('OPPORTUNITY_CHANGED');
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('returns 404 when a check finds the listing gone', async () => {
      prisma.opportunity.updateMany.mockResolvedValue({ count: 0 });

      await expect(update({ markChecked: true })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('logging', () => {
    it('logs a transition with the ids and states, never the body', async () => {
      await update({ verification: VERIFIED });

      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(
        {
          opportunityId,
          userId: reviewer.id,
          from: DRAFT,
          to: VERIFIED,
        },
        'Opportunity verification changed',
      );
    });

    it('logs a check with the current state as both from and to', async () => {
      prisma.opportunity.findUnique.mockResolvedValue(
        row({ verification: WITHDRAWN }),
      );

      await update({ markChecked: true });

      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(
        {
          opportunityId,
          userId: reviewer.id,
          from: WITHDRAWN,
          to: WITHDRAWN,
        },
        'Opportunity checked',
      );
    });

    it('logs both a transition and a check when both are sent', async () => {
      await update({ verification: VERIFIED, markChecked: true });

      expect(logSpy).toHaveBeenCalledTimes(2);
      expect(logSpy).toHaveBeenCalledWith(
        { opportunityId, userId: reviewer.id, from: DRAFT, to: VERIFIED },
        'Opportunity verification changed',
      );
      expect(logSpy).toHaveBeenCalledWith(
        { opportunityId, userId: reviewer.id, from: VERIFIED, to: VERIFIED },
        'Opportunity checked',
      );
    });
  });
});

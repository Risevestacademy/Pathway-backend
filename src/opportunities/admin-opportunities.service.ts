import {
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DomainException } from '../common';
import { OpportunityVerification } from '../generated/prisma/client';
import { PrismaService } from '../prisma';
import type {
  AdminOpportunityDto,
  CreateOpportunityDto,
  GetAdminOpportunitiesQueryDto,
  PaginatedAdminOpportunitiesDto,
  UpdateOpportunityDto,
} from './dto/admin-opportunity.dto';
import {
  ADMIN_OPPORTUNITY_LIST_SELECT,
  ADMIN_OPPORTUNITY_ORDER_BY,
  ADMIN_OPPORTUNITY_SELECT,
  buildAdminOpportunityWhere,
  mergeForCompleteness,
  toAdminOpportunity,
  toAdminOpportunityListItem,
  toCreateData,
  toUpdateData,
} from './opportunity-admin';
import {
  findCompletenessProblems,
  findDeadlineProblem,
  type OpportunityCompletenessInput,
} from './opportunities.rules';

@Injectable()
export class AdminOpportunitiesService {
  private readonly logger = new Logger(AdminOpportunitiesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async listOpportunities(
    query: GetAdminOpportunitiesQueryDto,
  ): Promise<PaginatedAdminOpportunitiesDto> {
    const now = new Date();
    const where = buildAdminOpportunityWhere(query, now);

    const [rows, total] = await Promise.all([
      this.prisma.opportunity.findMany({
        where,
        orderBy: ADMIN_OPPORTUNITY_ORDER_BY,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: ADMIN_OPPORTUNITY_LIST_SELECT,
      }),
      this.prisma.opportunity.count({ where }),
    ]);

    return {
      items: rows.map((row) => toAdminOpportunityListItem(row, now)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getOpportunity(id: string): Promise<AdminOpportunityDto> {
    const row = await this.prisma.opportunity.findUnique({
      where: { id },
      select: ADMIN_OPPORTUNITY_SELECT,
    });

    if (!row)
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        'OPPORTUNITY_NOT_FOUND',
        'Opportunity not found',
      );

    return toAdminOpportunity(row, new Date());
  }

  async createOpportunity(
    userId: string,
    dto: CreateOpportunityDto,
  ): Promise<AdminOpportunityDto> {
    this.assertDeadlineNotConflicting({
      deadline: dto.deadline ?? null,
      deadlineUnknown: dto.deadlineUnknown ?? false,
    });
    await this.assertCareersExist(dto.careerIds ?? []);

    const row = await this.prisma.opportunity.create({
      data: toCreateData(dto, userId),
      select: ADMIN_OPPORTUNITY_SELECT,
    });

    this.logger.log({ opportunityId: row.id, userId }, 'Opportunity created');

    return toAdminOpportunity(row, new Date());
  }

  async updateOpportunity(
    userId: string,
    id: string,
    dto: UpdateOpportunityDto,
  ): Promise<AdminOpportunityDto> {
    const existing = await this.prisma.opportunity.findUnique({
      where: { id },
      select: ADMIN_OPPORTUNITY_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Opportunity not found');
    }

    const data = toUpdateData(dto);
    const { careerIds } = dto;

    if (Object.keys(data).length === 0 && careerIds === undefined) {
      return toAdminOpportunity(existing, new Date());
    }

    const after = mergeForCompleteness(
      existing,
      dto,
      careerIds ?? existing.careers.map(({ career }) => career.id),
    );

    this.assertDeadlineNotConflicting(after);

    // An edit never changes verification, so a verified listing has to stay
    // complete after it.
    if (existing.verification === OpportunityVerification.VERIFIED) {
      const problems = findCompletenessProblems(after);

      if (problems.length > 0) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          'OPPORTUNITY_INCOMPLETE',
          'This edit would leave a verified listing incomplete',
          { problems },
        );
      }
    }

    if (careerIds !== undefined) {
      await this.assertCareersExist(careerIds);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      if (careerIds !== undefined) {
        await tx.opportunityCareer.deleteMany({
          where: { opportunityId: id },
        });
        await tx.opportunityCareer.createMany({
          data: careerIds.map((careerId) => ({
            opportunityId: id,
            careerId,
          })),
        });
      }

      return tx.opportunity.update({
        where: { id },
        data,
        select: ADMIN_OPPORTUNITY_SELECT,
      });
    });

    this.logger.log({ opportunityId: id, userId }, 'Opportunity edited');

    return toAdminOpportunity(row, new Date());
  }

  // A listing with both a deadline and deadlineUnknown is never valid. A
  // listing with neither is allowed while it is a draft, and completeness
  // blocks it before it can be verified.
  private assertDeadlineNotConflicting(
    listing: Pick<OpportunityCompletenessInput, 'deadline' | 'deadlineUnknown'>,
  ): void {
    const problem = findDeadlineProblem(listing);

    if (problem?.code === 'DEADLINE_AND_UNKNOWN') {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        problem.code,
        problem.message,
      );
    }
  }

  private async assertCareersExist(careerIds: string[]): Promise<void> {
    if (careerIds.length === 0) return;

    const found = await this.prisma.career.findMany({
      where: { id: { in: careerIds } },
      select: { id: true },
    });
    const foundIds = new Set(found.map(({ id }) => id));
    const missing = careerIds.filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'CAREER_NOT_FOUND',
        'One or more careers do not exist',
        { careerIds: missing },
      );
    }
  }
}

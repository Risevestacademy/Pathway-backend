import {
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type AuthenticatedUser, DomainException } from '../common';
import { PrismaService } from '../prisma';
import type {
  OpportunityStatusResultDto,
  UpdateOpportunityStatusDto,
} from './dto/update-opportunity-status.dto';
import { canVerify, findCompletenessProblems } from './opportunities.rules';
import {
  buildStatusUpdateData,
  isAllowedTransition,
  needsVerifierChecks,
  OPPORTUNITY_STATUS_SELECT,
  toCompletenessInput,
  toStatusResult,
} from './opportunity-status';

@Injectable()
export class OpportunityStatusService {
  private readonly logger = new Logger(OpportunityStatusService.name);

  constructor(private readonly prisma: PrismaService) {}

  async updateStatus(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateOpportunityStatusDto,
  ): Promise<OpportunityStatusResultDto> {
    const target = dto.verification;
    const markChecked = dto.markChecked === true;

    if (target === undefined && !markChecked) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'EMPTY_STATUS_UPDATE',
        'Send a verification state, markChecked: true, or both',
      );
    }

    const existing = await this.prisma.opportunity.findUnique({
      where: { id },
      select: OPPORTUNITY_STATUS_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Opportunity not found');
    }

    const from = existing.verification;

    if (target !== undefined) {
      if (!isAllowedTransition(from, target)) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          'INVALID_VERIFICATION_TRANSITION',
          `A listing cannot move from ${from} to ${target}`,
          { from, to: target },
        );
      }

      if (needsVerifierChecks(target)) {
        if (!canVerify(existing, user)) {
          throw new DomainException(
            HttpStatus.FORBIDDEN,
            'CREATOR_CANNOT_VERIFY',
            'The person who created a listing cannot verify it',
          );
        }

        const problems = findCompletenessProblems(
          toCompletenessInput(existing),
        );

        if (problems.length > 0) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            'OPPORTUNITY_INCOMPLETE',
            'The listing is incomplete and cannot be verified',
            { problems },
          );
        }
      }
    }

    const data = buildStatusUpdateData({
      target,
      markChecked,
      userId: user.id,
      now: new Date(),
    });

    // A verification move only goes through if the listing is still in the
    // state that was checked above, so two reviewers, or an edit made between
    // the read and the write, cannot slip past the checks. A check alone does
    // not depend on the earlier state.
    const { count } = await this.prisma.opportunity.updateMany({
      where:
        target === undefined
          ? { id }
          : { id, verification: from, updatedAt: existing.updatedAt },
      data,
    });

    if (count === 0) {
      throw target === undefined
        ? new NotFoundException('Opportunity not found')
        : new DomainException(
            HttpStatus.CONFLICT,
            'OPPORTUNITY_CHANGED',
            'The listing was changed by someone else. Reload it and try again',
          );
    }

    const row = await this.prisma.opportunity.findUniqueOrThrow({
      where: { id },
      select: OPPORTUNITY_STATUS_SELECT,
    });

    if (target !== undefined) {
      this.logger.log(
        { opportunityId: id, userId: user.id, from, to: target },
        'Opportunity verification changed',
      );
    }

    if (markChecked) {
      this.logger.log(
        {
          opportunityId: id,
          userId: user.id,
          from: target ?? from,
          to: target ?? from,
        },
        'Opportunity checked',
      );
    }

    return toStatusResult(row);
  }
}

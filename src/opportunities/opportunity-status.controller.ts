import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type AuthenticatedUser,
  CurrentUser,
  JwtAuthGuard,
  MinRole,
  RolesGuard,
} from '../common';
import { Role } from '../generated/prisma/client';
import {
  OpportunityStatusResultDto,
  UpdateOpportunityStatusDto,
} from './dto/update-opportunity-status.dto';
import { OpportunityStatusService } from './opportunity-status.service';

@ApiTags('Admin Opportunities')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@MinRole(Role.REVIEWER)
@Controller('admin/opportunities')
export class OpportunityStatusController {
  constructor(
    private readonly opportunityStatusService: OpportunityStatusService,
  ) {}

  @ApiOperation({
    summary: 'Verify, withdraw or re-check an opportunity',
    description:
      'Reviewer only (REVIEWER or above). Send verification, markChecked: true, or both. Allowed moves: DRAFT to VERIFIED, VERIFIED to WITHDRAWN, WITHDRAWN to VERIFIED (a reinstatement). Moving to VERIFIED runs the completeness check and the creator rule (the creator cannot verify their own listing unless they are an ADMIN), then records the caller as the verifier and the time. The verifier and the time are set by the server and cannot be sent. A withdrawal changes only verification. markChecked records the last-checked time and is allowed in any state.',
  })
  @ApiParam({ name: 'id', description: 'Opportunity UUID' })
  @ApiResponse({ status: 200, type: OpportunityStatusResultDto })
  @ApiResponse({
    status: 400,
    description:
      'Malformed id, an invalid body (VALIDATION_ERROR), nothing to update (EMPTY_STATUS_UPDATE), or the listing is incomplete (OPPORTUNITY_INCOMPLETE, with the problems in details)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({
    status: 403,
    description:
      'The caller is not a reviewer, or created the listing and is not an ADMIN (CREATOR_CANNOT_VERIFY)',
  })
  @ApiResponse({ status: 404, description: 'Opportunity does not exist' })
  @ApiResponse({
    status: 409,
    description:
      'The move is not allowed (INVALID_VERIFICATION_TRANSITION, with from and to in details), or the listing changed while it was being updated (OPPORTUNITY_CHANGED)',
  })
  @HttpCode(HttpStatus.OK)
  @Patch(':id/status')
  async updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOpportunityStatusDto,
  ): Promise<OpportunityStatusResultDto> {
    return this.opportunityStatusService.updateStatus(user, id, dto);
  }
}

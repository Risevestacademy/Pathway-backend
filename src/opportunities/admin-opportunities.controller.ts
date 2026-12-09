import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
import { AdminOpportunitiesService } from './admin-opportunities.service';
import {
  AdminOpportunityDto,
  CreateOpportunityDto,
  GetAdminOpportunitiesQueryDto,
  PaginatedAdminOpportunitiesDto,
  UpdateOpportunityDto,
} from './dto/admin-opportunity.dto';

@ApiTags('Admin Opportunities')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@MinRole(Role.EDITOR)
@Controller('admin/opportunities')
export class AdminOpportunitiesController {
  constructor(
    private readonly adminOpportunitiesService: AdminOpportunitiesService,
  ) {}

  @ApiOperation({
    summary: 'List opportunities in any verification state',
    description:
      'Staff only (EDITOR or above). Drafts, verified and withdrawn listings are all returned, newest first. Filter by verification, type, derived status, and whether the last check is older than a number of days (a listing never checked counts as older). Includes the verifier, verified time and last-checked time, which the public endpoints never return.',
  })
  @ApiResponse({ status: 200, type: PaginatedAdminOpportunitiesDto })
  @ApiResponse({
    status: 400,
    description: 'A filter or pagination value is invalid (VALIDATION_ERROR)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The caller is not staff' })
  @Get()
  async listOpportunities(
    @Query() query: GetAdminOpportunitiesQueryDto,
  ): Promise<PaginatedAdminOpportunitiesDto> {
    return this.adminOpportunitiesService.listOpportunities(query);
  }

  @ApiOperation({
    summary: 'Create an opportunity as a draft',
    description:
      'Staff only (EDITOR or above). The listing is created as DRAFT and the creator is the caller. The creator and the verification fields cannot be set in the body. Send a deadline, or deadlineUnknown: true for a rolling listing, never both. A draft may be incomplete; completeness is checked when it is verified.',
  })
  @ApiResponse({ status: 201, type: AdminOpportunityDto })
  @ApiResponse({
    status: 400,
    description:
      'A field is invalid (VALIDATION_ERROR), both a deadline and deadlineUnknown were sent (DEADLINE_AND_UNKNOWN), or a career does not exist (CAREER_NOT_FOUND)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The caller is not staff' })
  @Post()
  async createOpportunity(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOpportunityDto,
  ): Promise<AdminOpportunityDto> {
    return this.adminOpportunitiesService.createOpportunity(user.id, dto);
  }

  @ApiOperation({
    summary: 'Get an opportunity in any verification state',
    description:
      'Staff only (EDITOR or above). Loads a draft, verified or withdrawn listing for the edit form, in the same shape the create and edit endpoints return, with its linked careers, creator and verifier.',
  })
  @ApiParam({ name: 'id', description: 'Opportunity UUID' })
  @ApiResponse({ status: 200, type: AdminOpportunityDto })
  @ApiResponse({ status: 400, description: 'Malformed id' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The caller is not staff' })
  @ApiResponse({
    status: 404,
    description: 'Opportunity does not exist (OPPORTUNITY_NOT_FOUND)',
  })
  @Get(':id')
  async getOpportunity(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminOpportunityDto> {
    return this.adminOpportunitiesService.getOpportunity(id);
  }

  @ApiOperation({
    summary: 'Edit the fields of an opportunity',
    description:
      'Staff only (EDITOR or above). Field edits only: verification is not editable here, and an edit never changes it. A field that is not sent is left alone. careerIds, when sent, replaces the whole set. Editing a VERIFIED listing re-runs the completeness check and is rejected if the listing would be left incomplete.',
  })
  @ApiParam({ name: 'id', description: 'Opportunity UUID' })
  @ApiResponse({ status: 200, type: AdminOpportunityDto })
  @ApiResponse({
    status: 400,
    description:
      'Malformed id, an invalid field (VALIDATION_ERROR), both a deadline and deadlineUnknown (DEADLINE_AND_UNKNOWN), a career that does not exist (CAREER_NOT_FOUND), or an edit that would leave a verified listing incomplete (OPPORTUNITY_INCOMPLETE, with the problems in details)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The caller is not staff' })
  @ApiResponse({ status: 404, description: 'Opportunity does not exist' })
  @Patch(':id')
  async updateOpportunity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOpportunityDto,
  ): Promise<AdminOpportunityDto> {
    return this.adminOpportunitiesService.updateOpportunity(user.id, id, dto);
  }
}

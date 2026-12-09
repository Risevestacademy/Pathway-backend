import {
  Body,
  Controller,
  Delete,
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
} from '../../common';
import { Role } from '../../generated/prisma/client';
import { CareersService } from './careers.service';
import { DeleteCareerResponseDto } from './dto/delete-career-response.dto';
import { CreateCareerDto } from './dto/create-career.dto';
import { CreateCareerResponseDto } from './dto/create-career-response.dto';
import {
  AdminCareerDetailDto,
  AdminCareerListResponseDto,
} from './dto/admin-career.dto';
import { GetAdminCareersQueryDto } from './dto/get-admin-careers-query.dto';
import {
  ADMIN_CAREER_MAX_STEPS,
  ADMIN_STEP_MAX_RESOURCES,
} from './admin-career-read';
import { RetireCareerResponseDto } from './dto/retire-career-response.dto';
import {
  CareerHistoryResponseDto,
  GetCareerHistoryQueryDto,
} from './dto/career-history.dto';

@ApiTags('Admin - Careers')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminCareersController {
  constructor(private readonly careersService: CareersService) {}

  @ApiOperation({
    summary: 'Create a draft career',
    description:
      'Minimum role: EDITOR. Creates the career in DRAFT at version 1, with its first DRAFT revision (baseVersion 1), in one write. Title and slug are unique, ignoring case.',
    deprecated: true,
  })
  @ApiResponse({ status: 201, type: CreateCareerResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Body failed validation (VALIDATION_ERROR), or fieldId matches no field (BAD_REQUEST, code FIELD_NOT_FOUND)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is below EDITOR' })
  @ApiResponse({
    status: 409,
    description:
      'The title or slug is taken (CONFLICT, code CAREER_TITLE_TAKEN or CAREER_SLUG_TAKEN)',
  })
  @MinRole(Role.EDITOR)
  @Post('careers')
  async createCareer(
    @Body() dto: CreateCareerDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CreateCareerResponseDto> {
    return this.careersService.createCareer(dto, user.id);
  }

  @ApiOperation({
    summary: 'Delete a never-published draft career',
    deprecated: true,
    description:
      'Minimum role: ADMIN. Only a DRAFT career that was never published and that no user has saved can be deleted. Its pathway, skills, outlook and revisions are deleted with it.',
  })
  @ApiResponse({ status: 200, type: DeleteCareerResponseDto })
  @ApiResponse({ status: 400, description: 'id is not a UUID' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is not an admin' })
  @ApiResponse({ status: 404, description: 'Career not found' })
  @ApiResponse({
    status: 409,
    description:
      'The career is published, retired, was published before, or has been saved by a user',
  })
  @MinRole(Role.ADMIN)
  @Delete('careers/:id')
  async deleteCareer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<DeleteCareerResponseDto> {
    return this.careersService.deleteCareer(id, user.id);
  }

  @ApiOperation({
    summary: 'List careers in any status',
    description:
      'Minimum role: EDITOR. Includes DRAFT and RETIRED careers, which public endpoints never return. Most recently updated first. search matches the title or slug, ignoring case.',
  })
  @ApiResponse({ status: 200, type: AdminCareerListResponseDto })
  @ApiResponse({ status: 400, description: 'A query parameter is invalid' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is below EDITOR' })
  @MinRole(Role.EDITOR)
  @Get('careers')
  async listCareers(
    @Query() query: GetAdminCareersQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AdminCareerListResponseDto> {
    return this.careersService.listCareersForStaff(query, user.id);
  }

  @ApiOperation({
    summary: 'Get a career in any status',
    description: `Minimum role: EDITOR. The live career with its skills, outlook, and pathway steps with their skills and linked resources (WITHDRAWN resources included). Steps are capped at ${ADMIN_CAREER_MAX_STEPS} and resources per step at ${ADMIN_STEP_MAX_RESOURCES}. Revisions are never included.`,
  })
  @ApiResponse({ status: 200, type: AdminCareerDetailDto })
  @ApiResponse({ status: 400, description: 'id is not a UUID' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is below EDITOR' })
  @ApiResponse({ status: 404, description: 'Career not found' })
  @MinRole(Role.EDITOR)
  @Get('careers/:id')
  async getCareer(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminCareerDetailDto> {
    return this.careersService.getCareerForStaff(id);
  }

  @ApiOperation({
    summary: "List a career's published versions",
    description:
      "Minimum role: REVIEWER. One row per published version, newest first, with who submitted and approved it and what it touched. Only the newest version is live. Pass a row's sessionId to GET /admin/sessions/:sessionId/snapshots to see exactly what was published. Paginated with an opaque cursor.",
  })
  @ApiParam({ name: 'careerId', format: 'uuid' })
  @ApiResponse({ status: 200, type: CareerHistoryResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'careerId is not a UUID, the limit is out of range (VALIDATION_ERROR), or the cursor is malformed (INVALID_CURSOR)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is below REVIEWER' })
  @ApiResponse({ status: 404, description: 'Career not found' })
  @MinRole(Role.REVIEWER)
  @Get('careers/:careerId/history')
  async getCareerHistory(
    @Param('careerId', ParseUUIDPipe) careerId: string,
    @Query() query: GetCareerHistoryQueryDto,
  ): Promise<CareerHistoryResponseDto> {
    return this.careersService.getCareerHistory(careerId, query);
  }

  @ApiOperation({
    summary: 'Retire a published career',
    description:
      'Minimum role: PUBLISHER. Hides a PUBLISHED career from new selection by setting it to RETIRED. The version, saved pathways and learner progress are untouched, so people who already saved it keep their progress. Only a PUBLISHED career can be retired.',
  })
  @ApiResponse({ status: 200, type: RetireCareerResponseDto })
  @ApiResponse({ status: 400, description: 'id is not a UUID' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is below PUBLISHER' })
  @ApiResponse({ status: 404, description: 'Career not found' })
  @ApiResponse({
    status: 409,
    description:
      'The career is not PUBLISHED (CONFLICT, code CAREER_NOT_PUBLISHED)',
  })
  @MinRole(Role.PUBLISHER)
  @Patch('careers/:id/retire')
  async retireCareer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RetireCareerResponseDto> {
    return this.careersService.retireCareer(id, user.id);
  }
}

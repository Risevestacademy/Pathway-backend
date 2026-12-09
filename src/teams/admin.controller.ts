import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiBearerAuth,
} from '@nestjs/swagger';
import {
  type AuthenticatedUser,
  CurrentUser,
  JwtAuthGuard,
  MinRole,
  RolesGuard,
} from '../common';
import { Role } from '../generated/prisma/client';
import { TeamsService } from './teams.service';
import { GetInvitesQueryDto } from './dto/get-invites-query.dto';
import { InviteListResponseDto } from './dto/invite-list-response.dto';
import { RevokeInviteResponseDto } from './dto/revoke-invite-response.dto';
import { CreateStaffInviteDto } from './dto/create-staff-invite.dto';
import { CreateStaffInviteResponseDto } from './dto/create-staff-invite-response.dto';
import {
  GetTeamMembersQueryDto,
  TeamMemberDto,
  TeamMemberListResponseDto,
  UpdateTeamMemberRoleDto,
} from './dto/team-members.dto';

@ApiTags('Admin - Teams')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@MinRole(Role.ADMIN)
export class AdminTeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @ApiOperation({
    summary: 'Invite a staff member',
    description:
      'Minimum role: ADMIN. Creates a single-use invite (24h TTL) and emails ' +
      'an accept link. Replaces any pending invite for the same email. If the ' +
      'email fails to send, the invite stays and can be re-sent by re-inviting.',
  })
  @ApiResponse({ status: 201, type: CreateStaffInviteResponseDto })
  @ApiResponse({ status: 400, description: 'Body failed validation' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is not an admin' })
  @Post('teams/invites')
  async createInvite(
    @Body() dto: CreateStaffInviteDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CreateStaffInviteResponseDto> {
    return this.teamsService.createInvite(dto, user.id);
  }

  @ApiOperation({
    summary: 'List staff invites',
    description:
      'Minimum role: ADMIN. Newest first. PENDING and EXPIRED are computed from expiresAt at request time. Paginated with page and limit.',
  })
  @ApiResponse({ status: 200, type: InviteListResponseDto })
  @ApiResponse({ status: 400, description: 'A query parameter is invalid' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is not an admin' })
  @Get('teams/invites')
  async getInvites(
    @Query() query: GetInvitesQueryDto,
  ): Promise<InviteListResponseDto> {
    return this.teamsService.getInvites(query);
  }

  @ApiOperation({
    summary: 'List staff members',
    description:
      'Minimum role: ADMIN. Every user whose current role is EDITOR, REVIEWER, PUBLISHER or ADMIN, whether or not they joined through an invite. Deleted accounts are left out. Newest account first. Paginated with an opaque cursor.',
  })
  @ApiResponse({ status: 200, type: TeamMemberListResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'role is not a staff role, the limit is out of range (VALIDATION_ERROR), or the cursor is malformed (INVALID_CURSOR)',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is not an admin' })
  @Get('teams/members')
  async listMembers(
    @Query() query: GetTeamMembersQueryDto,
  ): Promise<TeamMemberListResponseDto> {
    return this.teamsService.listMembers(query);
  }

  @ApiOperation({
    summary: "Change a staff member's role",
    description:
      "Minimum role: ADMIN. Sets a new staff role and revokes the member's refresh tokens. The new role applies on their next request. USER is not accepted; remove the member with DELETE instead. Setting the current role changes nothing.",
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiResponse({ status: 200, type: TeamMemberDto })
  @ApiResponse({
    status: 400,
    description: 'userId is not a UUID, or role is not a staff role',
  })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({
    status: 403,
    description:
      'The user is not an admin, or is changing their own role (CANNOT_CHANGE_OWN_ROLE)',
  })
  @ApiResponse({
    status: 404,
    description: 'No staff member with this id (MEMBER_NOT_FOUND)',
  })
  @ApiResponse({
    status: 409,
    description: 'The change would leave no admin (LAST_ADMIN)',
  })
  @Patch('teams/members/:userId')
  async changeMemberRole(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateTeamMemberRoleDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemberDto> {
    return this.teamsService.changeMemberRole(user.id, userId, dto.role);
  }

  @ApiOperation({
    summary: 'Remove a staff member',
    description:
      "Minimum role: ADMIN. Sets the role to USER and revokes the member's refresh tokens. The account is kept. The new role applies on their next request. Refused while the member has a DRAFT or IN_REVIEW session.",
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Member removed from staff' })
  @ApiResponse({ status: 400, description: 'userId is not a UUID' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({
    status: 403,
    description:
      'The user is not an admin, or is removing themselves (CANNOT_CHANGE_OWN_ROLE)',
  })
  @ApiResponse({
    status: 404,
    description: 'No staff member with this id (MEMBER_NOT_FOUND)',
  })
  @ApiResponse({
    status: 409,
    description:
      'The removal would leave no admin (LAST_ADMIN), or the member has open sessions (MEMBER_HAS_OPEN_SESSIONS, details.sessionIds)',
  })
  @Delete('teams/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.teamsService.removeMember(user.id, userId);
  }

  @ApiOperation({
    summary: 'Revoke a pending staff invite',
    description:
      'Minimum role: ADMIN. Sets revokedAt and keeps the invite in the list.',
  })
  @ApiResponse({ status: 200, type: RevokeInviteResponseDto })
  @ApiResponse({ status: 400, description: 'id is not a UUID' })
  @ApiResponse({ status: 401, description: 'Access token missing or invalid' })
  @ApiResponse({ status: 403, description: 'The user is not an admin' })
  @ApiResponse({ status: 404, description: 'Invite not found' })
  @ApiResponse({
    status: 409,
    description:
      'The invite is accepted, expired or already revoked (error CONFLICT)',
  })
  @Delete('teams/invites/:id')
  async revokeInvite(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RevokeInviteResponseDto> {
    return this.teamsService.revokeInvite(id, user.id);
  }
}

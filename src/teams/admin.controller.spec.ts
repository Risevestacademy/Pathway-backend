import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../common';
import { AdminTeamsController } from './admin.controller';
import { TeamsService } from './teams.service';
import type { GetInvitesQueryDto } from './dto/get-invites-query.dto';
import type { InviteListResponseDto } from './dto/invite-list-response.dto';
import type { RevokeInviteResponseDto } from './dto/revoke-invite-response.dto';
import type {
  GetTeamMembersQueryDto,
  TeamMemberDto,
  TeamMemberListResponseDto,
} from './dto/team-members.dto';
import type { StaffRole } from './teams.constants';
import { Role } from '../generated/prisma/client';
import { ROLE_RANK } from '../common';
import { MIN_ROLE_KEY } from '../common/decorators/min-role.decorator';

describe('AdminTeamsController', () => {
  let controller: AdminTeamsController;

  const mockTeamsService = {
    getInvites:
      jest.fn<(query: GetInvitesQueryDto) => Promise<InviteListResponseDto>>(),
    revokeInvite:
      jest.fn<
        (id: string, adminId: string) => Promise<RevokeInviteResponseDto>
      >(),
    listMembers:
      jest.fn<
        (query: GetTeamMembersQueryDto) => Promise<TeamMemberListResponseDto>
      >(),
    changeMemberRole:
      jest.fn<
        (
          actorId: string,
          targetId: string,
          role: StaffRole,
        ) => Promise<TeamMemberDto>
      >(),
    removeMember:
      jest.fn<(actorId: string, targetId: string) => Promise<void>>(),
  };

  const admin: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@example.com',
    role: 'ADMIN',
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminTeamsController],
      providers: [{ provide: TeamsService, useValue: mockTeamsService }],
    }).compile();

    controller = module.get<AdminTeamsController>(AdminTeamsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getInvites', () => {
    it('should pass the query to teamsService.getInvites and return its result', async () => {
      const query: GetInvitesQueryDto = {
        status: 'PENDING',
        page: 2,
        limit: 5,
      };
      const list: InviteListResponseDto = {
        items: [],
        total: 6,
        page: 2,
        limit: 5,
      };
      mockTeamsService.getInvites.mockResolvedValue(list);

      const result = await controller.getInvites(query);

      expect(mockTeamsService.getInvites).toHaveBeenCalledWith(query);
      expect(result).toEqual(list);
    });
  });

  describe('listMembers', () => {
    it('passes the query to teamsService.listMembers and returns its result', async () => {
      const query: GetTeamMembersQueryDto = {
        role: Role.EDITOR,
        limit: 10,
        cursor: 'abc',
      };
      const page: TeamMemberListResponseDto = { items: [], nextCursor: null };
      mockTeamsService.listMembers.mockResolvedValue(page);

      await expect(controller.listMembers(query)).resolves.toBe(page);
      expect(mockTeamsService.listMembers).toHaveBeenCalledWith(query);
    });

    it('is guarded at ADMIN', () => {
      expect(Reflect.getMetadata(MIN_ROLE_KEY, AdminTeamsController)).toBe(
        ROLE_RANK[Role.ADMIN],
      );
      expect(
        Reflect.getMetadata(
          MIN_ROLE_KEY,
          AdminTeamsController.prototype.listMembers,
        ),
      ).toBeUndefined();
    });
  });

  describe('changeMemberRole', () => {
    it("passes the admin's id, the target and the role to teamsService.changeMemberRole", async () => {
      const member: TeamMemberDto = {
        id: 'user-2',
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        role: Role.EDITOR,
      };
      mockTeamsService.changeMemberRole.mockResolvedValue(member);

      await expect(
        controller.changeMemberRole('user-2', { role: Role.EDITOR }, admin),
      ).resolves.toBe(member);
      expect(mockTeamsService.changeMemberRole).toHaveBeenCalledWith(
        'admin-1',
        'user-2',
        Role.EDITOR,
      );
    });
  });

  describe('removeMember', () => {
    it("passes the admin's id and the target to teamsService.removeMember", async () => {
      mockTeamsService.removeMember.mockResolvedValue(undefined);

      await expect(
        controller.removeMember('user-2', admin),
      ).resolves.toBeUndefined();
      expect(mockTeamsService.removeMember).toHaveBeenCalledWith(
        'admin-1',
        'user-2',
      );
    });
  });

  describe('revokeInvite', () => {
    it("should pass the id and the admin's id to teamsService.revokeInvite and return its result", async () => {
      mockTeamsService.revokeInvite.mockResolvedValue({
        message: 'Invite revoked',
      });

      const result = await controller.revokeInvite('invite-1', admin);

      expect(mockTeamsService.revokeInvite).toHaveBeenCalledWith(
        'invite-1',
        'admin-1',
      );
      expect(result).toEqual({ message: 'Invite revoked' });
    });
  });
});

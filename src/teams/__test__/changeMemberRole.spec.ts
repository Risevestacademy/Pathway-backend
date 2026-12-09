import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { HttpStatus, Logger } from '@nestjs/common';
import { Role } from '../../generated/prisma/client';
import {
  ACTOR_ID,
  lockedRow,
  memberRow,
  OTHER_ADMIN_ID,
  setupMemberRole,
  TARGET_ID,
} from './helpers/member-role';

describe('TeamsService › changeMemberRole', () => {
  let ctx: Awaited<ReturnType<typeof setupMemberRole>>;
  let logSpy: jest.SpiedFunction<Logger['log']>;

  beforeEach(async () => {
    ctx = await setupMemberRole();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('changes the role, revokes refresh tokens and returns the member', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.REVIEWER));

    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.EDITOR),
    ).resolves.toEqual({
      id: TARGET_ID,
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      role: Role.EDITOR,
    });

    expect(ctx.tx.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: TARGET_ID,
          role: {
            in: [Role.EDITOR, Role.REVIEWER, Role.PUBLISHER, Role.ADMIN],
          },
          deletedAt: null,
        },
      }),
    );
    expect(ctx.usersService.updateRole).toHaveBeenCalledWith(
      TARGET_ID,
      Role.EDITOR,
      ctx.tx,
    );
    expect(ctx.tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: TARGET_ID, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('logs the actor, the target and both roles, never the email', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.REVIEWER));

    await ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.EDITOR);

    expect(logSpy).toHaveBeenCalledWith(
      {
        actorId: ACTOR_ID,
        targetId: TARGET_ID,
        oldRole: Role.REVIEWER,
        newRole: Role.EDITOR,
      },
      'Team member role changed',
    );
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('ada@example.com');
  });

  it("refuses to change the caller's own role before opening a transaction", async () => {
    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, ACTOR_ID, Role.EDITOR),
    ).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
      code: 'CANNOT_CHANGE_OWN_ROLE',
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns 404 when the target is not a staff member', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.EDITOR),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      code: 'MEMBER_NOT_FOUND',
    });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
  });

  it('refuses to demote the last admin', async () => {
    ctx.tx.$queryRaw.mockResolvedValue([lockedRow(TARGET_ID, true)]);
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.ADMIN));

    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.PUBLISHER),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      code: 'LAST_ADMIN',
    });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
    expect(ctx.tx.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('demotes an admin while another admin remains', async () => {
    ctx.tx.$queryRaw.mockResolvedValue([
      lockedRow(TARGET_ID, true),
      lockedRow(OTHER_ADMIN_ID, true),
    ]);
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.ADMIN));

    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.PUBLISHER),
    ).resolves.toMatchObject({ role: Role.PUBLISHER });
    expect(ctx.usersService.updateRole).toHaveBeenCalledWith(
      TARGET_ID,
      Role.PUBLISHER,
      ctx.tx,
    );
  });

  it('changes nothing when the role is already set', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.EDITOR));

    await expect(
      ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.EDITOR),
    ).resolves.toMatchObject({ role: Role.EDITOR });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
    expect(ctx.tx.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('does not check open sessions for a change between staff roles', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.EDITOR));

    await ctx.service.changeMemberRole(ACTOR_ID, TARGET_ID, Role.REVIEWER);

    expect(ctx.tx.revisionSession.findMany).not.toHaveBeenCalled();
  });
});

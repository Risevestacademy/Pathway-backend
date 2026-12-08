import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { HttpStatus, Logger } from '@nestjs/common';
import { RevisionStatus, Role } from '../../generated/prisma/client';
import {
  ACTOR_ID,
  lockedRow,
  memberRow,
  OTHER_ADMIN_ID,
  setupMemberRole,
  TARGET_ID,
} from './helpers/member-role';

describe('TeamsService › removeMember', () => {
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

  it('sets the role to USER and revokes refresh tokens', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.EDITOR));

    await expect(
      ctx.service.removeMember(ACTOR_ID, TARGET_ID),
    ).resolves.toBeUndefined();

    expect(ctx.usersService.updateRole).toHaveBeenCalledWith(
      TARGET_ID,
      Role.USER,
      ctx.tx,
    );
    expect(ctx.tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: TARGET_ID, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(logSpy).toHaveBeenCalledWith(
      {
        actorId: ACTOR_ID,
        targetId: TARGET_ID,
        oldRole: Role.EDITOR,
        newRole: Role.USER,
      },
      'Team member removed',
    );
  });

  it('is blocked while the member has a DRAFT or IN_REVIEW session', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.EDITOR));
    ctx.tx.revisionSession.findMany.mockResolvedValue([
      { id: 'session-1' },
      { id: 'session-2' },
    ]);

    await expect(
      ctx.service.removeMember(ACTOR_ID, TARGET_ID),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      code: 'MEMBER_HAS_OPEN_SESSIONS',
      details: { sessionIds: ['session-1', 'session-2'] },
    });
    expect(ctx.tx.revisionSession.findMany).toHaveBeenCalledWith({
      where: {
        createdById: TARGET_ID,
        status: { in: [RevisionStatus.DRAFT, RevisionStatus.IN_REVIEW] },
      },
      select: { id: true },
    });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
    expect(ctx.tx.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to remove the caller', async () => {
    await expect(
      ctx.service.removeMember(ACTOR_ID, ACTOR_ID),
    ).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
      code: 'CANNOT_CHANGE_OWN_ROLE',
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to remove the last admin', async () => {
    ctx.tx.$queryRaw.mockResolvedValue([lockedRow(TARGET_ID, true)]);
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.ADMIN));

    await expect(
      ctx.service.removeMember(ACTOR_ID, TARGET_ID),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      code: 'LAST_ADMIN',
    });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
  });

  it('removes an admin while another admin remains', async () => {
    ctx.tx.$queryRaw.mockResolvedValue([
      lockedRow(OTHER_ADMIN_ID, true),
      lockedRow(TARGET_ID, true),
    ]);
    ctx.tx.user.findFirst.mockResolvedValue(memberRow(Role.ADMIN));

    await ctx.service.removeMember(ACTOR_ID, TARGET_ID);

    expect(ctx.usersService.updateRole).toHaveBeenCalledWith(
      TARGET_ID,
      Role.USER,
      ctx.tx,
    );
  });

  it('returns 404 for a user who is not staff', async () => {
    ctx.tx.user.findFirst.mockResolvedValue(null);

    await expect(
      ctx.service.removeMember(ACTOR_ID, TARGET_ID),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      code: 'MEMBER_NOT_FOUND',
    });
    expect(ctx.usersService.updateRole).not.toHaveBeenCalled();
  });
});

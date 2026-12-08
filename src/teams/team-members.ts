import { Prisma } from '../generated/prisma/client';
import { displayName, encodeCursor } from '../revisions';
import { STAFF_ROLES, type StaffRole } from './teams.constants';
import type {
  TeamMemberDto,
  TeamMemberListResponseDto,
} from './dto/team-members.dto';

export const TEAM_MEMBERS_CURSOR = 'team-members';

export interface MemberPosition {
  createdAt: Date;
  id: string;
}

export const teamMembersWhere = (role?: StaffRole): Prisma.UserWhereInput => ({
  role: role ?? { in: [...STAFF_ROLES] },
  deletedAt: null,
});

// Rows after the cursor in createdAt DESC, id DESC order
export const afterMemberWhere = ({
  createdAt,
  id,
}: MemberPosition): Prisma.UserWhereInput => ({
  OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
});

export const teamMemberSelect = {
  id: true,
  email: true,
  role: true,
  createdAt: true,
  profile: { select: { firstName: true, lastName: true } },
} satisfies Prisma.UserSelect;

export type TeamMemberRow = Prisma.UserGetPayload<{
  select: typeof teamMemberSelect;
}>;

export const toTeamMember = (row: TeamMemberRow): TeamMemberDto => ({
  id: row.id,
  email: row.email,
  name: displayName(row.profile),
  role: row.role,
});

export const toTeamMemberPage = (
  rows: readonly TeamMemberRow[],
  limit: number,
): TeamMemberListResponseDto => {
  const page = rows.slice(0, limit);

  const last = page.at(-1);
  return {
    items: page.map(toTeamMember),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(
            { submittedAt: last.createdAt, id: last.id },
            TEAM_MEMBERS_CURSOR,
          )
        : null,
  };
};

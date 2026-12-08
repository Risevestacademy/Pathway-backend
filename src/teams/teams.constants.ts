import { Role } from '../generated/prisma/client';

export const STAFF_ROLES = [
  Role.EDITOR,
  Role.REVIEWER,
  Role.PUBLISHER,
  Role.ADMIN,
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export const InviteStatus = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;

export type InviteStatus = (typeof InviteStatus)[keyof typeof InviteStatus];

import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AnalyticsService } from '../../../analytics';
import { Role } from '../../../generated/prisma/client';
import { NotificationService } from '../../../notifications';
import { PrismaService } from '../../../prisma';
import { UsersService } from '../../../users';
import type { TeamMemberRow } from '../../team-members';
import { TeamsService } from '../../teams.service';

export const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
export const TARGET_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_ADMIN_ID = '33333333-3333-4333-8333-333333333333';

export const memberRow = (role: Role): TeamMemberRow => ({
  id: TARGET_ID,
  email: 'ada@example.com',
  role,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  profile: { firstName: 'Ada', lastName: 'Lovelace' },
});

export const lockedRow = (id: string, isAdmin: boolean) => ({ id, isAdmin });

export async function setupMemberRole() {
  const tx = {
    $queryRaw:
      jest.fn<
        (...args: unknown[]) => Promise<{ id: string; isAdmin: boolean }[]>
      >(),
    user: {
      findFirst: jest.fn<(args: unknown) => Promise<TeamMemberRow | null>>(),
    },
    revisionSession: {
      findMany: jest.fn<(args: unknown) => Promise<{ id: string }[]>>(),
    },
    refreshToken: {
      updateMany: jest.fn<(args: unknown) => Promise<{ count: number }>>(),
    },
  };

  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };

  const usersService = {
    updateRole:
      jest.fn<(id: string, role: Role, client: unknown) => Promise<unknown>>(),
  };

  tx.$queryRaw.mockResolvedValue([lockedRow(TARGET_ID, false)]);
  tx.revisionSession.findMany.mockResolvedValue([]);
  tx.refreshToken.updateMany.mockResolvedValue({ count: 1 });
  usersService.updateRole.mockResolvedValue({});

  const module = await Test.createTestingModule({
    providers: [
      TeamsService,
      { provide: PrismaService, useValue: prisma },
      { provide: UsersService, useValue: usersService },
      { provide: AnalyticsService, useValue: { capture: jest.fn() } },
      { provide: NotificationService, useValue: { send: jest.fn() } },
      { provide: ConfigService, useValue: { get: jest.fn() } },
    ],
  }).compile();

  return { service: module.get(TeamsService), prisma, tx, usersService };
}

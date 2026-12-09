import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsService } from '../../analytics';
import { DomainException } from '../../common';
import { Role } from '../../generated/prisma/client';
import { NotificationService } from '../../notifications';
import { PrismaService } from '../../prisma';
import { encodeCursor } from '../../revisions';
import { UsersService } from '../../users';
import type { TeamMemberRow } from '../team-members';
import { TeamsService } from '../teams.service';

type UserRow = TeamMemberRow & { deletedAt: Date | null };

const user = (
  id: string,
  role: Role,
  createdAt: string,
  options: {
    profile?: TeamMemberRow['profile'];
    deletedAt?: Date | null;
  } = {},
): UserRow => ({
  id,
  email: `${id}@example.com`,
  role,
  createdAt: new Date(createdAt),
  profile:
    options.profile === undefined
      ? { firstName: 'Ada', lastName: 'Lovelace' }
      : options.profile,
  deletedAt: options.deletedAt ?? null,
});

type Where = {
  role?: Role | { in: Role[] };
  deletedAt?: null;
  AND?: Where[];
  OR?: { createdAt: { lt: Date } | Date; id?: { lt: string } }[];
};

// Applies the where the service builds to the in-memory rows
const matches = (row: UserRow, where: Where): boolean => {
  if (where.AND) return where.AND.every((part) => matches(row, part));

  if (where.OR)
    return where.OR.some(({ createdAt, id }) =>
      'lt' in createdAt
        ? row.createdAt < createdAt.lt
        : row.createdAt.getTime() === createdAt.getTime() && row.id < id!.lt,
    );

  if (where.deletedAt === null && row.deletedAt !== null) return false;

  if (where.role)
    return typeof where.role === 'string'
      ? row.role === where.role
      : where.role.in.includes(row.role);

  return true;
};

const newestFirst = (a: UserRow, b: UserRow) =>
  b.createdAt.getTime() - a.createdAt.getTime() ||
  (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

describe('TeamsService › listMembers', () => {
  let service: TeamsService;
  let users: UserRow[] = [];

  const prisma = {
    user: {
      findMany: jest.fn((args: { where: Where; take: number }) =>
        Promise.resolve(
          users
            .filter((row) => matches(row, args.where))
            .sort(newestFirst)
            .slice(0, args.take),
        ),
      ),
    },
  };

  const ids = (page: { items: { id: string }[] }) =>
    page.items.map((item) => item.id);

  beforeEach(async () => {
    jest.clearAllMocks();
    users = [];

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AnalyticsService, useValue: { capture: jest.fn() } },
        { provide: NotificationService, useValue: { send: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: UsersService, useValue: { updateRole: jest.fn() } },
      ],
    }).compile();

    service = module.get(TeamsService);
  });

  it('returns no members and no cursor when there is no staff', async () => {
    await expect(service.listMembers({})).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('lists every staff role, newest first, and never a USER', async () => {
    users = [
      user('u-editor', Role.EDITOR, '2026-12-01T10:00:00.000Z'),
      user('u-user', Role.USER, '2026-12-02T10:00:00.000Z'),
      user('u-admin', Role.ADMIN, '2026-12-03T10:00:00.000Z'),
      user('u-reviewer', Role.REVIEWER, '2026-12-04T10:00:00.000Z'),
      user('u-publisher', Role.PUBLISHER, '2026-12-05T10:00:00.000Z'),
    ];

    const page = await service.listMembers({});

    expect(ids(page)).toEqual([
      'u-publisher',
      'u-reviewer',
      'u-admin',
      'u-editor',
    ]);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: {
            in: [Role.EDITOR, Role.REVIEWER, Role.PUBLISHER, Role.ADMIN],
          },
          deletedAt: null,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 21,
      }),
    );
  });

  it('filters by role', async () => {
    users = [
      user('u-editor', Role.EDITOR, '2026-12-01T10:00:00.000Z'),
      user('u-reviewer', Role.REVIEWER, '2026-12-02T10:00:00.000Z'),
      user('u-editor-2', Role.EDITOR, '2026-12-03T10:00:00.000Z'),
    ];

    const page = await service.listMembers({ role: Role.EDITOR });

    expect(ids(page)).toEqual(['u-editor-2', 'u-editor']);
    expect(page.items.every((item) => item.role === Role.EDITOR)).toBe(true);
  });

  it('leaves out deleted accounts', async () => {
    users = [
      user('u-editor', Role.EDITOR, '2026-12-01T10:00:00.000Z'),
      user('u-deleted', Role.ADMIN, '2026-12-02T10:00:00.000Z', {
        deletedAt: new Date('2026-12-05T10:00:00.000Z'),
      }),
    ];

    expect(ids(await service.listMembers({}))).toEqual(['u-editor']);
  });

  it('pages through every member with no repeats or gaps', async () => {
    users = Array.from({ length: 5 }, (_, i) =>
      user(`u-${i}`, Role.EDITOR, `2026-12-0${i + 1}T10:00:00.000Z`),
    );

    const first = await service.listMembers({ limit: 2 });
    const second = await service.listMembers({
      limit: 2,
      cursor: first.nextCursor!,
    });
    const third = await service.listMembers({
      limit: 2,
      cursor: second.nextCursor!,
    });

    expect([...ids(first), ...ids(second), ...ids(third)]).toEqual([
      'u-4',
      'u-3',
      'u-2',
      'u-1',
      'u-0',
    ]);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(third.nextCursor).toBeNull();
  });

  it('breaks a createdAt tie by id', async () => {
    const sameTime = '2026-12-01T10:00:00.000Z';
    users = [
      user('u-a', Role.EDITOR, sameTime),
      user('u-c', Role.EDITOR, sameTime),
      user('u-b', Role.EDITOR, sameTime),
    ];

    const first = await service.listMembers({ limit: 2 });
    const second = await service.listMembers({
      limit: 2,
      cursor: first.nextCursor!,
    });

    expect([...ids(first), ...ids(second)]).toEqual(['u-c', 'u-b', 'u-a']);
  });

  it('returns the email, the profile name and the current role', async () => {
    users = [
      user('u-named', Role.REVIEWER, '2026-12-02T10:00:00.000Z', {
        profile: { firstName: 'Grace', lastName: null },
      }),
      user('u-unnamed', Role.EDITOR, '2026-12-01T10:00:00.000Z', {
        profile: null,
      }),
    ];

    const { items } = await service.listMembers({});

    expect(items).toEqual([
      {
        id: 'u-named',
        email: 'u-named@example.com',
        name: 'Grace',
        role: Role.REVIEWER,
      },
      {
        id: 'u-unnamed',
        email: 'u-unnamed@example.com',
        name: null,
        role: Role.EDITOR,
      },
    ]);
  });

  it('rejects a malformed cursor and a cursor from another list', async () => {
    const otherList = encodeCursor(
      { submittedAt: new Date(), id: 'u-1' },
      'career-history',
    );

    await expect(
      service.listMembers({ cursor: 'not-a-cursor' }),
    ).rejects.toBeInstanceOf(DomainException);
    await expect(
      service.listMembers({ cursor: otherList }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});

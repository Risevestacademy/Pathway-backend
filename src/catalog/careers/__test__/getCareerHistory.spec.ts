import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AnalyticsService } from '../../../analytics';
import { DomainException } from '../../../common';
import { ContentType } from '../../../generated/prisma/client';
import { PrismaService } from '../../../prisma';
import type { CareerHistorySessionRow } from '../career-history';
import { CareersService } from '../careers.service';

type Name = { firstName: string | null; lastName: string | null };

const session = (
  id: string,
  publishedAt: string,
  options: {
    submitter?: Name | null;
    approver?: Name | null;
    contentTypes?: ContentType[];
  } = {},
): CareerHistorySessionRow => ({
  id,
  publishedAt: new Date(publishedAt),
  createdBy: {
    profile:
      options.submitter === undefined
        ? { firstName: 'Ada', lastName: 'Lovelace' }
        : options.submitter,
  },
  reviews:
    options.approver === null
      ? []
      : [
          {
            reviewer: {
              profile: options.approver ?? {
                firstName: 'Grace',
                lastName: 'Hopper',
              },
            },
          },
        ],
  revisions: (options.contentTypes ?? [ContentType.CAREER]).map(
    (contentType) => ({ contentType }),
  ),
});

type Position = Pick<CareerHistorySessionRow, 'id' | 'publishedAt'>;

// Every seeded row has a publish time
const timeOf = (row: Position) => row.publishedAt!.getTime();
type Condition = {
  publishedAt?: { lt: Date } | Date;
  id?: { lt?: string; lte?: string };
};

// Applies the cursor condition the service builds, if any
const matchesPosition = (row: Position, where: unknown): boolean => {
  const and = (where as { AND?: { OR?: Condition[] }[] }).AND;
  const or = and?.[1]?.OR;
  if (!or) return true;

  return or.some((condition) => {
    const { publishedAt, id } = condition;
    if (publishedAt && 'lt' in publishedAt)
      return timeOf(row) < publishedAt.lt.getTime();

    const sameTime =
      publishedAt instanceof Date && timeOf(row) === publishedAt.getTime();
    if (!sameTime) return false;

    return id?.lt !== undefined ? row.id < id.lt : row.id <= id!.lte!;
  });
};

const newestFirst = (a: Position, b: Position) =>
  timeOf(b) - timeOf(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

describe('CareersService › getCareerHistory', () => {
  let service: CareersService;
  let history: CareerHistorySessionRow[] = [];

  const prisma = {
    career: {
      findUnique: jest.fn<(args: unknown) => Promise<{ id: string } | null>>(),
    },
    revisionSession: {
      findMany: jest.fn((args: { where: unknown; take: number }) =>
        Promise.resolve(
          history
            .filter((row) => matchesPosition(row, args.where))
            .sort(newestFirst)
            .slice(0, args.take),
        ),
      ),
      count: jest.fn((args: { where: unknown }) =>
        Promise.resolve(
          history.filter((row) => matchesPosition(row, args.where)).length,
        ),
      ),
    },
  };

  const read = (query: { limit?: number; cursor?: string } = {}) =>
    service.getCareerHistory('career-1', query);

  beforeEach(async () => {
    jest.clearAllMocks();
    history = [];
    prisma.career.findUnique.mockResolvedValue({ id: 'career-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CareersService,
        { provide: PrismaService, useValue: prisma },
        { provide: AnalyticsService, useValue: { capture: jest.fn() } },
      ],
    }).compile();

    service = module.get(CareersService);
  });

  it('returns no rows and no cursor for a career never published', async () => {
    await expect(read()).resolves.toEqual({ versions: [], nextCursor: null });
    expect(prisma.revisionSession.count).not.toHaveBeenCalled();
  });

  it("reads only the career's published sessions, newest first", async () => {
    history = [session('s-1', '2026-12-01T10:00:00.000Z')];

    await read();

    expect(prisma.revisionSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          contextType: ContentType.CAREER,
          contextId: 'career-1',
          status: 'PUBLISHED',
          publishedAt: { not: null },
        },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: 21,
      }),
    );
  });

  it('numbers versions in publish order and marks only the newest live', async () => {
    history = [
      session('s-1', '2026-12-01T10:00:00.000Z'),
      session('s-2', '2026-12-02T10:00:00.000Z'),
      session('s-3', '2026-12-03T10:00:00.000Z'),
    ];

    const { versions } = await read();

    expect(versions.map((v) => [v.sessionId, v.version, v.isLive])).toEqual([
      ['s-3', 3, true],
      ['s-2', 2, false],
      ['s-1', 1, false],
    ]);
  });

  it('pages through the history with no repeats or gaps, and only the first page has a live row', async () => {
    history = Array.from({ length: 5 }, (_, i) =>
      session(`s-${i + 1}`, `2026-12-0${i + 1}T10:00:00.000Z`),
    );

    const first = await read({ limit: 2 });
    const second = await read({ limit: 2, cursor: first.nextCursor! });
    const third = await read({ limit: 2, cursor: second.nextCursor! });

    const pages = [first, second, third];
    expect(pages.map(({ versions }) => versions.map((v) => v.version))).toEqual(
      [[5, 4], [3, 2], [1]],
    );
    expect(
      pages.flatMap(({ versions }) => versions.map((v) => v.sessionId)),
    ).toEqual(['s-5', 's-4', 's-3', 's-2', 's-1']);
    expect(
      pages.flatMap(({ versions }) => versions.filter((v) => v.isLive)),
    ).toEqual([expect.objectContaining({ sessionId: 's-5' })]);
    expect(third.nextCursor).toBeNull();
  });

  it('breaks a publishedAt tie by id', async () => {
    history = [
      session('s-a', '2026-12-01T10:00:00.000Z'),
      session('s-b', '2026-12-01T10:00:00.000Z'),
    ];

    const first = await read({ limit: 1 });
    const second = await read({ limit: 1, cursor: first.nextCursor! });

    expect([first, second].map((p) => p.versions[0].sessionId)).toEqual([
      's-b',
      's-a',
    ]);
    expect([first, second].map((p) => p.versions[0].version)).toEqual([2, 1]);
  });

  it('resolves names, falling back to null', async () => {
    history = [
      session('s-1', '2026-12-01T10:00:00.000Z', {
        submitter: { firstName: null, lastName: null },
        approver: null,
      }),
      session('s-2', '2026-12-02T10:00:00.000Z', {
        submitter: null,
        approver: { firstName: 'Grace', lastName: null },
      }),
      session('s-3', '2026-12-03T10:00:00.000Z'),
    ];

    const { versions } = await read();

    expect(versions.map((v) => [v.submittedBy, v.approvedBy])).toEqual([
      ['Ada Lovelace', 'Grace Hopper'],
      [null, 'Grace'],
      [null, null],
    ]);
  });

  it('counts revisions and summarises them by content type', async () => {
    history = [
      session('s-1', '2026-12-01T10:00:00.000Z', {
        contentTypes: [
          ContentType.PATHWAY_STAGE,
          ContentType.CAREER,
          ContentType.PATHWAY_STAGE,
          ContentType.PATHWAY,
        ],
      }),
    ];

    const [version] = (await read()).versions;

    expect(version.revisionCount).toBe(4);
    expect(version.changeSummary).toBe(
      '1 career, 1 pathway, 2 stages published',
    );
  });

  it('returns 404 for an unknown career', async () => {
    prisma.career.findUnique.mockResolvedValue(null);

    await expect(read()).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.revisionSession.findMany).not.toHaveBeenCalled();
  });

  it('rejects a malformed cursor, or one from another list', async () => {
    const otherList = Buffer.from(
      JSON.stringify({
        s: '2026-12-01T10:00:00.000Z',
        i: 's-1',
        q: 'approved',
      }),
    ).toString('base64url');

    for (const cursor of ['not-a-cursor', otherList]) {
      await expect(read({ cursor })).rejects.toMatchObject({
        code: 'INVALID_CURSOR',
      });
    }
    await expect(read({ cursor: 'x' })).rejects.toBeInstanceOf(DomainException);
  });
});

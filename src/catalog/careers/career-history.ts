import {
  ContentType,
  Prisma,
  ReviewDecision,
  RevisionStatus,
} from '../../generated/prisma/client';
import { displayName, encodeCursor } from '../../revisions';
import type {
  CareerHistoryEntryDto,
  CareerHistoryResponseDto,
} from './dto/career-history.dto';

export const CAREER_HISTORY_CURSOR = 'career-history';

// Singular and plural, in the order they appear in a summary
const CONTENT_TYPE_LABELS: Readonly<Record<ContentType, [string, string]>> = {
  [ContentType.CAREER]: ['career', 'careers'],
  [ContentType.PATHWAY]: ['pathway', 'pathways'],
  [ContentType.PATHWAY_STAGE]: ['stage', 'stages'],
  [ContentType.PATHWAY_STEP]: ['step', 'steps'],
  [ContentType.PATHWAY_STEP_TASK]: ['task', 'tasks'],
  [ContentType.RESOURCE]: ['resource', 'resources'],
  [ContentType.SKILL]: ['skill', 'skills'],
  [ContentType.OUTLOOK]: ['outlook entry', 'outlook entries'],
  [ContentType.SOURCE]: ['source', 'sources'],
  [ContentType.STAGE_QUIZ]: ['quiz', 'quizzes'],
  [ContentType.QUIZ_QUESTION]: ['quiz question', 'quiz questions'],
};

export interface HistoryPosition {
  publishedAt: Date;
  id: string;
}

export const publishedSessionsWhere = (
  careerId: string,
): Prisma.RevisionSessionWhereInput => ({
  contextType: ContentType.CAREER,
  contextId: careerId,
  status: RevisionStatus.PUBLISHED,
  publishedAt: { not: null },
});

// Rows after the cursor in publishedAt DESC, id DESC order
export const olderThanWhere = ({
  publishedAt,
  id,
}: HistoryPosition): Prisma.RevisionSessionWhereInput => ({
  OR: [{ publishedAt: { lt: publishedAt } }, { publishedAt, id: { lt: id } }],
});

export const atOrOlderThanWhere = ({
  publishedAt,
  id,
}: HistoryPosition): Prisma.RevisionSessionWhereInput => ({
  OR: [{ publishedAt: { lt: publishedAt } }, { publishedAt, id: { lte: id } }],
});

const profileName = {
  select: { profile: { select: { firstName: true, lastName: true } } },
} as const;

export const careerHistorySessionSelect = {
  id: true,
  publishedAt: true,
  createdBy: profileName,
  reviews: {
    where: { decision: ReviewDecision.APPROVED },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { reviewer: profileName },
  },
  revisions: { select: { contentType: true } },
} satisfies Prisma.RevisionSessionSelect;

export type CareerHistorySessionRow = Prisma.RevisionSessionGetPayload<{
  select: typeof careerHistorySessionSelect;
}>;

export const summarizeChanges = (
  contentTypes: readonly ContentType[],
): string => {
  const counts = new Map<ContentType, number>();
  for (const type of contentTypes)
    counts.set(type, (counts.get(type) ?? 0) + 1);

  const parts = (Object.keys(CONTENT_TYPE_LABELS) as ContentType[])
    .filter((type) => counts.has(type))
    .map((type) => {
      const count = counts.get(type)!;
      const [singular, plural] = CONTENT_TYPE_LABELS[type];
      return `${count} ${count === 1 ? singular : plural}`;
    });

  return parts.length > 0
    ? `${parts.join(', ')} published`
    : 'Nothing published';
};

// newestVersion is the version of the page's first row
export const toCareerHistoryPage = (
  rows: readonly CareerHistorySessionRow[],
  limit: number,
  newestVersion: number,
  isFirstPage: boolean,
): CareerHistoryResponseDto => {
  const page = rows.slice(0, limit);

  const versions: CareerHistoryEntryDto[] = page.map((row, index) => ({
    version: newestVersion - index,
    publishedAt: row.publishedAt!,
    isLive: isFirstPage && index === 0,
    sessionId: row.id,
    submittedBy: displayName(row.createdBy.profile),
    approvedBy: displayName(row.reviews[0]?.reviewer.profile),
    revisionCount: row.revisions.length,
    changeSummary: summarizeChanges(row.revisions.map((r) => r.contentType)),
  }));

  const last = page.at(-1);
  return {
    versions,
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(
            { submittedAt: last.publishedAt!, id: last.id },
            CAREER_HISTORY_CURSOR,
          )
        : null,
  };
};

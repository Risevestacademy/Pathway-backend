import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  CareerStatus,
  ContentType,
  NotificationType,
  Prisma,
  ReviewDecision,
  RevisionStatus,
  Role,
  Career,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma';
import { DomainException, ROLE_RANK } from '../common';
import { AnalyticsService } from '../analytics';
import { NotificationDispatcher, type PendingEmail } from '../notifications';
import { isRoadmapChange } from './roadmap-change';
import { getStrategy, hasStrategy } from './envelope/registry';
import { orderFor } from './envelope/publish-order';
import {
  currentVersion,
  currentVersions,
  versionKey,
} from './envelope/versions';
import { rewriteTempIds } from './envelope/temp-id';
import { withoutAnswerKeys } from './envelope/snapshot-redaction';
import type {
  LinkSetDeclaration,
  PlanBlocker,
  PlanContext,
  RevisionPlan,
  RevisionStrategy,
  SectionChanges,
} from './envelope/strategy.types';
import type {
  CreateSessionDto,
  FindOpenSessionQueryDto,
  PublishResponseDto,
  RebaseResponseDto,
  ReviewResponseDto,
  SaveDraftResponseDto,
  SessionDiffResponseDto,
  SubmitResponseDto,
  RevisionSessionResponseDto,
  ValidationWarningDto,
  PublishedRevisionDto,
  RebasedRevisionSummaryDto,
  DiscardResponseDto,
  ReviewSessionDto,
  SaveDraftDto,
  SnapshotResponseDto,
} from './dto';
import { randomUUID } from 'node:crypto';
import {
  InReviewSessionsQueryDto,
  InReviewSessionsResponseDto,
  InReviewSessionSummaryDto,
} from './dto/in-review-sessions.dto';
import {
  ApprovedSessionsQueryDto,
  ApprovedSessionsResponseDto,
  ApprovedSessionSummaryDto,
} from './dto/approved-sessions.dto';
import {
  SessionReviewDto,
  SessionReviewsResponseDto,
} from './dto/session-reviews.dto';
import { MineSessionsResponseDto } from './dto/mine-sessions.dto';

// ─────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────

/** Statuses that are considered "open" for the find-open-session query. */
export const OPEN_SESSION_STATUSES: RevisionStatus[] = [
  RevisionStatus.DRAFT,
  RevisionStatus.IN_REVIEW,
];

const NO_PATHWAY_STEPS = 'NO_PATHWAY_STEPS';

/** The one status that `findOpenSession` returns. */
const FIND_OPEN_STATUS: RevisionStatus = RevisionStatus.DRAFT;

const REVISION_SUMMARY_SELECT = {
  id: true,
  contentType: true,
  contentId: true,
  status: true,
  baseVersion: true,
  updatedAt: true,
} as const;

const SESSION_SELECT = {
  id: true,
  contextType: true,
  contextId: true,
  status: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  submittedAt: true,
  publishedAt: true,
  createdCareer: true,
  revisions: {
    select: REVISION_SUMMARY_SELECT,
    orderBy: [{ contentType: 'asc' as const }, { contentId: 'asc' as const }],
  },
};

interface Actor {
  id: string;
  role: Role;
}

// ─────────────────────────────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────────────────────────────

@Injectable()
export class PublishingService {
  private readonly logger = new Logger(PublishingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  // ───────────────────────────────────────────────────────────────────
  // createSession
  // ───────────────────────────────────────────────────────────────────

  async createSession(
    dto: CreateSessionDto,
    actorUserId: string,
  ): Promise<RevisionSessionResponseDto> {
    if (!hasStrategy(dto.contextType)) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_CONTENT_TYPE',
        `No strategy registered for content type "${dto.contextType}"`,
      );
    }

    // Friendly pre-check, ONLY for the case where contextId is known.
    // When contextId is null, no pre-check is possible: the real contextId
    // is generated inside the transaction (ensureContextRoot), and the
    // authoritative "is there already an open session?" check runs after
    // that, under the Career FOR UPDATE. A pre-check with `contextId: null`
    // would translate to `contextId: undefined` in Prisma (skip filter) and
    // falsely match any open session this user has on ANY career.
    if (dto.contextId !== null) {
      const existing = await this.prisma.revisionSession.findFirst({
        where: {
          contextType: dto.contextType,
          contextId: dto.contextId,
          createdById: actorUserId,
          status: { in: OPEN_SESSION_STATUSES },
        },
        select: SESSION_SELECT,
      });
      if (existing) {
        this.logger.warn(
          {
            contextType: dto.contextType,
            actorUserId,
            reason: 'SESSION_ALREADY_OPEN',
          },
          'Session creation rejected',
        );
        throw new DomainException(
          HttpStatus.CONFLICT,
          'SESSION_ALREADY_OPEN',
          'An open session already exists for this context',
          { sessionId: existing.id },
        );
      }
    }

    const session = await this.prisma.$transaction(async (tx) => {
      // createSession's only non-strategy write: it may create the context
      // root (a DRAFT Career row) when contextId is null. This is deliberate
      // for T0.4 — the career aggregate is whole, and there is no `CAREER`
      // strategy method for "create the root row from nothing". T1's split
      // moves this into per-strategy `createRoot` if it needs to.
      const contextId = await this.ensureContextRoot(
        tx,
        dto.contextType,
        dto.contextId,
        dto.initialSnapshot,
      );

      // Serialise concurrent createSession calls for the same context root.
      // The Career row is the natural sentinel (it always exists by now for
      // CAREER; for other types, we fall back to an advisory lock keyed by
      // contextType+contextId+actor). The race is benign — a 409 is the
      // correct outcome, not data loss — but we close it anyway because it's
      // cheap. See ADR / service comment.
      await tx.$queryRaw`
        SELECT id FROM "Career" WHERE id = ${contextId} FOR UPDATE
      `;

      const open = await tx.revisionSession.findFirst({
        where: {
          contextType: dto.contextType,
          contextId,
          createdById: actorUserId,
          status: { in: OPEN_SESSION_STATUSES },
        },
        select: { id: true },
      });
      if (open) {
        return { conflict: open.id } as const;
      }

      const createdCareer =
        dto.contextId === null && dto.contextType === 'CAREER';

      return tx.revisionSession.create({
        data: {
          contextType: dto.contextType,
          contextId,
          createdById: actorUserId,
          createdCareer,
        },
        select: SESSION_SELECT,
      });
    });

    if ('conflict' in session) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        'SESSION_ALREADY_OPEN',
        'An open session already exists for this context',
        { sessionId: session.conflict },
      );
    }

    this.analytics.capture('revision_session_created', actorUserId, {
      sessionId: session.id,
      contextType: session.contextType,
      contextId: session.contextId,
    });

    this.logger.log(
      { sessionId: session.id, contextType: session.contextType, actorUserId },
      'Revision session created',
    );

    return this.toSessionResponse(session);
  }

  // ───────────────────────────────────────────────────────────────────
  // findOpenSession
  // ───────────────────────────────────────────────────────────────────

  async findOpenSession(
    query: FindOpenSessionQueryDto,
    actorUserId: string,
  ): Promise<RevisionSessionResponseDto | null> {
    const session = await this.prisma.revisionSession.findFirst({
      where: {
        contextType: query.contextType,
        contextId: query.contextId,
        createdById: actorUserId,
        status: FIND_OPEN_STATUS,
      },
      select: SESSION_SELECT,
    });
    return session ? this.toSessionResponse(session) : null;
  }

  // ───────────────────────────────────────────────────────────────────
  // getSession
  // ───────────────────────────────────────────────────────────────────

  async getSession(
    sessionId: string,
    actor: Actor,
  ): Promise<RevisionSessionResponseDto> {
    const session = await this.prisma.revisionSession.findUnique({
      where: { id: sessionId },
      select: SESSION_SELECT,
    });
    if (!session) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        'SESSION_NOT_FOUND',
        'Session not found',
      );
    }
    this.assertCanViewSession(session, actor);
    return this.toSessionResponse(session);
  }

  // ───────────────────────────────────────────────────────────────────
  // saveDraft
  // ───────────────────────────────────────────────────────────────────

  async saveDraft(
    sessionId: string,
    dto: SaveDraftDto,
    actorUserId: string,
  ): Promise<SaveDraftResponseDto> {
    // Strategy existence is checked before the tx for a clean 400.
    for (const change of dto.changes) {
      if (!hasStrategy(change.contentType)) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          'UNSUPPORTED_CONTENT_TYPE',
          `No strategy registered for content type "${change.contentType}"`,
        );
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.DRAFT) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }
      if (session.createdById !== actorUserId) {
        return { failure: 'NOT_SESSION_CREATOR' } as const;
      }

      // Current versions, one query per root. Small N (one per changed model),
      // and the count is indexed by (contentType, contentId).
      const currentVersions = new Map<string, number>();
      const versionKey = (ct: ContentType, cid: string) => `${ct}:${cid}`;
      for (const change of dto.changes) {
        const k = versionKey(change.contentType, change.contentId);
        if (currentVersions.has(k)) continue;
        currentVersions.set(
          k,
          await currentVersion(tx, change.contentType, change.contentId),
        );
      }

      // Validation warnings — never fail the save (submit hard-fails).
      const validation: ValidationWarningDto[] = [];
      for (const change of dto.changes) {
        const strategy = getStrategy(change.contentType);
        const problems = strategy.validate(change.snapshot);
        if (problems.length > 0) {
          validation.push({
            contentType: change.contentType,
            contentId: change.contentId,
            problems,
          });
        }
      }

      // Upsert each change.
      for (const change of dto.changes) {
        const baseVersion = currentVersions.get(
          versionKey(change.contentType, change.contentId),
        )!;
        const revisionCareerId =
          session.contextType === 'CAREER' ? session.contextId : null;
        await tx.contentRevision.upsert({
          where: {
            sessionId_contentType_contentId: {
              sessionId: session.id,
              contentType: change.contentType,
              contentId: change.contentId,
            },
          },
          create: {
            sessionId: session.id,
            contentType: change.contentType,
            contentId: change.contentId,
            careerId: revisionCareerId,
            baseVersion,
            snapshot: change.snapshot as Prisma.InputJsonValue,
            status: session.status,
            createdById: actorUserId,
          },
          update: {
            baseVersion,
            snapshot: change.snapshot as Prisma.InputJsonValue,
            status: session.status,
            updatedAt: new Date(),
          },
        });
      }

      // Replace semantics: delete revisions not in the payload.
      const keepKeys = dto.changes.map((c) => ({
        contentType: c.contentType,
        contentId: c.contentId,
      }));
      await tx.contentRevision.deleteMany({
        where: {
          sessionId: session.id,
          NOT: { OR: keepKeys },
        },
      });

      const saved = await tx.revisionSession.findUniqueOrThrow({
        where: { id: session.id },
        select: SESSION_SELECT,
      });
      return { session: saved, validation };
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId);
    }

    this.logger.log(
      { sessionId, actorUserId, revisionCount: dto.changes.length },
      'Draft saved',
    );

    return {
      ...this.toSessionResponse(result.session),
      validation: result.validation,
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // submit
  // ───────────────────────────────────────────────────────────────────

  async submit(sessionId: string, actor: Actor): Promise<SubmitResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.DRAFT) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }

      const revisions = await tx.contentRevision.findMany({
        where: { sessionId: session.id },
        select: {
          id: true,
          contentType: true,
          contentId: true,
          baseVersion: true,
          snapshot: true,
        },
        orderBy: [{ contentType: 'asc' }, { contentId: 'asc' }],
      });

      if (revisions.length === 0) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }

      // 1. Structural validation. Hard-fail.
      const validationProblems: Array<{
        revisionId: string;
        contentType: ContentType;
        contentId: string;
        problems: string[];
      }> = [];
      for (const rev of revisions) {
        const problems = getStrategy(rev.contentType).validate(rev.snapshot);
        if (problems.length > 0) {
          validationProblems.push({
            revisionId: rev.id,
            contentType: rev.contentType,
            contentId: rev.contentId,
            problems,
          });
        }
      }
      if (validationProblems.length > 0) {
        return {
          failure: 'VALIDATION_FAILED',
          details: { problems: validationProblems },
        } as const;
      }

      // 2. Plan + blockers. Hard-fail.
      const blockers: Array<
        PlanBlocker & {
          revisionId: string;
          contentType: ContentType;
          contentId: string;
        }
      > = [];
      const staleRevisions: Array<{
        revisionId: string;
        contentType: ContentType;
        contentId: string;
        baseVersion: number;
        currentVersion: number;
      }> = [];

      for (const rev of revisions) {
        const strategy = getStrategy(rev.contentType);
        const live = await strategy.loadLive(tx, rev.contentId);
        const plan = strategy.plan(live, rev.snapshot, rev.baseVersion, {
          contextType: session.contextType,
          contextId: session.contextId,
        });
        for (const b of plan.blockers) {
          blockers.push({
            ...b,
            revisionId: rev.id,
            contentType: rev.contentType,
            contentId: rev.contentId,
          });
        }

        // 3. Staleness.
        const current = await currentVersion(
          tx,
          rev.contentType,
          rev.contentId,
        );
        if (strategy.isStale(rev.baseVersion, current)) {
          staleRevisions.push({
            revisionId: rev.id,
            contentType: rev.contentType,
            contentId: rev.contentId,
            baseVersion: rev.baseVersion,
            currentVersion: current,
          });
        }
      }

      if (blockers.length > 0) {
        return { failure: 'PLAN_BLOCKED', details: { blockers } } as const;
      }
      if (staleRevisions.length > 0) {
        return {
          failure: 'SESSION_STALE',
          details: { stale: staleRevisions },
        } as const;
      }

      // 4. Transition session + revisions together.
      const now = new Date();
      const updated = await tx.revisionSession.update({
        where: { id: session.id },
        data: {
          status: RevisionStatus.IN_REVIEW,
          submittedAt: now,
        },
        select: SESSION_SELECT,
      });
      await tx.contentRevision.updateMany({
        where: { sessionId: session.id },
        data: { status: RevisionStatus.IN_REVIEW },
      });

      return { session: updated, revisionCount: revisions.length };
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId, result.details);
    }

    this.analytics.capture('revision_session_submitted', actor.id, {
      sessionId: result.session.id,
      contextType: result.session.contextType,
      contextId: result.session.contextId,
      revisionCount: result.revisionCount,
    });

    this.logger.log(
      { sessionId, actorUserId: actor.id, revisionCount: result.revisionCount },
      'Session submitted',
    );

    return this.toSessionResponse(result.session);
  }

  // ───────────────────────────────────────────────────────────────────
  // buildDiff
  // ───────────────────────────────────────────────────────────────────

  async buildDiff(
    sessionId: string,
    actor: Actor,
  ): Promise<SessionDiffResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await tx.revisionSession.findUnique({
        where: { id: sessionId },
        select: SESSION_SELECT,
      });
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;

      const revisions = await tx.contentRevision.findMany({
        where: { sessionId: session.id },
        select: {
          id: true,
          contentType: true,
          contentId: true,
          baseVersion: true,
          snapshot: true,
          createdBy: {
            select: {
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: [{ contentType: 'asc' }, { contentId: 'asc' }],
      });

      // Resolve per-root live versions and per-revision plans.
      const baseVersions: number[] = [];
      const liveVersions: number[] = [];
      let stale = false;
      const allBlockers: PlanBlocker[] = [];
      const allAdvisories: PlanBlocker[] = []; // same shape, different array
      const sections: SectionChanges[] = [];

      const plannedRevisions: Array<{
        rev: (typeof revisions)[number];
        strategy: RevisionStrategy;
        plan: RevisionPlan;
        current: number;
      }> = [];

      for (const rev of revisions) {
        const strategy = getStrategy(rev.contentType);
        const live = await strategy.loadLive(tx, rev.contentId);
        const plan = strategy.plan(live, rev.snapshot, rev.baseVersion, {
          contextType: session.contextType,
          contextId: session.contextId,
        });
        const current = await currentVersion(
          tx,
          rev.contentType,
          rev.contentId,
        );

        baseVersions.push(rev.baseVersion);
        liveVersions.push(current);
        if (strategy.isStale(rev.baseVersion, current)) stale = true;

        allBlockers.push(...plan.blockers);
        allAdvisories.push(...plan.advisories);
        plannedRevisions.push({ rev, strategy, plan, current });
      }

      const { namesById, missingLabelById } = await this.resolveLinkSetNames(
        tx,
        plannedRevisions.map(({ strategy, rev, plan }) => ({
          strategy,
          snapshot: rev.snapshot,
          plan,
        })),
      );

      for (const { rev, strategy, plan, current } of plannedRevisions) {
        const sectionChanges = await strategy.diff(plan, rev.snapshot, {
          revisionId: rev.id,
          baseVersion: rev.baseVersion,
          liveVersion: current,
          sessionId: session.id,
          namesById,
          missingLabelById,
        });
        sections.push(...sectionChanges);
      }

      const contextTitle = await this.resolveContextTitle(
        tx,
        session.contextType,
        session.contextId,
        revisions,
      );

      const submittedBy =
        revisions.length > 0
          ? [
              revisions[0].createdBy.profile?.firstName,
              revisions[0].createdBy.profile?.lastName,
            ]
              .filter((p): p is string => Boolean(p))
              .join(' ') || null
          : null;

      return {
        sessionId: session.id,
        contextType: session.contextType,
        contextId: session.contextId,
        contextTitle,
        submittedBy,
        submittedAt: session.submittedAt,
        baseVersion: baseVersions.length ? Math.max(...baseVersions) : 0,
        liveVersion: liveVersions.length ? Math.max(...liveVersions) : 0,
        stale,
        blockers: dedupeByCodeAndEntityId(allBlockers),
        advisories: dedupeByCodeAndEntityId(allAdvisories),
        sections,
      } as SessionDiffResponseDto;
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId);
    }
    this.assertCanViewSession(
      { createdById: await this.loadSessionOwner(this.prisma, sessionId) },
      actor,
    );
    return result;
  }

  // ───────────────────────────────────────────────────────────────────
  // review
  // ───────────────────────────────────────────────────────────────────

  async review(
    sessionId: string,
    reviewer: Actor,
    dto: ReviewSessionDto,
  ): Promise<ReviewResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.IN_REVIEW) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }
      if (session.createdById === reviewer.id && reviewer.role !== Role.ADMIN) {
        return { failure: 'SELF_REVIEW_NOT_ALLOWED' } as const;
      }

      // Staleness only matters for APPROVED. Rejection is always allowed.
      if (dto.decision === ReviewDecision.APPROVED) {
        const revisions = await tx.contentRevision.findMany({
          where: { sessionId: session.id },
          select: {
            id: true,
            contentType: true,
            contentId: true,
            baseVersion: true,
          },
        });
        const stale: Array<{
          revisionId: string;
          contentType: ContentType;
          contentId: string;
          baseVersion: number;
          currentVersion: number;
        }> = [];
        for (const rev of revisions) {
          const current = await currentVersion(
            tx,
            rev.contentType,
            rev.contentId,
          );
          const strategy = getStrategy(rev.contentType);
          if (strategy.isStale(rev.baseVersion, current)) {
            stale.push({
              revisionId: rev.id,
              contentType: rev.contentType,
              contentId: rev.contentId,
              baseVersion: rev.baseVersion,
              currentVersion: current,
            });
          }
        }
        if (stale.length > 0) {
          return { failure: 'SESSION_STALE', details: { stale } } as const;
        }
      }

      const nextStatus =
        dto.decision === ReviewDecision.APPROVED
          ? RevisionStatus.APPROVED
          : dto.decision === ReviewDecision.REJECTED
            ? RevisionStatus.REJECTED
            : RevisionStatus.CHANGES_REQUESTED;

      const review = await tx.review.create({
        data: {
          sessionId: session.id,
          revisionId: null,
          reviewerId: reviewer.id,
          decision: dto.decision,
          note: dto.note ?? null,
        },
        select: { id: true, createdAt: true },
      });
      await tx.revisionSession.update({
        where: { id: session.id },
        data: {
          status: nextStatus,
          approvedAt:
            nextStatus === RevisionStatus.APPROVED ? review.createdAt : null,
        },
      });
      await tx.contentRevision.updateMany({
        where: { sessionId: session.id },
        data: { status: nextStatus },
      });

      return {
        reviewId: review.id,
        createdAt: review.createdAt,
        decision: dto.decision,
        note: dto.note ?? null,
        sessionStatus: nextStatus,
        contextType: session.contextType,
        contextId: session.contextId,
      };
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId, result.details);
    }

    // Note is never sent to analytics.
    this.analytics.capture('revision_session_reviewed', reviewer.id, {
      sessionId,
      contextType: result.contextType,
      contextId: result.contextId,
      decision: result.decision,
    });

    this.logger.log(
      { sessionId, reviewerId: reviewer.id, decision: result.decision },
      'Session reviewed',
    );

    return {
      reviewId: result.reviewId,
      revisionId: null,
      decision: result.decision,
      note: result.note,
      sessionStatus: result.sessionStatus,
      createdAt: result.createdAt,
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // publish
  // ───────────────────────────────────────────────────────────────────

  async publish(sessionId: string, actor: Actor): Promise<PublishResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.APPROVED) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }

      const revisions = await tx.contentRevision.findMany({
        where: { sessionId: session.id },
        select: {
          id: true,
          contentType: true,
          contentId: true,
          baseVersion: true,
          snapshot: true,
        },
        orderBy: [{ contentType: 'asc' }, { contentId: 'asc' }],
      });

      if (revisions.length === 0) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }

      // isCreate per ruling #I: session.createdCareer, not row-existence.
      const isCreate = session.createdCareer;
      const createOrder = orderFor(true);
      const deleteOrder = orderFor(false);

      const createPos = new Map<ContentType, number>();
      createOrder.forEach((ct, i) => createPos.set(ct, i));
      const deletePos = new Map<ContentType, number>();
      deleteOrder.forEach((ct, i) => deletePos.set(ct, i));

      for (const rev of revisions) {
        if (
          !createPos.has(rev.contentType) ||
          !deletePos.has(rev.contentType)
        ) {
          throw new DomainException(
            HttpStatus.INTERNAL_SERVER_ERROR,
            'UNKNOWN_CONTENT_TYPE_IN_PUBLISH',
            `Content type "${rev.contentType}" has no position in the publish order`,
          );
        }
      }

      const isDeleteSnapshot = (snap: unknown): boolean =>
        typeof snap === 'object' &&
        snap !== null &&
        (snap as Record<string, unknown>).deleted === true;

      const sorted = [...revisions].sort((a, b) => {
        if (isCreate) {
          const pa = createPos.get(a.contentType)!;
          const pb = createPos.get(b.contentType)!;
          return pa !== pb ? pa - pb : a.contentId.localeCompare(b.contentId);
        }
        // In update sessions: deletes run first (leaves -> parents),
        // then creates & updates run (parents -> leaves) so tempIdMap resolves FKs.
        const aDel = isDeleteSnapshot(a.snapshot);
        const bDel = isDeleteSnapshot(b.snapshot);
        if (aDel !== bDel) return aDel ? -1 : 1;

        const posMap = aDel ? deletePos : createPos;
        const pa = posMap.get(a.contentType)!;
        const pb = posMap.get(b.contentType)!;
        if (pa !== pb) return pa - pb;
        return a.contentId.localeCompare(b.contentId);
      });
      for (const rev of sorted) {
        await getStrategy(rev.contentType).lock(tx, rev.contentId);
      }

      // ── Staleness re-check. READ-ONLY. No writes here. ──
      // A stale session must return SESSION_STALE with the transaction
      // committing zero rows. Every write below happens after this gate.
      for (const rev of sorted) {
        const current = await currentVersion(
          tx,
          rev.contentType,
          rev.contentId,
        );
        const strategy = getStrategy(rev.contentType);
        if (strategy.isStale(rev.baseVersion, current)) {
          return {
            failure: 'SESSION_STALE',
            details: {
              stale: [
                {
                  revisionId: rev.id,
                  contentType: rev.contentType,
                  contentId: rev.contentId,
                  baseVersion: rev.baseVersion,
                  currentVersion: current,
                },
              ],
            },
          } as const;
        }
      }

      // ── Apply loop. All writes happen here, after the staleness gate. ──
      const tempIdMap = new Map<string, string>();
      const published: PublishedRevisionDto[] = [];
      let roadmapChanged = false;

      for (const rev of sorted) {
        const strategy = getStrategy(rev.contentType);

        // 1. Rewrite temp IDs against the accumulated map.
        const rewrittenSnapshot = rewriteTempIds(
          rev.snapshot,
          strategy.tempIdFields,
          tempIdMap,
        );

        const ctx: PlanContext = {
          contextType: session.contextType,
          contextId: session.contextId,
        };

        // 2. Load + plan.
        const live = await strategy.loadLive(tx, rev.contentId);
        const plan: RevisionPlan = strategy.plan(
          live,
          rewrittenSnapshot,
          rev.baseVersion,
          ctx,
        );
        if (plan.blockers.length > 0) {
          this.throwSessionFailure('PLAN_BLOCKED', sessionId, {
            blockers: plan.blockers,
          });
        }
        if (plan.operations.some(isRoadmapChange)) roadmapChanged = true;

        // 4. Apply.
        const applyResult = await strategy.apply(
          tx,
          plan,
          live,
          rev.contentId,
          ctx,
        );
        for (const [tempId, realId] of applyResult.createdIds) {
          tempIdMap.set(tempId, realId);
        }

        // 5. Bump Career.version per published revision, post-apply.
        //    A mid-loop failure rolls this back with the rest of the tx.
        //    For a create, also transition Career to PUBLISHED + publishedAt.
        if (session.contextType === 'CAREER') {
          await tx.career.update({
            where: { id: session.contextId },
            data: {
              version: { increment: 1 },
              ...(session.createdCareer
                ? { status: CareerStatus.PUBLISHED, publishedAt: new Date() }
                : {}),
            },
          });
        }

        // 6. Publish event for the revision's root.
        //    For a create, the strategy returned the real id keyed by the
        //    contentId itself (e.g. new-1 -> real-resource-uuid). The publish
        //    event must use the real id, not the temp one, because the count
        //    is what `currentVersion` returns for the root going forward.
        const realId =
          applyResult.createdIds.get(rev.contentId) ?? rev.contentId;
        await tx.contentRevisionPublishEvent.create({
          data: {
            contentType: rev.contentType,
            contentId: realId,
            revisionId: rev.id,
          },
        });

        // 7. Nested roots touched (T0.4: career returns []; T1 will return
        //    the pathway/step roots the career snapshot's nested content owns).
        const nestedRoots = strategy.nestedRootsTouched(plan);
        for (const ref of nestedRoots) {
          const nestedRealId = tempIdMap.get(ref.contentId) ?? ref.contentId;
          await tx.contentRevisionPublishEvent.create({
            data: {
              contentType: ref.contentType,
              contentId: nestedRealId,
              revisionId: rev.id,
            },
          });
        }

        // 8. Mark the revision PUBLISHED.
        await tx.contentRevision.update({
          where: { id: rev.id },
          data: {
            status: RevisionStatus.PUBLISHED,
            publishedAt: new Date(),
          },
        });

        published.push({
          contentType: rev.contentType,
          contentId: rev.contentId,
          ...(realId !== rev.contentId ? { realId } : {}),
        });
      }

      // After every apply, so a session that adds or removes steps is judged
      // on the result
      if (session.contextType === 'CAREER')
        await this.assertPublishedCareerHasSteps(
          tx,
          session.contextId,
          sessionId,
        );

      // Once per publish, however many revisions changed steps
      const roadmapUpdate =
        roadmapChanged && session.contextType === 'CAREER'
          ? await this.notifyRoadmapUpdated(tx, session.contextId)
          : null;

      // ── Session transition. Once, after all applies. ──
      const now = new Date();
      await tx.revisionSession.update({
        where: { id: session.id },
        data: {
          status: RevisionStatus.PUBLISHED,
          publishedAt: now,
        },
      });

      return {
        sessionId: session.id,
        status: RevisionStatus.PUBLISHED,
        publishedAt: now,
        idMap: Object.fromEntries(tempIdMap),
        published,
        contextType: session.contextType,
        contextId: session.contextId,
        roadmapUpdate,
      };
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId, result.details);
    }

    if (result.roadmapUpdate) {
      this.logger.log(
        {
          event: NotificationType.ROADMAP_UPDATED,
          recipientCount: result.roadmapUpdate.recipientCount,
        },
        'Roadmap update notifications written',
      );
      this.sendRoadmapEmails(sessionId, result.roadmapUpdate.pendingEmails);
    }

    this.analytics.capture('revision_session_published', actor.id, {
      sessionId: result.sessionId,
      contextType: result.contextType,
      contextId: result.contextId,
      revisionCount: result.published.length,
    });

    this.logger.log(
      {
        sessionId,
        actorUserId: actor.id,
        revisionCount: result.published.length,
      },
      'Session published',
    );

    return {
      sessionId: result.sessionId,
      status: result.status,
      publishedAt: result.publishedAt,
      idMap: result.idMap,
      published: result.published,
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // discard
  // ───────────────────────────────────────────────────────────────────

  async discard(
    sessionId: string,
    actorUserId: string,
  ): Promise<DiscardResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.DRAFT) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }
      if (session.createdById !== actorUserId) {
        return { failure: 'NOT_SESSION_CREATOR' } as const;
      }

      // Delete the session (cascades revisions via sessionId FK).
      await tx.revisionSession.delete({ where: { id: session.id } });

      // If this session created the DRAFT Career row, delete it too.
      // Defensive: only if still DRAFT (someone might have promoted it).
      if (session.createdCareer) {
        const career = await tx.career.findUnique({
          where: { id: session.contextId },
          select: { id: true, status: true },
        });
        if (career && career.status === CareerStatus.DRAFT) {
          await tx.career.delete({ where: { id: career.id } });
        }
      }

      return { ok: true } as const;
    });

    if ('failure' in result) {
      if (result.failure === 'NOT_SESSION_CREATOR') {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          'NOT_SESSION_CREATOR',
          'Only the session creator can discard it',
        );
      }
      this.throwSessionFailure(result.failure, sessionId);
    }

    this.logger.log({ sessionId, actorUserId }, 'Session discarded');
    return { message: 'Draft discarded' };
  }

  // ───────────────────────────────────────────────────────────────────
  // rebase
  // ───────────────────────────────────────────────────────────────────

  async rebase(
    sessionId: string,
    actorUserId: string,
  ): Promise<RebaseResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await this.lockSession(tx, sessionId);
      if (!session) return { failure: 'SESSION_NOT_FOUND' } as const;
      if (session.status !== RevisionStatus.DRAFT) {
        return { failure: 'INVALID_SESSION_STATE' } as const;
      }
      if (session.createdById !== actorUserId) {
        return { failure: 'NOT_SESSION_CREATOR' } as const;
      }

      const revisions = await tx.contentRevision.findMany({
        where: { sessionId: session.id },
        select: {
          id: true,
          contentType: true,
          contentId: true,
          baseVersion: true,
        },
        orderBy: [{ contentType: 'asc' }, { contentId: 'asc' }],
      });

      let rebasedCount = 0;
      const summaries: RebasedRevisionSummaryDto[] = [];

      for (const rev of revisions) {
        const current = await currentVersion(
          tx,
          rev.contentType,
          rev.contentId,
        );
        const wasStale = rev.baseVersion < current;
        if (wasStale) {
          await tx.contentRevision.update({
            where: { id: rev.id },
            data: { baseVersion: current },
          });
          rebasedCount++;
        }
        summaries.push({
          id: rev.id,
          contentType: rev.contentType,
          contentId: rev.contentId,
          status: RevisionStatus.DRAFT,
          baseVersion: wasStale ? current : rev.baseVersion,
          updatedAt: new Date(),
          wasStale,
        });
      }

      return {
        sessionId: session.id,
        rebased: rebasedCount > 0,
        rebasedCount,
        revisions: summaries,
        contextType: session.contextType,
        contextId: session.contextId,
      };
    });

    if ('failure' in result) {
      this.throwSessionFailure(result.failure, sessionId);
    }

    if (result.rebased) {
      this.analytics.capture('revision_session_rebased', actorUserId, {
        sessionId: result.sessionId,
        contextType: result.contextType,
        contextId: result.contextId,
        rebasedCount: result.rebasedCount,
      });
    }

    this.logger.log(
      {
        sessionId,
        actorUserId,
        rebased: result.rebased,
        rebasedCount: result.rebasedCount,
      },
      'Session rebase',
    );

    return {
      sessionId: result.sessionId,
      rebased: result.rebased,
      revisions: result.revisions,
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // getSnapshots
  // ───────────────────────────────────────────────────────────────────

  /**
   * The raw saved snapshots for a session, one per revision.
   *
   * Passthrough: returns exactly what is stored on ContentRevision.snapshot,
   * except that answer keys (`withoutAnswerKeys`) are removed for anyone but
   * the creator and ADMIN. No strategy calls, no live state, no locks, no
   * plan. This is the editor's view of "what did I save"; reviewers use
   * buildDiff instead.
   *
   * Authorization: creator or REVIEWER+ (same as getSession / buildDiff).
   * No status restriction: a CHANGES_REQUESTED or PUBLISHED session's
   * snapshots are readable, because the correction and history workflows
   * need them.
   */
  async getSnapshots(
    sessionId: string,
    actor: Actor,
  ): Promise<SnapshotResponseDto> {
    const session = await this.prisma.revisionSession.findUnique({
      where: { id: sessionId },
      select: { id: true, createdById: true },
    });
    if (!session) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        'SESSION_NOT_FOUND',
        'Session not found',
      );
    }
    this.assertCanViewSession(session, actor);

    const revisions = await this.prisma.contentRevision.findMany({
      where: { sessionId: session.id },
      select: {
        id: true,
        contentType: true,
        contentId: true,
        snapshot: true,
        updatedAt: true,
      },
      orderBy: [{ contentType: 'asc' as const }, { contentId: 'asc' as const }],
    });

    this.logger.log(
      { sessionId, actorUserId: actor.id, revisionCount: revisions.length },
      'Session snapshots read',
    );

    const canSeeAnswerKeys =
      session.createdById === actor.id || actor.role === Role.ADMIN;

    return {
      sessionId: session.id,
      snapshots: revisions.map((r) => {
        const snapshot = r.snapshot as Record<string, unknown>;
        return {
          revisionId: r.id,
          contentType: r.contentType,
          contentId: r.contentId,
          snapshot: canSeeAnswerKeys
            ? snapshot
            : withoutAnswerKeys(r.contentType, snapshot),
          updatedAt: r.updatedAt,
        };
      }),
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // get in-review sessions
  // ───────────────────────────────────────────────────────────────────

  async listInReviewSessions(
    query: InReviewSessionsQueryDto,
  ): Promise<InReviewSessionsResponseDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.revisionSession.findMany({
        where: {
          status: 'IN_REVIEW',
          ...(cursor
            ? {
                OR: [
                  { submittedAt: { gt: cursor.submittedAt } },
                  { submittedAt: cursor.submittedAt, id: { gt: cursor.id } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          contextType: true,
          contextId: true,
          submittedAt: true,
          revisions: {
            select: {
              id: true,
              contentType: true,
              contentId: true,
              baseVersion: true,
              snapshot: true,
              createdBy: {
                select: {
                  profile: { select: { firstName: true, lastName: true } },
                },
              },
            },
          },
        },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });

      const hasNext = rows.length > limit;
      const page = hasNext ? rows.slice(0, limit) : rows;

      const out: InReviewSessionSummaryDto[] = [];
      for (const s of page) {
        // Resolve context title: same helper buildDiff uses.
        // `s.revisions` carries `snapshot` so `titleFor` can use the fast path.
        const contextTitle = await this.resolveContextTitle(
          tx,
          s.contextType,
          s.contextId,
          s.revisions,
        );

        // Stale: any revision behind its root.
        // One `currentVersion` query per revision — acceptable for a page of
        // ~20. Batch into a single groupBy over ContentRevisionPublishEvent if
        // the page size grows past ~50.
        let stale = false;
        for (const rev of s.revisions) {
          const current = await currentVersion(
            tx,
            rev.contentType,
            rev.contentId,
          );
          if (rev.baseVersion < current) {
            stale = true;
            break;
          }
        }

        const first = s.revisions[0]?.createdBy.profile;
        const submittedBy = first
          ? [first.firstName, first.lastName].filter(Boolean).join(' ') || null
          : null;

        out.push({
          id: s.id,
          contextType: s.contextType,
          contextId: s.contextId,
          contextTitle,
          // An IN_REVIEW session always has submittedAt set (submit() writes
          // it). The non-null assertion is safe; the schema's nullability is
          // for DRAFT sessions.
          submittedAt: s.submittedAt!,
          submittedBy,
          revisionCount: s.revisions.length,
          stale,
        });
      }

      const last = page[page.length - 1];
      const nextCursor =
        hasNext && last
          ? encodeCursor({ submittedAt: last.submittedAt!, id: last.id })
          : null;

      return { sessions: out, nextCursor };
    });
  }

  async listApprovedSessions(
    query: ApprovedSessionsQueryDto,
  ): Promise<ApprovedSessionsResponseDto> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor
      ? decodeCursor(query.cursor, APPROVED_QUEUE)
      : null;

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.revisionSession.findMany({
        where: {
          status: RevisionStatus.APPROVED,
          approvedAt: { not: null },
          ...(cursor
            ? {
                OR: [
                  { approvedAt: { gt: cursor.submittedAt } },
                  { approvedAt: cursor.submittedAt, id: { gt: cursor.id } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          contextType: true,
          contextId: true,
          submittedAt: true,
          approvedAt: true,
          createdBy: {
            select: {
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          revisions: {
            select: {
              id: true,
              contentType: true,
              contentId: true,
              baseVersion: true,
              snapshot: true,
            },
          },
          reviews: {
            where: { decision: ReviewDecision.APPROVED },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              reviewer: {
                select: {
                  profile: { select: { firstName: true, lastName: true } },
                },
              },
            },
          },
        },
        orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });

      const hasNext = rows.length > limit;
      const page = hasNext ? rows.slice(0, limit) : rows;

      const versions = await currentVersions(
        tx,
        page.flatMap((s) => s.revisions),
      );

      const out: ApprovedSessionSummaryDto[] = [];
      for (const s of page) {
        const contextTitle = await this.resolveContextTitle(
          tx,
          s.contextType,
          s.contextId,
          s.revisions,
        );

        out.push({
          id: s.id,
          contextType: s.contextType,
          contextId: s.contextId,
          contextTitle,
          submittedAt: s.submittedAt!,
          approvedAt: s.approvedAt!,
          submittedBy: displayName(s.createdBy.profile),
          approvedBy: displayName(s.reviews[0]?.reviewer.profile),
          revisionCount: s.revisions.length,
          stale: s.revisions.some(
            (rev) =>
              rev.baseVersion <
              (versions.get(versionKey(rev.contentType, rev.contentId)) ?? 0),
          ),
        });
      }

      const last = page[page.length - 1];
      const nextCursor =
        hasNext && last
          ? encodeCursor(
              { submittedAt: last.approvedAt!, id: last.id },
              APPROVED_QUEUE,
            )
          : null;

      return { sessions: out, nextCursor };
    });
  }

  // ───────────────────────────────────────────────────────────────────
  // Get reviews
  // ───────────────────────────────────────────────────────────────────

  async getSessionReviews(
    sessionId: string,
    actor: Actor,
  ): Promise<SessionReviewsResponseDto> {
    const session = await this.prisma.revisionSession.findUnique({
      where: { id: sessionId },
      select: { id: true, createdById: true },
    });
    if (!session) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        'SESSION_NOT_FOUND',
        'Session not found',
      );
    }
    this.assertCanViewSession(session, actor);

    const reviews = await this.prisma.review.findMany({
      where: { sessionId: session.id },
      select: {
        id: true,
        decision: true,
        note: true,
        createdAt: true,
        reviewer: {
          select: { profile: { select: { firstName: true, lastName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted: SessionReviewDto[] = reviews.map((r) => {
      const p = r.reviewer.profile;
      const reviewer = p
        ? [p.firstName, p.lastName].filter(Boolean).join(' ') || null
        : null;
      return {
        id: r.id,
        decision: r.decision as SessionReviewDto['decision'],
        note: r.note,
        reviewer,
        createdAt: r.createdAt,
      };
    });

    return {
      sessionId: session.id,
      reviews: formatted,
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // List my sessions
  // ───────────────────────────────────────────────────────────────────

  async listMySessions(
    contextType: ContentType,
    contextId: string,
    actorUserId: string,
  ): Promise<MineSessionsResponseDto> {
    const sessions = await this.prisma.revisionSession.findMany({
      where: { contextType, contextId, createdById: actorUserId },
      select: {
        id: true,
        status: true,
        createdAt: true,
        submittedAt: true,
        publishedAt: true,
        _count: { select: { revisions: true } },
        reviews: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            decision: true,
            note: true,
            createdAt: true,
            reviewer: {
              select: {
                profile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      sessions: sessions.map((s) => {
        const r = s.reviews[0];
        const p = r?.reviewer.profile;
        const reviewer = p
          ? [p.firstName, p.lastName].filter(Boolean).join(' ') || null
          : null;

        return {
          id: s.id,
          status: s.status,
          createdAt: s.createdAt,
          submittedAt: s.submittedAt,
          publishedAt: s.publishedAt,
          revisionCount: s._count.revisions,
          latestReview: r
            ? {
                decision: r.decision,
                note: r.note,
                reviewer,
                createdAt: r.createdAt,
              }
            : null,
        };
      }),
    };
  }

  // ───────────────────────────────────────────────────────────────────
  // Helpers
  // ───────────────────────────────────────────────────────────────────

  /**
   * Seed or verify the context root for a new session.
   *
   * - contextId non-null: verify the root exists. (CAREER → Career row.)
   * - contextId null + CAREER: require initialSnapshot, validate it, extract
   *   the required Career columns, create the DRAFT row from them. The
   *   snapshot is NOT persisted here; the first saveDraft creates the
   *   ContentRevision.
   * - contextId null + non-CAREER: unsupported in v1.
   *
   * Returns the context root's id.
   */
  private async ensureContextRoot(
    tx: Prisma.TransactionClient,
    contextType: ContentType,
    contextId: string | null,
    initialSnapshot: Record<string, unknown> | undefined,
  ): Promise<string> {
    if (contextId !== null) {
      if (contextType === 'CAREER') {
        const exists = await tx.career.findUnique({
          where: { id: contextId },
          select: { id: true },
        });
        if (!exists) {
          throw new DomainException(
            HttpStatus.NOT_FOUND,
            'SESSION_NOT_FOUND',
            'Career not found for the given contextId',
          );
        }
      }
      return contextId;
    }

    if (contextType !== 'CAREER') {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_CONTENT_TYPE',
        `Creating a new root via contextId=null is only supported for CAREER in v1 (got "${contextType}")`,
      );
    }

    if (!initialSnapshot) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'initialSnapshot is required when creating a new career via contextId=null',
      );
    }

    // Validate the initial snapshot structurally. This is the one place
    // validate() is a hard gate outside submit: the Career row cannot be
    // created without its required columns, so an invalid snapshot would
    // produce an unfillable row.
    const strategy = getStrategy(contextType);
    const problems = strategy.validate(initialSnapshot);
    if (problems.length > 0) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'initialSnapshot failed validation',
        { problems },
      );
    }

    // Extract required Career columns from the snapshot.
    // The career strategy's snapshot shape: { career: { title, slug,
    // description, fieldId, ... }, ... }. Field names here mirror the
    // Career model's columns.
    const career = (initialSnapshot as { career?: Record<string, unknown> })
      .career;
    if (
      !career ||
      typeof career.title !== 'string' ||
      typeof career.slug !== 'string' ||
      typeof career.description !== 'string' ||
      typeof career.fieldId !== 'string'
    ) {
      // Strategy.validate already checks these, so this is defence in depth.
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'initialSnapshot.career is missing required fields',
      );
    }

    const id = randomUUID();
    await tx.career.create({
      data: {
        id,
        status: CareerStatus.DRAFT,
        version: 1,
        title: career.title,
        slug: career.slug,
        description: career.description,
        fieldId: career.fieldId,
        roleSummary:
          typeof career.roleSummary === 'string' ? career.roleSummary : null,
        targetLevels: Array.isArray(career.targetLevels)
          ? (career.targetLevels as Career['targetLevels'])
          : [],
        exampleActivities: Array.isArray(career.exampleActivities)
          ? (career.exampleActivities as string[])
          : [],
        typicalEducationNote:
          typeof career.typicalEducationNote === 'string'
            ? career.typicalEducationNote
            : null,
        certificationsNote:
          typeof career.certificationsNote === 'string'
            ? career.certificationsNote
            : null,
      },
    });
    return id;
  }

  /** Lock a session row FOR UPDATE. Returns null if missing. */
  private async lockSession(
    tx: Prisma.TransactionClient,
    sessionId: string,
  ): Promise<{
    id: string;
    contextType: ContentType;
    contextId: string;
    status: RevisionStatus;
    createdById: string;
    createdCareer: boolean;
  } | null> {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        contextType: ContentType;
        contextId: string;
        status: RevisionStatus;
        createdById: string;
        createdCareer: boolean;
      }>
    >`SELECT "id", "contextType", "contextId", "status", "createdById", "createdCareer"
       FROM "RevisionSession" WHERE "id" = ${sessionId} FOR UPDATE`;
    return rows[0] ?? null;
  }

  private assertCanViewSession(
    session: { createdById: string },
    actor: Actor,
  ): void {
    const isCreator = session.createdById === actor.id;
    const isReviewerOrAbove =
      (ROLE_RANK[actor.role] ?? -1) >= ROLE_RANK[Role.REVIEWER];
    if (!isCreator && !isReviewerOrAbove) {
      this.logger.warn(
        { actorUserId: actor.id, reason: 'FORBIDDEN' },
        'Session view denied',
      );
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Only the creator or a reviewer can view this session',
      );
    }
  }

  private async loadSessionOwner(
    prisma: PrismaService,
    sessionId: string,
  ): Promise<string> {
    const row = await prisma.revisionSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: { createdById: true },
    });
    return row.createdById;
  }

  private async resolveContextTitle(
    tx: Prisma.TransactionClient,
    contextType: ContentType,
    contextId: string,
    revisions: Array<{
      contentType: ContentType;
      contentId: string;
      snapshot: Prisma.JsonValue;
    }>,
  ): Promise<string> {
    // 1. strategy.titleFor on the context-type revision's snapshot.
    const contextRevision = revisions.find(
      (r) => r.contentType === contextType,
    );
    if (contextRevision) {
      try {
        const title = getStrategy(contextType).titleFor(
          contextRevision.snapshot,
        );
        if (title && title !== 'Unknown') return title;
      } catch {
        // fall through
      }
    }
    // 2. Direct query for a CAREER context.
    if (contextType === 'CAREER') {
      const career = await tx.career.findUnique({
        where: { id: contextId },
        select: { title: true },
      });
      if (career?.title) return career.title;
    }
    // 3. Fallback.
    return contextId;
  }

  private toSessionResponse(session: {
    id: string;
    contextType: ContentType;
    contextId: string;
    status: RevisionStatus;
    createdCareer: boolean;
    createdById: string;
    createdAt: Date;
    updatedAt: Date;
    submittedAt: Date | null;
    publishedAt: Date | null;
    revisions: Array<{
      id: string;
      contentType: ContentType;
      contentId: string;
      status: RevisionStatus;
      baseVersion: number;
      updatedAt: Date;
    }>;
  }): RevisionSessionResponseDto {
    return {
      id: session.id,
      contextType: session.contextType,
      contextId: session.contextId,
      status: session.status,
      createdById: session.createdById,
      createdCareer: session.createdCareer,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      submittedAt: session.submittedAt,
      publishedAt: session.publishedAt,
      revisions: session.revisions.map((r) => ({
        id: r.id,
        contentType: r.contentType,
        contentId: r.contentId,
        status: r.status,
        baseVersion: r.baseVersion,
        updatedAt: r.updatedAt,
      })),
    };
  }

  // Savers of a live career, in the publish transaction; a retired career is skipped
  private async notifyRoadmapUpdated(
    tx: Prisma.TransactionClient,
    careerId: string,
  ): Promise<{ recipientCount: number; pendingEmails: PendingEmail[] } | null> {
    const career = await tx.career.findUnique({
      where: { id: careerId },
      select: {
        title: true,
        status: true,
        pathway: { select: { id: true } },
        savedByUsers: { select: { userId: true } },
      },
    });
    if (!career?.pathway || career.status === CareerStatus.RETIRED) return null;

    const recipientUserIds = career.savedByUsers.map(({ userId }) => userId);
    const pendingEmails = await this.dispatcher.roadmapUpdated(
      {
        careerId,
        careerTitle: career.title,
        pathwayId: career.pathway.id,
        recipientUserIds,
      },
      tx,
    );
    return { recipientCount: recipientUserIds.length, pendingEmails };
  }

  // After the commit, and never awaited: a failed email must not fail the publish
  private sendRoadmapEmails(
    sessionId: string,
    pendingEmails: PendingEmail[],
  ): void {
    if (pendingEmails.length === 0) return;

    void this.dispatcher
      .sendPendingEmails(pendingEmails)
      .catch((error: unknown) => {
        this.logger.warn(
          {
            sessionId,
            reason: 'EMAIL_DISPATCH_FAILED',
            error: error instanceof Error ? error.name : 'Unknown',
          },
          'Roadmap notification email failed',
        );
      });
  }

  // Throws inside the publish transaction, so every apply rolls back
  private async assertPublishedCareerHasSteps(
    tx: Prisma.TransactionClient,
    careerId: string,
    sessionId: string,
  ): Promise<void> {
    const career = await tx.career.findUnique({
      where: { id: careerId },
      select: {
        status: true,
        pathway: { select: { _count: { select: { steps: true } } } },
      },
    });
    if (career?.status !== CareerStatus.PUBLISHED) return;

    if ((career.pathway?._count.steps ?? 0) > 0) return;

    this.logger.warn({ careerId, code: NO_PATHWAY_STEPS }, 'Publish blocked');
    this.throwSessionFailure('PLAN_BLOCKED', sessionId, {
      blockers: [
        {
          code: NO_PATHWAY_STEPS,
          message: 'Career must have at least one pathway step',
          section: 'steps',
          entityId: careerId,
        } satisfies PlanBlocker,
      ],
    });
  }

  private throwSessionFailure(
    failure: string | undefined,
    sessionId: string,
    details?: unknown,
  ): never {
    const code = failure ?? 'INTERNAL_ERROR';
    const safeDetails =
      details !== null && typeof details === 'object'
        ? (details as Record<string, unknown>)
        : undefined;
    switch (code) {
      case 'SESSION_NOT_FOUND':
        throw new DomainException(
          HttpStatus.NOT_FOUND,
          'SESSION_NOT_FOUND',
          'Session not found',
        );
      case 'INVALID_SESSION_STATE':
        throw new DomainException(
          HttpStatus.CONFLICT,
          'INVALID_SESSION_STATE',
          'The session is not in a state that allows this operation',
          { sessionId },
        );
      case 'SESSION_STALE':
        throw new DomainException(
          HttpStatus.CONFLICT,
          'SESSION_STALE',
          'One or more revisions are stale; rebase before continuing',
          safeDetails,
        );
      case 'VALIDATION_FAILED':
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'One or more revisions failed validation',
          safeDetails,
        );
      case 'PLAN_BLOCKED':
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          'PLAN_BLOCKED',
          'One or more revisions have blockers',
          safeDetails,
        );
      case 'SELF_REVIEW_NOT_ALLOWED':
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          'SELF_REVIEW_NOT_ALLOWED',
          'Reviewers cannot review their own sessions unless they are ADMIN',
        );
      case 'NOT_SESSION_CREATOR':
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          'NOT_SESSION_CREATOR',
          'Only the session creator can perform this action',
        );
      default:
        throw new DomainException(
          HttpStatus.INTERNAL_SERVER_ERROR,
          'INTERNAL_ERROR',
          `Unhandled session failure: ${code}`,
        );
    }
  }

  private async resolveLinkSetNames(
    tx: Prisma.TransactionClient,
    entries: ReadonlyArray<{
      strategy: RevisionStrategy;
      snapshot: unknown;
      plan: RevisionPlan;
    }>,
  ): Promise<{
    namesById: Map<string, string>;
    missingLabelById: Map<string, string>;
  }> {
    const idsByEntity: Record<LinkSetDeclaration['entity'], Set<string>> = {
      SKILL: new Set(),
      RESOURCE: new Set(),
      CAREER: new Set(),
    };
    const missingLabelById = new Map<string, string>();

    const record = (
      id: string,
      entity: LinkSetDeclaration['entity'],
      missingLabel: string,
    ) => {
      idsByEntity[entity].add(id);
      if (!missingLabelById.has(id)) {
        missingLabelById.set(id, missingLabel);
      }
    };

    for (const { strategy, snapshot, plan } of entries) {
      if (!strategy.linkSetDeclarations?.length) continue;

      if (snapshot && typeof snapshot === 'object') {
        const snap = snapshot as Record<string, unknown>;
        for (const decl of strategy.linkSetDeclarations) {
          const raw = snap[decl.snapshotField];
          if (!Array.isArray(raw)) continue;

          for (const item of raw) {
            let id: string | undefined;
            if (typeof item === 'string') {
              id = item;
            } else if (
              item &&
              typeof item === 'object' &&
              typeof (item as { skillId?: unknown }).skillId === 'string'
            ) {
              id = (item as { skillId: string }).skillId;
            }
            if (id) record(id, decl.entity, decl.missingLabel);
          }
        }
      }

      // Also collect IDs from link/unlink ops so removed items get display names too.
      const defaultDecl = strategy.linkSetDeclarations[0];
      for (const op of plan.operations) {
        if ((op.kind === 'link' || op.kind === 'unlink') && op.entityId) {
          const decl =
            strategy.linkSetDeclarations.find(
              (d) =>
                (d.entity === 'SKILL' &&
                  op.section.toLowerCase().includes('skill')) ||
                (d.entity === 'RESOURCE' &&
                  op.section.toLowerCase().includes('resource')) ||
                (d.entity === 'CAREER' &&
                  op.section.toLowerCase().includes('career')),
            ) ?? defaultDecl;
          record(op.entityId, decl.entity, decl.missingLabel);
        }
      }
    }

    const namesById = new Map<string, string>();

    if (idsByEntity.SKILL.size > 0) {
      const rows = await tx.skill.findMany({
        where: { id: { in: [...idsByEntity.SKILL] } },
        select: { id: true, name: true },
      });
      for (const r of rows) namesById.set(r.id, r.name);
    }

    if (idsByEntity.RESOURCE.size > 0) {
      const rows = await tx.resource.findMany({
        where: { id: { in: [...idsByEntity.RESOURCE] } },
        select: { id: true, title: true },
      });
      for (const r of rows) namesById.set(r.id, r.title);
    }

    if (idsByEntity.CAREER.size > 0) {
      const rows = await tx.career.findMany({
        where: { id: { in: [...idsByEntity.CAREER] } },
        select: { id: true, title: true },
      });
      for (const r of rows) namesById.set(r.id, r.title);
    }

    return { namesById, missingLabelById };
  }
}

const APPROVED_QUEUE = 'approved';

export const encodeCursor = (
  c: { submittedAt: Date; id: string },
  queue?: string,
): string =>
  Buffer.from(
    JSON.stringify({ s: c.submittedAt.toISOString(), i: c.id, q: queue }),
  ).toString('base64url');

export const decodeCursor = (
  s: string,
  queue?: string,
): { submittedAt: Date; id: string } => {
  try {
    const parsed = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as {
      s?: unknown;
      i?: unknown;
      q?: unknown;
    };
    if (typeof parsed.s !== 'string' || typeof parsed.i !== 'string') {
      throw new Error('cursor shape');
    }
    if (parsed.q !== queue) {
      throw new Error('cursor queue');
    }
    const submittedAt = new Date(parsed.s);
    if (Number.isNaN(submittedAt.getTime())) {
      throw new Error('cursor date');
    }
    return { submittedAt, id: parsed.i };
  } catch {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      'INVALID_CURSOR',
      'Cursor is malformed. Omit it to start from the first page.',
    );
  }
};

// ─────────────────────────────────────────────────────────────────────
// Small helpers
// ─────────────────────────────────────────────────────────────────────

export function displayName(
  profile:
    { firstName: string | null; lastName: string | null } | null | undefined,
): string | null {
  if (!profile) return null;
  return (
    [profile.firstName, profile.lastName].filter(Boolean).join(' ') || null
  );
}

function dedupeByCodeAndEntityId<T extends { code: string; entityId?: string }>(
  items: T[],
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = `${item.code}:${item.entityId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

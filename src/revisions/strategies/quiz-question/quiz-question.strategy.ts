import type { Prisma } from '../../../generated/prisma/client';
import type {
  ApplyResult,
  ContentRef,
  DiffContext,
  PlanContext,
  RevisionPlan,
  RevisionStrategy,
  SectionChanges,
  TempIdField,
} from '../../envelope/strategy.types';
import { isRevisionStale } from '../../envelope/strategy.types';
import { applyQuizQuestionPlan } from './quiz-question.apply';
import { QUIZ_QUESTION_STRATEGY_FIELD_LABELS } from './quiz-question.config';
import { findSnapshotProblems } from './quiz-question.consistency';
import { quizQuestionDiffSections } from './quiz-question.diff';
import { loadLiveQuizQuestion, lockQuizQuestion } from './quiz-question.live';
import { buildQuizQuestionPlan } from './quiz-question.plan';
import type {
  LiveQuizQuestionForPlan,
  QuizQuestionSnapshot,
} from './quiz-question.types';

const TITLE_MAX_LENGTH = 60;

/**
 * Owns the QuizQuestion row (prompt, stepId, the correctIndex answer key) and
 * its QuizOption rows, which have no ContentType of their own. `stepId` is a
 * nullable scalar FK, so it does not own PathwayStep. `quizId` is the parent
 * FK and `order` is not editable; a changed order is a plan blocker.
 *
 * STAGE_QUIZ has no strategy: sessions here target an existing question, so
 * its quiz row already exists. Creating the StageQuiz for a stage's first
 * question is deferred with question creation; that ticket finds the quiz by
 * the session's stageId, creates it if missing, and uses its id as quizId.
 */
export class QuizQuestionRevisionStrategy implements RevisionStrategy<QuizQuestionSnapshot> {
  readonly contentType = 'QUIZ_QUESTION' as const;
  readonly contentTypeLabel = 'Quiz Question';
  readonly sectionLabel = 'Quiz Questions';
  readonly fieldLabels = QUIZ_QUESTION_STRATEGY_FIELD_LABELS;
  readonly tempIdFields: readonly TempIdField[] = [];

  validate(snapshot: QuizQuestionSnapshot): string[] {
    return findSnapshotProblems(snapshot);
  }

  async loadLive(
    tx: Prisma.TransactionClient,
    contentId: string,
  ): Promise<LiveQuizQuestionForPlan | null> {
    return loadLiveQuizQuestion(tx, contentId);
  }

  async lock(tx: Prisma.TransactionClient, contentId: string): Promise<void> {
    await lockQuizQuestion(tx, contentId);
  }

  plan(
    live: LiveQuizQuestionForPlan | null,
    snapshot: QuizQuestionSnapshot,
    _baseVersion: number,
    _ctx?: PlanContext,
  ): RevisionPlan {
    if (!live) {
      return {
        operations: [],
        blockers: [
          {
            code: 'QUIZ_QUESTION_NOT_FOUND',
            message: 'Quiz question not found',
            section: 'quizQuestions',
          },
        ],
        advisories: [],
        stale: false,
      };
    }

    const built = buildQuizQuestionPlan({ live, snapshot });
    return {
      operations: built.operations,
      blockers: built.blockers,
      advisories: [],
      stale: false,
    };
  }

  async diff(
    plan: RevisionPlan,
    snapshot: QuizQuestionSnapshot,
    _ctx: DiffContext,
  ): Promise<SectionChanges[]> {
    return quizQuestionDiffSections(plan, snapshot, this.titleFor(snapshot));
  }

  async apply(
    tx: Prisma.TransactionClient,
    plan: RevisionPlan,
    _live: LiveQuizQuestionForPlan | null,
    contentId: string,
    _ctx?: PlanContext,
  ): Promise<ApplyResult> {
    return applyQuizQuestionPlan(tx, plan, contentId);
  }

  isStale(baseVersion: number, currentVersion: number): boolean {
    return isRevisionStale(baseVersion, currentVersion);
  }

  titleFor(entity: unknown): string {
    if (!entity || typeof entity !== 'object') return 'Unknown';
    const prompt = (entity as Record<string, unknown>).prompt;
    if (typeof prompt !== 'string' || prompt.length === 0) return 'Unknown';

    return prompt.length > TITLE_MAX_LENGTH
      ? `${prompt.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`
      : prompt;
  }

  nestedRootsTouched(_plan: RevisionPlan): ContentRef[] {
    return [];
  }
}

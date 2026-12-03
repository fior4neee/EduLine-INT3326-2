import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService, Tx } from '../../common/database/prisma.service';
import { AppException } from '../../common/errors/app.exception';
import { parsePublicId, toPublicId } from '../../common/ids/public-id';
import { CacheService } from '../../common/cache/cache.service';
import { OutboxService } from '../../events/outbox.service';
import { AccessPolicyService } from '../access/access-policy.service';
import { ProgressService } from '../progress/progress.service';
import { ScoringService } from '../scoring/scoring.service';

// Network delay allowed after expiresAt when saving answers (quiz-submission-design.md §3).
export const GRACE_MS = 30_000;

export interface AnswerInput {
  questionId: string;
  selectedOptionIndex?: number | null;
}

const quizInclude = {
  questions: { orderBy: { sortOrder: 'asc' } },
  lesson: { select: { id: true, isPreview: true } },
  course: { select: { id: true, visibility: true } },
} as const satisfies Prisma.QuizInclude;
type LessonQuiz = Prisma.QuizGetPayload<{ include: typeof quizInclude }>;
type AttemptRow = Prisma.QuizAttemptGetPayload<{ include: { answers: true } }>;

const fail = (status: HttpStatus, code: string, message: string) => new AppException(status, code, message);
const quizNotFound = () => fail(HttpStatus.NOT_FOUND, 'QUIZ_NOT_FOUND', 'Quiz not found.');
const attemptNotFound = () => fail(HttpStatus.NOT_FOUND, 'ATTEMPT_NOT_FOUND', 'Quiz attempt not found.');
const attemptClosed = () =>
  fail(HttpStatus.CONFLICT, 'ATTEMPT_CLOSED', 'This attempt is already submitted or past its time limit.');
// The quiz, its questions and its course's visibility, cached between requests
// (week 9: a quiz peak reads them on every save). Safe because questions cannot
// change once an attempt exists, and every edit to the quiz, its lesson or its
// course clears the cache (CacheService.invalidateCatalog).
const QUIZ_CACHE_SECONDS = 300;
const notAllowed = () =>
  fail(HttpStatus.FORBIDDEN, 'QUIZ_NOT_ALLOWED', 'Only a student with an active enrollment can take this quiz.');

// Quizzes that fill a Quiz lesson (docs/quiz-submission-design.md). Course final
// quizzes are QuizzesService (M4) and answer 404 here.
//
// Questions are sent only inside an attempt, so a timed quiz cannot be read
// before the clock starts. Results say which answers were right, never which
// option is correct, so answers cannot be passed on for later attempts.
@Injectable()
export class LessonQuizzesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessPolicyService,
    private readonly scoring: ScoringService,
    private readonly progress: ProgressService,
    private readonly outbox: OutboxService,
    private readonly cache: CacheService,
  ) {}

  // Students: the quiz summary and their own attempts. Course staff: the full quiz
  // with correct answers.
  async get(user: AuthUser, quizId: number) {
    const quiz = await this.findViewable(user, quizId);
    const isStaff = await this.access.isCourseStaff(user, quiz.courseId);
    if (isStaff) return { ...this.summary(quiz), questions: this.questions(quiz, true) };

    await this.finalizeExpired(user.id, quiz);
    const attempts = await this.prisma.quizAttempt.findMany({
      where: { quizId, userId: user.id },
      orderBy: { startedAt: 'asc' },
    });
    const submitted = attempts.filter((a) => a.status === 'Submitted');
    const open = attempts.find((a) => a.status === 'InProgress') ?? null;
    const best = submitted.reduce<(typeof submitted)[number] | null>(
      (b, a) => (b === null || (a.score ?? 0) > (b.score ?? 0) ? a : b),
      null,
    );
    return {
      ...this.summary(quiz),
      attemptsUsed: submitted.length,
      attemptsRemaining: quiz.maxAttempts === null ? null : Math.max(0, quiz.maxAttempts - submitted.length),
      passed: submitted.some((a) => a.passed),
      canStart: (await this.access.canParticipate(user, quiz.course)) &&
        (open !== null || quiz.maxAttempts === null || submitted.length < quiz.maxAttempts),
      openAttempt: open ? { id: toPublicId('attempt', open.id), expiresAt: open.expiresAt } : null,
      bestResult: best ? this.totals(best) : null,
      attempts: submitted.map((a) => this.totals(a)),
    };
  }

  // Start, or resume the open attempt. Idempotent (§3 Start).
  async start(user: AuthUser, quizId: number) {
    const quiz = await this.findViewable(user, quizId);
    if (!(await this.access.canParticipate(user, quiz.course))) throw notAllowed();
    await this.finalizeExpired(user.id, quiz);

    const open = await this.findOpen(quizId, user.id);
    if (open) return this.attemptView(open, quiz);

    const used = await this.prisma.quizAttempt.count({ where: { quizId, userId: user.id, status: 'Submitted' } });
    if (quiz.maxAttempts !== null && used >= quiz.maxAttempts) {
      throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'MAX_ATTEMPTS_REACHED', 'You have used all attempts for this quiz.');
    }
    const startedAt = new Date();
    try {
      const attempt = await this.prisma.quizAttempt.create({
        data: {
          quizId,
          userId: user.id,
          startedAt,
          expiresAt: quiz.timeLimitMinutes ? new Date(startedAt.getTime() + quiz.timeLimitMinutes * 60_000) : null,
          answers: { create: quiz.questions.map((q) => ({ questionId: q.id })) },
        },
        include: { answers: true },
      });
      return this.attemptView(attempt, quiz);
    } catch (err) {
      // Partial unique index: a concurrent start won the race. Return its attempt.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.findOpen(quizId, user.id);
        if (winner) return this.attemptView(winner, quiz);
      }
      throw err;
    }
  }

  // Save some or all answers. Only the caller's open attempt, before the deadline.
  // Each answer is one UPDATE that applies only while the attempt is open, so a
  // submit or the deadline in between cannot be missed (no check-then-write).
  async saveAnswers(user: AuthUser, attemptId: number, answers: AnswerInput[]) {
    const { attempt, quiz } = await this.ownAttempt(user, attemptId);
    if (!(await this.access.canParticipate(user, quiz.course))) throw notAllowed();
    const updates = this.parseAnswers(quiz, answers);
    const deadline = new Date(Date.now() - GRACE_MS);
    if (attempt.status !== 'InProgress' || (attempt.expiresAt !== null && attempt.expiresAt <= deadline)) {
      throw attemptClosed();
    }

    const open: Prisma.QuizAttemptWhereInput = {
      status: 'InProgress',
      OR: [{ expiresAt: null }, { expiresAt: { gt: deadline } }],
    };
    const writes = [...updates].map(([questionId, selectedOptionIndex]) =>
      this.prisma.attemptAnswer.updateMany({
        where: { attemptId, questionId, attempt: open },
        data: { selectedOptionIndex },
      }),
    );
    // The usual autosave sends one answer: one statement, no transaction.
    const results = writes.length === 1 ? [await writes[0]] : await this.prisma.$transaction(writes);
    // Every question has an answer row from the start, so 0 rows means it closed meanwhile.
    if (results.some((r) => r.count === 0)) throw attemptClosed();

    // The response is built from what was just written instead of reading it back.
    const saved = {
      ...attempt,
      answers: attempt.answers.map((a) =>
        updates.has(a.questionId) ? { ...a, selectedOptionIndex: updates.get(a.questionId)! } : a,
      ),
    };
    return this.attemptView(saved, quiz);
  }

  // Optionally save final answers, then submit. A second submit returns the same
  // result (§3 Submit). Passing completes the Quiz lesson for progress (M3).
  async submit(user: AuthUser, attemptId: number, answers: AnswerInput[] = []) {
    const { attempt, quiz } = await this.ownAttempt(user, attemptId);
    if (attempt.status === 'InProgress') {
      if (!(await this.access.canParticipate(user, quiz.course))) throw notAllowed();
      if (answers.length > 0) {
        const late = attempt.expiresAt !== null && attempt.expiresAt.getTime() + GRACE_MS < Date.now();
        // Answers sent after the deadline are ignored; the saved ones are scored (§3 Rules).
        if (!late) await this.saveAnswers(user, attemptId, answers);
      }
      await this.prisma.$transaction((tx) => this.finalize(tx, attemptId, quiz), { timeout: 10_000 });
    }
    return this.attemptView(await this.loadAttempt(attemptId), quiz);
  }

  // The caller's own attempt, or any attempt for course staff.
  async getAttempt(user: AuthUser, attemptId: number) {
    const attempt = await this.loadAttempt(attemptId).catch(() => null);
    if (!attempt) throw attemptNotFound();
    const quiz = await this.findLessonQuiz(attempt.quizId);
    const isOwner = attempt.userId === user.id;
    if (!isOwner && !(await this.access.isCourseStaff(user, quiz.courseId))) throw attemptNotFound();
    if (isOwner && attempt.status === 'InProgress') {
      await this.finalizeExpired(user.id, quiz);
      return this.attemptView(await this.loadAttempt(attemptId), quiz);
    }
    return this.attemptView(attempt, quiz);
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  // Claims the attempt (the conditional update is the lock), scores the saved
  // answers and, on a pass, completes the lesson. Does nothing if already submitted.
  private async finalize(tx: Tx, attemptId: number, quiz: LessonQuiz): Promise<void> {
    const claimed = await tx.quizAttempt.updateMany({
      where: { id: attemptId, status: 'InProgress' },
      data: { status: 'Submitted', submittedAt: new Date() },
    });
    if (claimed.count === 0) return;

    const attempt = await tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { answers: true } });
    const scored = this.scoring.score(quiz.questions, attempt.answers);
    // One UPDATE per distinct points value (usually 0 and the question's points),
    // not one per answer: fewer round trips at the quiz peak (week 9).
    const idsByPoints = new Map<number, number[]>();
    for (const row of scored.perAnswer) idsByPoints.set(row.points, [...(idsByPoints.get(row.points) ?? []), row.id]);
    for (const [pointsAwarded, ids] of idsByPoints) {
      await tx.attemptAnswer.updateMany({ where: { id: { in: ids } }, data: { pointsAwarded } });
    }
    const passed = this.scoring.isPassed(scored.score, scored.maxScore, quiz.passingScorePercentage);
    await tx.quizAttempt.update({
      where: { id: attemptId },
      data: { score: scored.score, maxScore: scored.maxScore, passed },
    });
    await this.outbox.add(tx, 'QUIZ_SUBMITTED', {
      attemptId: toPublicId('attempt', attemptId),
      quizId: toPublicId('quiz', quiz.id),
      courseId: toPublicId('course', quiz.courseId),
      userId: attempt.userId,
      score: scored.score,
      maxScore: scored.maxScore,
      passed,
      isFinalQuiz: false,
    });
    if (passed && quiz.lessonId !== null) {
      await this.progress.markLessonCompleted(
        { userId: attempt.userId, courseId: quiz.courseId, lessonId: quiz.lessonId },
        tx,
      );
    }
  }

  // No cron job: an open attempt past its deadline is submitted the next time the
  // student opens the quiz, starts again or reads the attempt (§3 Expired attempts).
  private async finalizeExpired(userId: string, quiz: LessonQuiz): Promise<void> {
    const expired = await this.prisma.quizAttempt.findFirst({
      where: { quizId: quiz.id, userId, status: 'InProgress', expiresAt: { lt: new Date(Date.now() - GRACE_MS) } },
      select: { id: true },
    });
    if (expired) await this.prisma.$transaction((tx) => this.finalize(tx, expired.id, quiz), { timeout: 10_000 });
  }

  private async findLessonQuiz(quizId: number): Promise<LessonQuiz> {
    const quiz = await this.cache.wrap(`lesson-quiz:${quizId}`, QUIZ_CACHE_SECONDS, () =>
      this.prisma.quiz.findUnique({ where: { id: quizId }, include: quizInclude }),
    );
    if (!quiz || quiz.lessonId === null || !quiz.lesson) throw quizNotFound();
    return quiz;
  }

  // 404 unless the caller may open the quiz's lesson.
  private async findViewable(user: AuthUser, quizId: number): Promise<LessonQuiz> {
    const quiz = await this.findLessonQuiz(quizId);
    if (!(await this.access.canSeeCourse(user, quiz.course))) throw quizNotFound();
    if (!(await this.access.canViewLesson(user, quiz.course, quiz.lesson!))) {
      throw fail(HttpStatus.FORBIDDEN, 'LESSON_LOCKED', 'Enroll in the course to take this quiz.');
    }
    return quiz;
  }

  private async ownAttempt(user: AuthUser, attemptId: number) {
    const attempt = await this.prisma.quizAttempt.findUnique({ where: { id: attemptId }, include: { answers: true } });
    if (!attempt || attempt.userId !== user.id) throw attemptNotFound();
    const quiz = await this.findLessonQuiz(attempt.quizId).catch(() => {
      throw attemptNotFound();
    });
    return { attempt, quiz };
  }

  private findOpen(quizId: number, userId: string) {
    return this.prisma.quizAttempt.findFirst({
      where: { quizId, userId, status: 'InProgress' },
      include: { answers: true },
    });
  }

  private loadAttempt(attemptId: number): Promise<AttemptRow> {
    return this.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { answers: true } });
  }

  // questionId → selected option, validated against this quiz.
  private parseAnswers(quiz: LessonQuiz, answers: AnswerInput[]): Map<number, number | null> {
    const byId = new Map(quiz.questions.map((q) => [q.id, q]));
    const out = new Map<number, number | null>();
    for (const a of answers) {
      const id = parsePublicId('question', a.questionId);
      const question = id === null ? undefined : byId.get(id);
      if (!question || out.has(question.id)) {
        throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'An answer refers to an unknown or repeated question.');
      }
      const choice = a.selectedOptionIndex ?? null;
      if (choice !== null && choice >= question.options.length) {
        throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'The selected option does not exist.');
      }
      out.set(question.id, choice);
    }
    return out;
  }

  private summary(quiz: LessonQuiz) {
    return {
      id: toPublicId('quiz', quiz.id),
      lessonId: toPublicId('lesson', quiz.lessonId!),
      courseId: toPublicId('course', quiz.courseId),
      title: quiz.title,
      passingScorePercentage: quiz.passingScorePercentage,
      timeLimitMinutes: quiz.timeLimitMinutes,
      maxAttempts: quiz.maxAttempts,
      questionCount: quiz.questions.length,
      maxScore: quiz.questions.reduce((sum, q) => sum + q.points, 0),
    };
  }

  private questions(quiz: LessonQuiz, includeAnswers: boolean) {
    return quiz.questions.map((q) => ({
      id: toPublicId('question', q.id),
      questionText: q.questionText,
      options: q.options,
      points: q.points,
      ...(includeAnswers ? { correctOptionIndex: q.correctOptionIndex } : {}),
    }));
  }

  private totals(a: { id: number; score: number | null; maxScore: number | null; passed: boolean | null; submittedAt: Date | null }) {
    return {
      attemptId: toPublicId('attempt', a.id),
      score: a.score,
      maxScore: a.maxScore,
      passed: a.passed,
      submittedAt: a.submittedAt,
    };
  }

  private attemptView(attempt: AttemptRow, quiz: LessonQuiz) {
    const byQuestion = new Map(attempt.answers.map((a) => [a.questionId, a]));
    const submitted = attempt.status === 'Submitted';
    return {
      id: toPublicId('attempt', attempt.id),
      quizId: toPublicId('quiz', quiz.id),
      status: attempt.status,
      startedAt: attempt.startedAt,
      expiresAt: attempt.expiresAt,
      submittedAt: attempt.submittedAt,
      questions: quiz.questions.map((q) => {
        const answer = byQuestion.get(q.id);
        return {
          id: toPublicId('question', q.id),
          questionText: q.questionText,
          options: q.options,
          points: q.points,
          selectedOptionIndex: answer?.selectedOptionIndex ?? null,
          // After submitting: whether this answer earned its points. Never the correct option.
          ...(submitted ? { correct: (answer?.pointsAwarded ?? 0) > 0, pointsAwarded: answer?.pointsAwarded ?? 0 } : {}),
        };
      }),
      result: submitted ? this.totals(attempt) : null,
    };
  }
}

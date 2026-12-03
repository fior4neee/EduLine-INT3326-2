import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../common/database/prisma.service';
import { AppException } from '../../common/errors/app.exception';
import { toPublicId, parsePublicId } from '../../common/ids/public-id';
import { OutboxService } from '../../events/outbox.service';
import { CoursesService } from '../courses/courses.service';
import { ScoringService } from '../scoring/scoring.service';

type QuestionInput = { questionText: string; options: string[]; correctOptionIndex: number; points?: number };
type QuizInput = { title: string; passingScorePercentage?: number; timeLimitMinutes?: number | null; maxAttempts?: number | null; questions: QuestionInput[] };
type AnswerInput = { questionId: string; selectedOptionIndex?: number | null };
type QuizWithQuestions = Prisma.QuizGetPayload<{ include: { questions: { orderBy: { sortOrder: 'asc' } } } }>;

const fail = (status: HttpStatus, code: string, message: string) => new AppException(status, code, message);
const notFound = () => fail(HttpStatus.NOT_FOUND, 'FINAL_QUIZ_NOT_FOUND', 'Final quiz not found.');

@Injectable()
export class QuizzesService {
  constructor(private readonly prisma: PrismaService, private readonly courses: CoursesService, private readonly scoring: ScoringService, private readonly outbox: OutboxService) {}

  async getForEditor(user: AuthUser, courseId: number) {
    await this.courses.getManageable(user, courseId);
    const quiz = await this.findFinalQuiz(courseId);
    if (!quiz) return null;
    const attemptCount = await this.prisma.quizAttempt.count({ where: { quizId: quiz.id } });
    return { ...this.toQuiz(quiz, true), locked: attemptCount > 0 };
  }

  async save(user: AuthUser, courseId: number, dto: QuizInput) {
    await this.courses.getManageable(user, courseId);
    if (!dto.questions.length) throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'QUIZ_REQUIRES_QUESTIONS', 'Add at least one question.');
    for (const q of dto.questions) {
      if (q.options.length < 2 || q.options.length > 8 || q.correctOptionIndex >= q.options.length) {
        throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUESTION_OPTIONS', 'Each question needs 2–8 options and a valid correct answer.');
      }
    }
    const existing = await this.findFinalQuiz(courseId);
    if (existing && await this.prisma.quizAttempt.count({ where: { quizId: existing.id } })) {
      throw fail(HttpStatus.CONFLICT, 'FINAL_QUIZ_ALREADY_ATTEMPTED', 'This quiz is locked because a student has started an attempt.');
    }
    const quiz = await this.prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.quiz.update({ where: { id: existing.id }, data: { title: dto.title, passingScorePercentage: dto.passingScorePercentage ?? 80, timeLimitMinutes: dto.timeLimitMinutes ?? null, maxAttempts: dto.maxAttempts ?? null } })
        : await tx.quiz.create({ data: { courseId, finalCourseId: courseId, lessonId: null, title: dto.title, passingScorePercentage: dto.passingScorePercentage ?? 80, timeLimitMinutes: dto.timeLimitMinutes ?? null, maxAttempts: dto.maxAttempts ?? null } });
      await tx.question.deleteMany({ where: { quizId: row.id } });
      await tx.question.createMany({ data: dto.questions.map((q, sortOrder) => ({ quizId: row.id, questionText: q.questionText, options: q.options, correctOptionIndex: q.correctOptionIndex, points: q.points ?? 10, sortOrder })) });
      return tx.quiz.findUniqueOrThrow({ where: { id: row.id }, include: { questions: { orderBy: { sortOrder: 'asc' } } } });
    });
    return this.toQuiz(quiz, true);
  }

  async getForStudent(user: AuthUser, courseId: number) {
    await this.assertCompletedStudent(user, courseId);
    const quiz = await this.findFinalQuiz(courseId);
    if (!quiz) return null;
    const [attempts, latest] = await Promise.all([
      this.prisma.quizAttempt.count({ where: { quizId: quiz.id, userId: user.id, status: 'Submitted' } }),
      this.prisma.quizAttempt.findFirst({ where: { quizId: quiz.id, userId: user.id, status: 'Submitted' }, orderBy: { submittedAt: 'desc' } }),
    ]);
    return { ...this.toQuiz(quiz, false), attemptsUsed: attempts, attemptsRemaining: quiz.maxAttempts === null ? null : Math.max(0, quiz.maxAttempts - attempts), latestResult: latest ? { score: latest.score, maxScore: latest.maxScore, passed: latest.passed, submittedAt: latest.submittedAt } : null };
  }

  async start(user: AuthUser, courseId: number) {
    await this.assertCompletedStudent(user, courseId);
    const quiz = await this.findFinalQuiz(courseId);
    if (!quiz) throw notFound();
    const open = await this.prisma.quizAttempt.findFirst({ where: { quizId: quiz.id, userId: user.id, status: 'InProgress' }, include: { answers: true } });
    if (open) return this.toAttempt(open, quiz);
    const used = await this.prisma.quizAttempt.count({ where: { quizId: quiz.id, userId: user.id, status: 'Submitted' } });
    if (quiz.maxAttempts !== null && used >= quiz.maxAttempts) throw fail(HttpStatus.FORBIDDEN, 'ATTEMPTS_EXHAUSTED', 'You have used all attempts for this quiz.');
    const startedAt = new Date();
    try {
      const attempt = await this.prisma.quizAttempt.create({ data: { quizId: quiz.id, userId: user.id, expiresAt: quiz.timeLimitMinutes ? new Date(startedAt.getTime() + quiz.timeLimitMinutes * 60_000) : null, answers: { create: quiz.questions.map((q) => ({ questionId: q.id })) } }, include: { answers: true } });
      return this.toAttempt(attempt, quiz);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const concurrent = await this.prisma.quizAttempt.findFirst({ where: { quizId: quiz.id, userId: user.id, status: 'InProgress' }, include: { answers: true } });
        if (concurrent) return this.toAttempt(concurrent, quiz);
      }
      throw err;
    }
  }

  async submit(user: AuthUser, attemptId: number, dto: { answers: AnswerInput[] }) {
    const attempt = await this.prisma.quizAttempt.findUnique({ where: { id: attemptId }, include: { quiz: { include: { questions: { orderBy: { sortOrder: 'asc' } } } }, answers: true } });
    if (!attempt || attempt.quiz.finalCourseId === null || attempt.userId !== user.id) throw fail(HttpStatus.NOT_FOUND, 'ATTEMPT_NOT_FOUND', 'Quiz attempt not found.');
    await this.assertCompletedStudent(user, attempt.quiz.finalCourseId);
    if (attempt.status === 'Submitted') return this.result(attempt);
    const byQuestion = new Map(attempt.quiz.questions.map((q) => [q.id, q]));
    const supplied = new Map<number, number | null>();
    for (const answer of dto.answers) {
      const questionId = parsePublicId('question', answer.questionId);
      const question = questionId === null ? undefined : byQuestion.get(questionId);
      if (!question || supplied.has(question.id)) throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'An answer references an invalid or duplicate question.');
      if (answer.selectedOptionIndex != null && answer.selectedOptionIndex >= question.options.length) throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'The selected answer is not a valid option.');
      supplied.set(question.id, answer.selectedOptionIndex ?? null);
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { answers: true } });
      if (current.status === 'Submitted') return current;
      for (const a of current.answers) await tx.attemptAnswer.update({ where: { id: a.id }, data: { selectedOptionIndex: supplied.get(a.questionId) ?? null } });
      const scoreInput = current.answers.map((a) => ({ id: a.id, questionId: a.questionId, selectedOptionIndex: supplied.get(a.questionId) ?? null }));
      const scored = this.scoring.score(attempt.quiz.questions, scoreInput);
      for (const row of scored.perAnswer) await tx.attemptAnswer.update({ where: { id: row.id }, data: { pointsAwarded: row.points } });
      const passed = this.scoring.isPassed(scored.score, scored.maxScore, attempt.quiz.passingScorePercentage);
      const changed = await tx.quizAttempt.updateMany({ where: { id: attemptId, status: 'InProgress' }, data: { status: 'Submitted', score: scored.score, maxScore: scored.maxScore, passed, submittedAt: new Date() } });
      if (!changed.count) return tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
      await this.outbox.add(tx, 'QUIZ_SUBMITTED', { attemptId: toPublicId('attempt', attemptId), quizId: toPublicId('quiz', attempt.quizId), courseId: toPublicId('course', attempt.quiz.courseId), userId: attempt.userId, score: scored.score, maxScore: scored.maxScore, passed, isFinalQuiz: true });
      return tx.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    });
    return this.result(result);
  }

  async saveAnswers(user: AuthUser, attemptId: number, dto: { answers: AnswerInput[] }) {
    const attempt = await this.prisma.quizAttempt.findUnique({ where: { id: attemptId }, include: { quiz: { include: { questions: true } }, answers: true } });
    if (!attempt || attempt.quiz.finalCourseId === null || attempt.userId !== user.id) throw fail(HttpStatus.NOT_FOUND, 'ATTEMPT_NOT_FOUND', 'Quiz attempt not found.');
    await this.assertCompletedStudent(user, attempt.quiz.finalCourseId);
    if (attempt.status !== 'InProgress') throw fail(HttpStatus.CONFLICT, 'ATTEMPT_ALREADY_SUBMITTED', 'This quiz attempt has already been submitted.');
    const questions = new Map(attempt.quiz.questions.map((q) => [q.id, q]));
    const answers = new Map(attempt.answers.map((a) => [a.questionId, a]));
    const updates = new Map<number, number | null>();
    for (const item of dto.answers) {
      const id = parsePublicId('question', item.questionId);
      const question = id === null ? undefined : questions.get(id);
      if (!question || updates.has(question.id)) throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'An answer references an invalid or duplicate question.');
      if (item.selectedOptionIndex != null && item.selectedOptionIndex >= question.options.length) throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_QUIZ_ANSWER', 'The selected answer is not a valid option.');
      updates.set(question.id, item.selectedOptionIndex ?? null);
    }
    await this.prisma.$transaction([...updates].map(([questionId, selectedOptionIndex]) => this.prisma.attemptAnswer.update({ where: { id: answers.get(questionId)!.id }, data: { selectedOptionIndex } })));
    return { saved: updates.size };
  }

  private async assertCompletedStudent(user: AuthUser, courseId: number) {
    if (user.accountType !== 'Student') throw fail(HttpStatus.FORBIDDEN, 'STUDENT_ONLY', 'Only students can take this quiz.');
    const enrollment = await this.prisma.enrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId } }, select: { status: true } });
    if (enrollment?.status !== 'Completed') throw fail(HttpStatus.FORBIDDEN, 'COURSE_NOT_COMPLETED', 'Complete the course before taking its final quiz.');
  }

  private findFinalQuiz(courseId: number): Promise<QuizWithQuestions | null> {
    return this.prisma.quiz.findUnique({ where: { finalCourseId: courseId }, include: { questions: { orderBy: { sortOrder: 'asc' } } } });
  }

  private toQuiz(quiz: QuizWithQuestions, includeAnswers: boolean) {
    return { id: toPublicId('quiz', quiz.id), courseId: toPublicId('course', quiz.courseId), title: quiz.title, passingScorePercentage: quiz.passingScorePercentage, timeLimitMinutes: quiz.timeLimitMinutes, maxAttempts: quiz.maxAttempts, questions: quiz.questions.map((q) => ({ id: toPublicId('question', q.id), questionText: q.questionText, options: q.options, points: q.points, ...(includeAnswers ? { correctOptionIndex: q.correctOptionIndex } : {}) })) };
  }

  private toAttempt(attempt: { id: number; startedAt: Date; expiresAt: Date | null; answers: { questionId: number; selectedOptionIndex: number | null }[] }, quiz: QuizWithQuestions) {
    return { attemptId: toPublicId('attempt', attempt.id), startedAt: attempt.startedAt, expiresAt: attempt.expiresAt, questions: quiz.questions.map((q) => ({ id: toPublicId('question', q.id), questionText: q.questionText, options: q.options, points: q.points, selectedOptionIndex: attempt.answers.find((a) => a.questionId === q.id)?.selectedOptionIndex ?? null })) };
  }

  private result(attempt: { id: number; score: number | null; maxScore: number | null; passed: boolean | null; submittedAt: Date | null }) {
    return { attemptId: toPublicId('attempt', attempt.id), score: attempt.score, maxScore: attempt.maxScore, passed: attempt.passed, submittedAt: attempt.submittedAt };
  }
}

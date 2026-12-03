import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth/auth-user';
import { CacheService } from '../../common/cache/cache.service';
import { PrismaService, Tx } from '../../common/database/prisma.service';
import { AppException } from '../../common/errors/app.exception';
import { toPublicId } from '../../common/ids/public-id';
import { uniqueLessonSlug } from '../content/lesson-slug';
import { CoursesService } from '../courses/courses.service';

export interface QuestionInput {
  questionText: string;
  options: string[];
  correctOptionIndex: number;
  points?: number;
}

export interface QuizSettingsInput {
  title?: string;
  passingScorePercentage?: number;
  timeLimitMinutes?: number | null;
  maxAttempts?: number | null;
}

export interface CreateLessonQuizInput extends QuizSettingsInput {
  title: string;
  estimatedDurationMinutes?: number | null;
  questions: QuestionInput[];
}

export interface UpdateLessonQuizInput extends QuizSettingsInput {
  // Replaces every question. Not allowed once a student has started an attempt.
  questions?: QuestionInput[];
}

const fail = (status: HttpStatus, code: string, message: string) => new AppException(status, code, message);

// Course staff create and edit the quiz of a Quiz lesson (rbac-matrix §4,
// "Quiz/question CRUD"). Students take it through LessonQuizzesService.
//
// A quiz is created with its lesson, like an assignment, and deleted with it
// (DELETE /lessons/{id}). Questions are saved as one list: the editor sends the
// whole quiz, so there is no half-edited state. Once any student has started an
// attempt the questions are locked, because changing them would change the
// meaning of scores already given; settings can still change.
@Injectable()
export class LessonQuizEditorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courses: CoursesService,
    private readonly cache: CacheService,
  ) {}

  async create(user: AuthUser, moduleId: number, dto: CreateLessonQuizInput) {
    const m = await this.prisma.module.findUnique({ where: { id: moduleId } });
    if (!m) throw fail(HttpStatus.NOT_FOUND, 'MODULE_NOT_FOUND', 'Module not found.');
    await this.courses.getManageable(user, m.courseId);
    assertQuestions(dto.questions);

    const quizId = await this.prisma.$transaction(async (tx) => {
      const last = await tx.lesson.findFirst({
        where: { moduleId },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      const lesson = await tx.lesson.create({
        data: {
          moduleId,
          courseId: m.courseId,
          title: dto.title,
          slug: await uniqueLessonSlug(tx, m.courseId, dto.title),
          type: 'Quiz',
          sortOrder: (last?.sortOrder ?? 0) + 1,
          estimatedDurationMinutes: dto.estimatedDurationMinutes ?? null,
        },
      });
      const quiz = await tx.quiz.create({
        data: {
          lessonId: lesson.id,
          courseId: m.courseId,
          title: dto.title,
          passingScorePercentage: dto.passingScorePercentage ?? 80,
          timeLimitMinutes: dto.timeLimitMinutes ?? null,
          maxAttempts: dto.maxAttempts ?? null,
        },
      });
      await writeQuestions(tx, quiz.id, dto.questions);
      return quiz.id;
    });
    await this.cache.invalidateCatalog();
    return this.view(quizId);
  }

  async update(user: AuthUser, quizId: number, dto: UpdateLessonQuizInput) {
    const quiz = await this.findLessonQuiz(quizId);
    await this.courses.getManageable(user, quiz.courseId);
    if (dto.questions !== undefined) {
      assertQuestions(dto.questions);
      if (await this.prisma.quizAttempt.count({ where: { quizId } })) {
        throw fail(
          HttpStatus.CONFLICT,
          'QUIZ_ALREADY_ATTEMPTED',
          'Questions cannot change after a student has started this quiz. Create a new quiz instead.',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.quiz.update({
        where: { id: quizId },
        data: {
          title: dto.title,
          passingScorePercentage: dto.passingScorePercentage,
          timeLimitMinutes: dto.timeLimitMinutes,
          maxAttempts: dto.maxAttempts,
        },
      });
      // The lesson shows the quiz's title in the outline.
      if (dto.title !== undefined) {
        await tx.lesson.update({ where: { id: quiz.lessonId! }, data: { title: dto.title } });
      }
      if (dto.questions !== undefined) {
        // Checked again inside the transaction: a student may have just started.
        if (await tx.quizAttempt.count({ where: { quizId } })) {
          throw fail(
            HttpStatus.CONFLICT,
            'QUIZ_ALREADY_ATTEMPTED',
            'Questions cannot change after a student has started this quiz. Create a new quiz instead.',
          );
        }
        await tx.question.deleteMany({ where: { quizId } });
        await writeQuestions(tx, quizId, dto.questions);
      }
    });
    await this.cache.invalidateCatalog();
    return this.view(quizId);
  }

  // Every attempt of every student, newest first (rbac-matrix: staff only).
  async listAttempts(user: AuthUser, quizId: number) {
    const quiz = await this.findLessonQuiz(quizId);
    await this.courses.getManageable(user, quiz.courseId);
    const attempts = await this.prisma.quizAttempt.findMany({
      where: { quizId },
      orderBy: { startedAt: 'desc' },
      include: { user: { select: { id: true, firstName: true, lastName: true, username: true } } },
    });
    return {
      quizId: toPublicId('quiz', quizId),
      data: attempts.map((a) => ({
        id: toPublicId('attempt', a.id),
        student: a.user,
        status: a.status,
        score: a.score,
        maxScore: a.maxScore,
        passed: a.passed,
        startedAt: a.startedAt,
        expiresAt: a.expiresAt,
        submittedAt: a.submittedAt,
      })),
    };
  }

  private async findLessonQuiz(quizId: number) {
    const quiz = await this.prisma.quiz.findUnique({ where: { id: quizId } });
    // Final quizzes have their own editor (PUT /instructor/courses/{id}/final-quiz).
    if (!quiz || quiz.lessonId === null) throw fail(HttpStatus.NOT_FOUND, 'QUIZ_NOT_FOUND', 'Quiz not found.');
    return quiz;
  }

  // The quiz as course staff see it, with correct answers.
  private async view(quizId: number) {
    const quiz = await this.prisma.quiz.findUniqueOrThrow({
      where: { id: quizId },
      include: { questions: { orderBy: { sortOrder: 'asc' } }, _count: { select: { attempts: true } } },
    });
    return {
      id: toPublicId('quiz', quiz.id),
      lessonId: toPublicId('lesson', quiz.lessonId!),
      courseId: toPublicId('course', quiz.courseId),
      title: quiz.title,
      passingScorePercentage: quiz.passingScorePercentage,
      timeLimitMinutes: quiz.timeLimitMinutes,
      maxAttempts: quiz.maxAttempts,
      // true once a student has started: questions can no longer change.
      locked: quiz._count.attempts > 0,
      questions: quiz.questions.map((q) => ({
        id: toPublicId('question', q.id),
        questionText: q.questionText,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        points: q.points,
      })),
    };
  }
}

// Same rules as the final quiz editor: 2–8 options and a correct answer that exists.
function assertQuestions(questions: QuestionInput[]): void {
  if (questions.length === 0) {
    throw fail(HttpStatus.UNPROCESSABLE_ENTITY, 'QUIZ_REQUIRES_QUESTIONS', 'Add at least one question.');
  }
  for (const q of questions) {
    if (q.options.length < 2 || q.options.length > 8 || q.correctOptionIndex >= q.options.length) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_QUESTION_OPTIONS',
        'Each question needs 2–8 options and a valid correct answer.',
      );
    }
  }
}

async function writeQuestions(tx: Tx, quizId: number, questions: QuestionInput[]): Promise<void> {
  await tx.question.createMany({
    data: questions.map((q, i) => ({
      quizId,
      questionText: q.questionText,
      options: q.options,
      correctOptionIndex: q.correctOptionIndex,
      points: q.points ?? 10,
      sortOrder: i + 1,
    })),
  });
}

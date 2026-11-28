import { Course, Lesson, User } from '@prisma/client';
import { createTestApp, enroll, makeCourse, makeQuiz, makeUser, resetDatabase, TestApp } from './helpers/app';
import { loadVmlu } from './helpers/vmlu';

// Quizzes in Quiz lessons: docs/quiz-submission-design.md §3 and its tests Q01–Q08
// (Q09 is the ScoringService unit test).
describe('lesson quizzes', () => {
  let t: TestApp;
  let instructor: User;
  let student: User;
  let course: Course;
  let lessons: Lesson[];
  let asStudent: { Authorization: string };
  let asInstructor: { Authorization: string };

  const api = (path: string) => `/api/v1${path}`;
  // 5 real VMLU questions, 10 points each; pass mark 80 % = 4 correct.
  const questions = loadVmlu('dev').slice(0, 5);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    instructor = await makeUser(t.prisma, 'Instructor');
    student = await makeUser(t.prisma);
    ({ course, lessons } = await makeCourse(t.prisma, instructor, ['Quiz', 'Text']));
    await enroll(t.prisma, student, course.id);
    asStudent = { Authorization: `Bearer ${await t.tokenFor(student)}` };
    asInstructor = { Authorization: `Bearer ${await t.tokenFor(instructor)}` };
  });

  const newQuiz = (data: { maxAttempts?: number; timeLimitMinutes?: number } = {}) =>
    makeQuiz(t.prisma, course.id, lessons[0].id, questions).then((q) =>
      Object.keys(data).length ? t.prisma.quiz.update({ where: { id: q.id }, data, include: { questions: true } }) : q,
    );
  const start = (quizId: number, who = asStudent) => t.http().post(api(`/quizzes/${quizId}/attempts`)).set(who);
  // `correct` answers right for the first n questions (by sort order), wrong for the rest.
  const answers = (attempt: { questions: { id: string }[] }, correct: number) =>
    attempt.questions.map((q, i) => ({
      questionId: q.id,
      selectedOptionIndex: i < correct ? questions[i].correctOptionIndex : (questions[i].correctOptionIndex + 1) % questions[i].options.length,
    }));

  it('Q08: students see no questions or answers outside an attempt; staff see the answer key', async () => {
    const quiz = await newQuiz();
    const mine = await t.http().get(api(`/quizzes/qz_${quiz.id}`)).set(asStudent).expect(200);
    expect(mine.body).toMatchObject({ questionCount: 5, maxScore: 50, attemptsUsed: 0, canStart: true, passed: false });
    expect(mine.body.questions).toBeUndefined();

    const attempt = (await start(quiz.id).expect(200)).body;
    expect(attempt.questions).toHaveLength(5);
    expect(JSON.stringify(attempt)).not.toContain('correctOptionIndex');

    const staff = await t.http().get(api(`/quizzes/${quiz.id}`)).set(asInstructor).expect(200);
    expect(staff.body.questions[0].correctOptionIndex).toBe(questions[0].correctOptionIndex);
  });

  it('passing completes the Quiz lesson; the result shows right/wrong but not the correct option', async () => {
    const quiz = await newQuiz();
    const attempt = (await start(quiz.id).expect(200)).body;
    await t.http().put(api(`/attempts/${attempt.id}/answers`)).set(asStudent).send({ answers: answers(attempt, 4) }).expect(200);
    const res = await t.http().post(api(`/attempts/${attempt.id}/submit`)).set(asStudent).send({}).expect(200);

    expect(res.body.result).toMatchObject({ score: 40, maxScore: 50, passed: true });
    expect(res.body.questions.map((q: { correct: boolean }) => q.correct)).toEqual([true, true, true, true, false]);
    expect(JSON.stringify(res.body)).not.toContain('correctOptionIndex');

    const progress = await t.http().get(api(`/courses/${course.id}/progress/me`)).set(asStudent).expect(200);
    expect(progress.body.completedLessonIds).toContain(`les_${lessons[0].id}`);
  });

  it('a failed attempt does not complete the lesson; answers can be sent with submit', async () => {
    const quiz = await newQuiz();
    const attempt = (await start(quiz.id).expect(200)).body;
    const res = await t
      .http()
      .post(api(`/attempts/${attempt.id}/submit`))
      .set(asStudent)
      .send({ answers: answers(attempt, 3) })
      .expect(200);
    expect(res.body.result).toMatchObject({ score: 30, passed: false });
    const progress = await t.http().get(api(`/courses/${course.id}/progress/me`)).set(asStudent).expect(200);
    expect(progress.body.completedLessonIds).not.toContain(`les_${lessons[0].id}`);
  });

  it('Q01: 10 parallel submits score once and all return the same result', async () => {
    const quiz = await newQuiz();
    const attempt = (await start(quiz.id).expect(200)).body;
    await t.http().put(api(`/attempts/${attempt.id}/answers`)).set(asStudent).send({ answers: answers(attempt, 5) }).expect(200);

    const results = await Promise.all(
      Array.from({ length: 10 }, () => t.http().post(api(`/attempts/${attempt.id}/submit`)).set(asStudent).send({})),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(new Set(results.map((r) => r.body.result.score))).toEqual(new Set([50]));
    expect(new Set(results.map((r) => r.body.submittedAt))).toHaveProperty('size', 1);
    expect(await t.prisma.quizAttempt.count({ where: { status: 'Submitted' } })).toBe(1);
  });

  it('Q02: 5 parallel starts return the same attempt', async () => {
    const quiz = await newQuiz();
    const results = await Promise.all(Array.from({ length: 5 }, () => start(quiz.id)));
    expect(results.map((r) => r.status)).toEqual(Array(5).fill(200));
    expect(new Set(results.map((r) => r.body.id))).toHaveProperty('size', 1);
    expect(await t.prisma.quizAttempt.count({ where: { status: 'InProgress' } })).toBe(1);
  });

  it('Q03: after maxAttempts submissions, starting again is refused', async () => {
    const quiz = await newQuiz({ maxAttempts: 2 });
    for (let i = 0; i < 2; i++) {
      const a = (await start(quiz.id).expect(200)).body;
      await t.http().post(api(`/attempts/${a.id}/submit`)).set(asStudent).send({}).expect(200);
    }
    const res = await start(quiz.id).expect(422);
    expect(res.body.error.code).toBe('MAX_ATTEMPTS_REACHED');
    const summary = await t.http().get(api(`/quizzes/${quiz.id}`)).set(asStudent).expect(200);
    expect(summary.body).toMatchObject({ attemptsUsed: 2, attemptsRemaining: 0, canStart: false });
  });

  it('Q04: saving after submit answers 409 ATTEMPT_CLOSED', async () => {
    const quiz = await newQuiz();
    const a = (await start(quiz.id).expect(200)).body;
    await t.http().post(api(`/attempts/${a.id}/submit`)).set(asStudent).send({}).expect(200);
    const res = await t.http().put(api(`/attempts/${a.id}/answers`)).set(asStudent).send({ answers: answers(a, 5) }).expect(409);
    expect(res.body.error.code).toBe('ATTEMPT_CLOSED');
  });

  it('Q05 + Q06: past the deadline, saving is refused and submit scores only the saved answers', async () => {
    const quiz = await newQuiz({ timeLimitMinutes: 10 });
    const a = (await start(quiz.id).expect(200)).body;
    // 3 of 5 saved in time.
    await t.http().put(api(`/attempts/${a.id}/answers`)).set(asStudent).send({ answers: answers(a, 3).slice(0, 3) }).expect(200);
    // The clock runs out (deadline + grace passed).
    await t.prisma.quizAttempt.update({ where: { id: Number(a.id.slice(4)) }, data: { expiresAt: new Date(Date.now() - 31_000) } });

    await t.http().put(api(`/attempts/${a.id}/answers`)).set(asStudent).send({ answers: answers(a, 5) }).expect(409);
    const res = await t.http().post(api(`/attempts/${a.id}/submit`)).set(asStudent).send({ answers: answers(a, 5) }).expect(200);
    expect(res.body.result).toMatchObject({ score: 30, maxScore: 50, passed: false });
  });

  it('an expired attempt nobody submitted is finished when the student comes back', async () => {
    const quiz = await newQuiz({ timeLimitMinutes: 10 });
    const a = (await start(quiz.id).expect(200)).body;
    await t.http().put(api(`/attempts/${a.id}/answers`)).set(asStudent).send({ answers: answers(a, 5) }).expect(200);
    await t.prisma.quizAttempt.update({ where: { id: Number(a.id.slice(4)) }, data: { expiresAt: new Date(Date.now() - 60_000) } });

    const summary = await t.http().get(api(`/quizzes/${quiz.id}`)).set(asStudent).expect(200);
    expect(summary.body).toMatchObject({ attemptsUsed: 1, openAttempt: null, passed: true });
    expect(summary.body.bestResult.score).toBe(50);
  });

  it('Q07 + access: another student, an unenrolled student and an instructor are refused', async () => {
    const quiz = await newQuiz();
    const a = (await start(quiz.id).expect(200)).body;

    const other = await makeUser(t.prisma);
    await enroll(t.prisma, other, course.id);
    const asOther = { Authorization: `Bearer ${await t.tokenFor(other)}` };
    await t.http().post(api(`/attempts/${a.id}/submit`)).set(asOther).send({}).expect(404);
    await t.http().get(api(`/attempts/${a.id}`)).set(asOther).expect(404);
    // Course staff can read a student's attempt.
    await t.http().get(api(`/attempts/${a.id}`)).set(asInstructor).expect(200);

    const outsider = await makeUser(t.prisma);
    const asOutsider = { Authorization: `Bearer ${await t.tokenFor(outsider)}` };
    expect((await start(quiz.id, asOutsider).expect(403)).body.error.code).toBe('LESSON_LOCKED');
    await start(quiz.id, asInstructor).expect(403);
  });

  it('a course final quiz is not reachable through the lesson quiz routes', async () => {
    const final = await t.prisma.quiz.create({
      data: { courseId: course.id, finalCourseId: course.id, lessonId: null, title: 'Final' },
    });
    await t.http().get(api(`/quizzes/${final.id}`)).set(asStudent).expect(404);
    await start(final.id).expect(404);
  });
});

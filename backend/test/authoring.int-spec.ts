import { Course, Lesson, User } from '@prisma/client';
import { createTestApp, enroll, makeCourse, makeUser, resetDatabase, TestApp } from './helpers/app';

// Week 4 (edit and reorder modules and lessons) and week 6 (lesson quiz editor,
// QUIZ_SUBMITTED event). Who may call them is tested in rbac.int-spec.ts.
describe('course authoring', () => {
  let t: TestApp;
  let instructor: User;
  let student: User;
  let course: Course;
  let lessons: Lesson[];
  let asInstructor: { Authorization: string };
  let asStudent: { Authorization: string };
  const api = (path: string) => `/api/v1${path}`;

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
    ({ course, lessons } = await makeCourse(t.prisma, instructor, ['Text', 'Video', 'Text']));
    await enroll(t.prisma, student, course.id);
    asInstructor = { Authorization: `Bearer ${await t.tokenFor(instructor)}` };
    asStudent = { Authorization: `Bearer ${await t.tokenFor(student)}` };
  });

  const outline = async () =>
    (await t.http().get(api(`/courses/${course.id}`)).set(asStudent).expect(200)).body.modules as {
      id: string;
      title: string;
      lessons: { id: string; title: string; isPreview: boolean }[];
    }[];

  describe('modules and lessons (week 4)', () => {
    it('renames a module and edits a lesson; the slug stays', async () => {
      const moduleId = lessons[0].moduleId;
      await t.http().patch(api(`/modules/mod_${moduleId}`)).set(asInstructor).send({ title: '  Tuần 1  ' }).expect(200);
      const res = await t
        .http()
        .patch(api(`/lessons/les_${lessons[0].id}`))
        .set(asInstructor)
        .send({ title: 'Biến và kiểu', textContent: 'Nội dung mới', estimatedDurationMinutes: 15, isPreview: true })
        .expect(200);
      expect(res.body).toMatchObject({ title: 'Biến và kiểu', slug: lessons[0].slug, estimatedDurationMinutes: 15, isPreview: true });

      const [m] = await outline();
      expect(m.title).toBe('Tuần 1');
      expect(m.lessons[0]).toMatchObject({ title: 'Biến và kiểu', isPreview: true });
      const lesson = await t.http().get(api(`/lessons/${lessons[0].id}`)).set(asStudent).expect(200);
      expect(lesson.body.textContent).toBe('Nội dung mới');

      // null clears; omitted keeps.
      await t.http().patch(api(`/lessons/${lessons[0].id}`)).set(asInstructor).send({ estimatedDurationMinutes: null }).expect(200);
      const row = await t.prisma.lesson.findUniqueOrThrow({ where: { id: lessons[0].id } });
      expect(row).toMatchObject({ estimatedDurationMinutes: null, title: 'Biến và kiểu', textContent: 'Nội dung mới' });
    });

    it('text content only on Text lessons; unknown fields are rejected', async () => {
      const res = await t.http().patch(api(`/lessons/${lessons[1].id}`)).set(asInstructor).send({ textContent: 'x' }).expect(422);
      expect(res.body.error.code).toBe('LESSON_TYPE_MISMATCH');
      await t.http().patch(api(`/lessons/${lessons[1].id}`)).set(asInstructor).send({ type: 'Text' }).expect(400);
      await t.http().patch(api(`/lessons/${lessons[1].id}`)).set(asInstructor).send({ title: '' }).expect(400);
    });

    it('reorders lessons and modules; the list must be complete and exact', async () => {
      const moduleId = lessons[0].moduleId;
      const [a, b, c] = lessons.map((l) => `les_${l.id}`);
      const res = await t.http().patch(api(`/modules/${moduleId}/lessons/reorder`)).set(asInstructor).send({ orderedIds: [c, a, b] }).expect(200);
      expect(res.body.map((l: { id: string }) => l.id)).toEqual([c, a, b]);
      expect((await outline())[0].lessons.map((l) => l.id)).toEqual([c, a, b]);

      for (const bad of [[a, b], [a, b, c, c], [a, b, 'les_999999'], [a, a, b]]) {
        const r = await t.http().patch(api(`/modules/${moduleId}/lessons/reorder`)).set(asInstructor).send({ orderedIds: bad }).expect(422);
        expect(r.body.error.code).toBe('ORDER_MISMATCH');
      }
      await t.http().patch(api(`/modules/${moduleId}/lessons/reorder`)).set(asInstructor).send({ orderedIds: ['abc'] }).expect(400);

      const second = (await t.http().post(api(`/courses/${course.id}/modules`)).set(asInstructor).send({ title: 'Tuần 2' }).expect(201)).body;
      await t.http().patch(api(`/courses/${course.id}/modules/reorder`)).set(asInstructor).send({ orderedIds: [second.id, `mod_${moduleId}`] }).expect(200);
      expect((await outline()).map((m) => m.title)).toEqual(['Tuần 2', 'Module 1']);
    });

    it('moves a lesson to the end of another module of the same course only', async () => {
      const second = (await t.http().post(api(`/courses/${course.id}/modules`)).set(asInstructor).send({ title: 'Tuần 2' }).expect(201)).body;
      await t.http().patch(api(`/lessons/${lessons[0].id}`)).set(asInstructor).send({ moduleId: second.id }).expect(200);
      const [m1, m2] = await outline();
      expect(m1.lessons.map((l) => l.id)).toEqual([`les_${lessons[1].id}`, `les_${lessons[2].id}`]);
      expect(m2.lessons.map((l) => l.id)).toEqual([`les_${lessons[0].id}`]);

      const { lessons: other } = await makeCourse(t.prisma, instructor, ['Text']);
      const res = await t.http().patch(api(`/lessons/${lessons[1].id}`)).set(asInstructor).send({ moduleId: `mod_${other[0].moduleId}` }).expect(422);
      expect(res.body.error.code).toBe('MODULE_NOT_IN_COURSE');
    });
  });

  describe('lesson quizzes (week 6)', () => {
    const quizBody = {
      title: 'Kiểm tra chương 1',
      passingScorePercentage: 50,
      maxAttempts: 2,
      questions: [
        { questionText: '1 + 1 = ?', options: ['1', '2', '3'], correctOptionIndex: 1 },
        { questionText: 'C có kiểu bool không?', options: ['Có (C99)', 'Không'], correctOptionIndex: 0, points: 20 },
      ],
    };
    const createQuiz = () =>
      t.http().post(api(`/modules/${lessons[0].moduleId}/quizzes`)).set(asInstructor).send(quizBody).expect(201);

    it('creates a Quiz lesson at the end of the module that students can take', async () => {
      const quiz = (await createQuiz()).body;
      expect(quiz).toMatchObject({ title: 'Kiểm tra chương 1', passingScorePercentage: 50, maxAttempts: 2, timeLimitMinutes: null, locked: false });
      expect(quiz.questions.map((q: { correctOptionIndex: number; points: number }) => [q.correctOptionIndex, q.points])).toEqual([[1, 10], [0, 20]]);

      const m = (await outline())[0];
      expect(m.lessons.at(-1)).toMatchObject({ id: quiz.lessonId, title: 'Kiểm tra chương 1' });
      const lesson = await t.http().get(api(`/lessons/${quiz.lessonId}`)).set(asStudent).expect(200);
      expect(lesson.body).toMatchObject({ type: 'Quiz', quizId: quiz.id });

      const attempt = (await t.http().post(api(`/quizzes/${quiz.id}/attempts`)).set(asStudent).expect(200)).body;
      const answers = attempt.questions.map((q: { id: string }, i: number) => ({ questionId: q.id, selectedOptionIndex: i === 0 ? 1 : 1 }));
      const done = (await t.http().post(api(`/attempts/${attempt.id}/submit`)).set(asStudent).send({ answers }).expect(200)).body;
      expect(done.result).toMatchObject({ score: 10, maxScore: 30, passed: false });
    });

    it('validates questions', async () => {
      const bad = [
        { ...quizBody, questions: [] },
        { ...quizBody, questions: [{ questionText: 'x', options: ['only one'], correctOptionIndex: 0 }] },
        { ...quizBody, questions: [{ questionText: 'x', options: ['a', 'b'], correctOptionIndex: 2 }] },
      ];
      for (const body of bad) {
        const res = await t.http().post(api(`/modules/${lessons[0].moduleId}/quizzes`)).set(asInstructor).send(body);
        expect([400, 422]).toContain(res.status);
      }
      expect(await t.prisma.quiz.count()).toBe(0);
      expect(await t.prisma.lesson.count({ where: { type: 'Quiz' } })).toBe(0);
    });

    it('questions lock once a student starts; settings can still change', async () => {
      const quiz = (await createQuiz()).body;
      const replaced = await t
        .http()
        .patch(api(`/quizzes/${quiz.id}`))
        .set(asInstructor)
        .send({ title: 'Chương 1 (sửa)', questions: [{ questionText: 'Mới?', options: ['a', 'b'], correctOptionIndex: 0 }] })
        .expect(200);
      expect(replaced.body.questions).toHaveLength(1);
      expect((await t.prisma.lesson.findFirstOrThrow({ where: { type: 'Quiz' } })).title).toBe('Chương 1 (sửa)');

      await t.http().post(api(`/quizzes/${quiz.id}/attempts`)).set(asStudent).expect(200);
      const locked = await t
        .http()
        .patch(api(`/quizzes/${quiz.id}`))
        .set(asInstructor)
        .send({ questions: [{ questionText: 'x', options: ['a', 'b'], correctOptionIndex: 1 }] })
        .expect(409);
      expect(locked.body.error.code).toBe('QUIZ_ALREADY_ATTEMPTED');
      const settings = await t.http().patch(api(`/quizzes/${quiz.id}`)).set(asInstructor).send({ maxAttempts: null, timeLimitMinutes: 20 }).expect(200);
      expect(settings.body).toMatchObject({ maxAttempts: null, timeLimitMinutes: 20, locked: true });
      expect(settings.body.questions).toHaveLength(1);

      const all = (await t.http().get(api(`/quizzes/${quiz.id}/attempts`)).set(asInstructor).expect(200)).body;
      expect(all.data).toEqual([expect.objectContaining({ status: 'InProgress', student: expect.objectContaining({ id: student.id }) })]);
    });

    it('renaming the Quiz lesson renames its quiz; deleting it deletes the quiz', async () => {
      const quiz = (await createQuiz()).body;
      await t.http().patch(api(`/lessons/${quiz.lessonId}`)).set(asInstructor).send({ title: 'Tên mới' }).expect(200);
      expect((await t.http().get(api(`/quizzes/${quiz.id}`)).set(asInstructor).expect(200)).body.title).toBe('Tên mới');
      await t.http().delete(api(`/lessons/${quiz.lessonId}`)).set(asInstructor).expect(204);
      expect(await t.prisma.quiz.count()).toBe(0);
    });

    it('final quizzes are not edited here', async () => {
      const final = await t.prisma.quiz.create({ data: { courseId: course.id, finalCourseId: course.id, title: 'Final' } });
      await t.http().patch(api(`/quizzes/${final.id}`)).set(asInstructor).send({ title: 'x' }).expect(404);
      await t.http().get(api(`/quizzes/${final.id}/attempts`)).set(asInstructor).expect(404);
    });
  });

  describe('QUIZ_SUBMITTED (week 7)', () => {
    const events = () => t.prisma.outboxEvent.findMany({ where: { type: 'QUIZ_SUBMITTED' } });

    it('is written once per scored lesson quiz attempt', async () => {
      const quiz = (
        await t
          .http()
          .post(api(`/modules/${lessons[0].moduleId}/quizzes`))
          .set(asInstructor)
          .send({ title: 'Q', questions: [{ questionText: 'x', options: ['a', 'b'], correctOptionIndex: 0 }] })
          .expect(201)
      ).body;
      const attempt = (await t.http().post(api(`/quizzes/${quiz.id}/attempts`)).set(asStudent).expect(200)).body;
      const answers = [{ questionId: attempt.questions[0].id, selectedOptionIndex: 0 }];
      await Promise.all([
        t.http().post(api(`/attempts/${attempt.id}/submit`)).set(asStudent).send({ answers }),
        t.http().post(api(`/attempts/${attempt.id}/submit`)).set(asStudent).send({ answers }),
      ]);
      const written = await events();
      expect(written).toHaveLength(1);
      expect(written[0].payload).toEqual({
        attemptId: attempt.id,
        quizId: quiz.id,
        courseId: `crs_${course.id}`,
        userId: student.id,
        score: 10,
        maxScore: 10,
        passed: true,
        isFinalQuiz: false,
      });
    });

    it('is written for final quizzes too', async () => {
      await t.prisma.enrollment.update({
        where: { userId_courseId: { userId: student.id, courseId: course.id } },
        data: { status: 'Completed', completedAt: new Date() },
      });
      await t
        .http()
        .put(api(`/instructor/courses/${course.id}/final-quiz`))
        .set(asInstructor)
        .send({ title: 'Final', questions: [{ questionText: 'x', options: ['a', 'b'], correctOptionIndex: 1 }] })
        .expect(200);
      const attempt = (await t.http().post(api(`/courses/${course.id}/final-quiz/attempts`)).set(asStudent).expect(201)).body;
      const answers = [{ questionId: attempt.questions[0].id, selectedOptionIndex: 0 }];
      await t.http().post(api(`/final-quiz/attempts/${attempt.attemptId}/submit`)).set(asStudent).send({ answers }).expect(201);
      await t.http().post(api(`/final-quiz/attempts/${attempt.attemptId}/submit`)).set(asStudent).send({ answers }).expect(201);
      const written = await events();
      expect(written).toHaveLength(1);
      expect(written[0].payload).toMatchObject({ isFinalQuiz: true, score: 0, passed: false });
    });
  });
});

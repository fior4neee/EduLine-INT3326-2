import { Course, Lesson, User } from '@prisma/client';
import { sign } from 'jsonwebtoken';
import { hashSecret } from '../src/common/security/hashing';
import { createTestApp, enroll, makeCourse, makeQuiz, makeUser, resetDatabase, TestApp } from './helpers/app';
import { loadVmlu } from './helpers/vmlu';

// The authorization tests of docs/rbac-matrix.md §5 (T01–T31), plus the same
// checks for the week 4 and 6 authoring endpoints. Seed as in §5: admin, instr_a
// (teaches A), instr_b (does not), stu_1 Active in A, stu_2 not enrolled,
// stu_3 Suspended in A. A Public, D Draft, R Restricted, P requires A.
//
// T23 and T24 (expired or unsigned links to Cloud Storage / CDN) are tested
// against the buckets themselves: storage-cdn-iam.md S01–S10, gcs-storage.driver.spec.ts.
describe('RBAC matrix', () => {
  let t: TestApp;
  let admin: User, instrA: User, instrB: User, stu1: User, stu2: User, stu3: User;
  let A: Course, D: Course, R: Course, P: Course, closed: Course;
  let lessons: Lesson[];
  const as: Record<string, { Authorization: string }> = {};
  const api = (path: string) => `/api/v1${path}`;
  const COURSE_PASSWORD = 'Demo#2026';

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    admin = await makeUser(t.prisma, 'Admin');
    instrA = await makeUser(t.prisma, 'Instructor');
    instrB = await makeUser(t.prisma, 'Instructor');
    stu1 = await makeUser(t.prisma);
    stu2 = await makeUser(t.prisma);
    stu3 = await makeUser(t.prisma);

    ({ course: A, lessons } = await makeCourse(t.prisma, instrA, ['Video', 'Quiz', 'Assignment']));
    await t.prisma.lesson.update({ where: { id: lessons[0].id }, data: { videoKey: 'courses/a/video.mp4' } });
    ({ course: D } = await makeCourse(t.prisma, instrA, ['Text']));
    D = await t.prisma.course.update({ where: { id: D.id }, data: { visibility: 'Draft' } });
    ({ course: R } = await makeCourse(t.prisma, instrA, ['Text']));
    R = await t.prisma.course.update({
      where: { id: R.id },
      data: { visibility: 'Restricted', accessPasswordHash: await hashSecret(COURSE_PASSWORD) },
    });
    ({ course: P } = await makeCourse(t.prisma, instrA, ['Text']));
    await t.prisma.coursePrerequisite.create({ data: { courseId: P.id, prerequisiteCourseId: A.id } });
    ({ course: closed } = await makeCourse(t.prisma, instrA, ['Text']));
    await t.prisma.course.update({
      where: { id: closed.id },
      data: { enrollmentClosesAt: new Date(Date.now() - 86_400_000) },
    });

    await enroll(t.prisma, stu1, A.id);
    await enroll(t.prisma, stu3, A.id, 'Suspended');
    for (const [name, u] of Object.entries({ admin, instrA, instrB, stu1, stu2, stu3 })) {
      as[name] = { Authorization: `Bearer ${await t.tokenFor(u)}` };
    }
  });
  afterAll(async () => {
    await t.app.close();
  });

  describe('week 3: auth, users, courses, enrollment', () => {
    it('T01: /users/me without a token is 401', async () => {
      await t.http().get(api('/users/me')).expect(401);
    });

    it('T02: an expired access token is 401', async () => {
      const expired = sign(
        { sub: stu1.id, role: 'Student', sid: 'x', exp: Math.floor(Date.now() / 1000) - 60 },
        process.env.JWT_ACCESS_SECRET!,
        { algorithm: 'HS256', issuer: 'eduline-api' },
      );
      const res = await t.http().get(api('/users/me')).set({ Authorization: `Bearer ${expired}` }).expect(401);
      expect(res.body.error.code).toBe('INVALID_ACCESS_TOKEN');
    });

    it('T02b: a token signed with another algorithm or key is 401', async () => {
      const none = sign({ sub: admin.id, role: 'Admin', sid: 'x' }, '', { algorithm: 'none', issuer: 'eduline-api' });
      const otherKey = sign({ sub: admin.id, role: 'Admin', sid: 'x' }, 'x'.repeat(64), { issuer: 'eduline-api' });
      for (const token of [none, otherKey]) {
        await t.http().get(api('/admin/users')).set({ Authorization: `Bearer ${token}` }).expect(401);
      }
    });

    it('T03: registering as Admin is rejected', async () => {
      const res = await t
        .http()
        .post(api('/auth/register'))
        .send({
          username: 'mallory',
          firstName: 'Mal',
          lastName: 'Lory',
          email: 'mallory@example.com',
          password: 'Strong#Pass2026',
          accountType: 'Admin',
        })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(await t.prisma.user.count({ where: { username: 'mallory' } })).toBe(0);
    });

    it('T04: PATCH /users/me cannot change the role', async () => {
      await t.http().patch(api('/users/me')).set(as.stu1).send({ accountType: 'Admin' }).expect(400);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: stu1.id } })).accountType).toBe('Student');
    });

    it('T05/T06: only an Admin changes account types', async () => {
      await t.http().patch(api(`/admin/users/${stu2.id}`)).set(as.instrA).send({ accountType: 'Instructor' }).expect(403);
      await t.http().patch(api(`/admin/users/${stu2.id}`)).set(as.admin).send({ accountType: 'Instructor' }).expect(200);
      await t.prisma.user.update({ where: { id: stu2.id }, data: { accountType: 'Student' } });
    });

    it('T07: reusing a refresh token ends the whole session', async () => {
      const password = 'Strong#Pass2026';
      const u = await makeUser(t.prisma);
      await t.prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashSecret(password) } });
      const login = await t.http().post(api('/auth/login')).send({ username: u.username, password }).expect(200);
      const first = login.body.refreshToken;
      const second = (await t.http().post(api('/auth/refresh')).send({ refreshToken: first }).expect(200)).body.refreshToken;
      await t.http().post(api('/auth/refresh')).send({ refreshToken: first }).expect(401);
      // The token issued by the honest refresh is revoked too.
      await t.http().post(api('/auth/refresh')).send({ refreshToken: second }).expect(401);
    });

    it('T08: the catalog lists Public and Restricted courses, never Drafts', async () => {
      const res = await t.http().get(api('/courses?pageSize=100')).expect(200);
      const ids = res.body.data.map((c: { id: string }) => c.id);
      expect(ids).toEqual(expect.arrayContaining([`crs_${A.id}`, `crs_${R.id}`]));
      expect(ids).not.toContain(`crs_${D.id}`);
      expect(JSON.stringify(res.body)).not.toMatch(/accessPasswordHash|\$argon2/);
    });

    it('T09/T10: a Draft is 404 except for its instructors', async () => {
      await t.http().get(api(`/courses/${D.id}`)).set(as.stu2).expect(404);
      await t.http().get(api(`/courses/${D.id}`)).expect(404);
      await t.http().get(api(`/courses/${D.id}`)).set(as.instrB).expect(404);
      await t.http().get(api(`/courses/${D.id}`)).set(as.instrA).expect(200);
    });

    it('T11: a student cannot create a course', async () => {
      await t.http().post(api('/courses')).set(as.stu1).send({ title: 'x', difficultyLevel: 'COLLEGE' }).expect(403);
    });

    it('T12/T13: only the course instructors or an Admin edit it', async () => {
      await t.http().patch(api(`/courses/${A.id}`)).set(as.instrB).send({ shortSummary: 'b' }).expect(403);
      await t.http().patch(api(`/courses/${A.id}`)).set(as.instrA).send({ shortSummary: 'a' }).expect(200);
      await t.http().patch(api(`/courses/${A.id}`)).set(as.admin).send({ shortSummary: 'admin' }).expect(200);
    });

    it('T14: enrolling twice is 409', async () => {
      const res = await t.http().post(api(`/courses/${A.id}/enroll`)).set(as.stu1).send({}).expect(409);
      expect(res.body.error.code).toBe('ALREADY_ENROLLED');
    });

    it('T15: a wrong course password is 403', async () => {
      const res = await t.http().post(api(`/courses/${R.id}/enroll`)).set(as.stu2).send({ coursePassword: 'wrong' }).expect(403);
      expect(res.body.error.code).toBe('INVALID_COURSE_PASSWORD');
    });

    it('T16: missing prerequisites is 422', async () => {
      const res = await t.http().post(api(`/courses/${P.id}/enroll`)).set(as.stu2).send({}).expect(422);
      expect(res.body.error.code).toBe('PREREQUISITES_NOT_MET');
    });

    it('T17: enrolling after the window closed is 422', async () => {
      const res = await t.http().post(api(`/courses/${closed.id}/enroll`)).set(as.stu2).send({}).expect(422);
      expect(res.body.error.code).toBe('ENROLLMENT_CLOSED');
    });

    it('T18: a suspended student cannot enroll again', async () => {
      await t.http().post(api(`/courses/${A.id}/enroll`)).set(as.stu3).send({}).expect(403);
    });

    it('T19: instructors do not enroll', async () => {
      await t.http().post(api(`/courses/${A.id}/enroll`)).set(as.instrA).send({}).expect(403);
    });

    it('T20: a first-time student cannot be suspended', async () => {
      const e = await t.prisma.enrollment.findUniqueOrThrow({ where: { userId_courseId: { userId: stu1.id, courseId: A.id } } });
      const res = await t.http().patch(api(`/enrollments/${e.id}`)).set(as.instrA).send({ status: 'Suspended' }).expect(422);
      expect(res.body.error.code).toBe('SUSPENSION_NOT_ALLOWED');
    });
  });

  describe('week 4: content', () => {
    it('T21: an enrolled student gets the signed video link', async () => {
      const res = await t.http().get(api(`/lessons/${lessons[0].id}`)).set(as.stu1).expect(200);
      expect(res.body.videoUrl).toEqual(expect.any(String));
      expect(res.body.isSampleVideo).toBe(false);
    });

    it('T22: not enrolled or suspended: 403 and no link', async () => {
      for (const who of [as.stu2, as.stu3]) {
        const res = await t.http().get(api(`/lessons/${lessons[0].id}`)).set(who).expect(403);
        expect(JSON.stringify(res.body)).not.toMatch(/https?:\/\/|courses\/a\/video/);
      }
    });

    it('T25: another instructor cannot upload to the lesson', async () => {
      await t
        .http()
        .post(api(`/lessons/${lessons[0].id}/content/upload-url`))
        .set(as.instrB)
        .send({ kind: 'video', contentType: 'video/mp4', sizeBytes: 1000 })
        .expect(403);
    });

    it('module and lesson writes: course staff only (week 4 edit and reorder)', async () => {
      const moduleId = lessons[0].moduleId;
      const writes = [
        () => t.http().post(api(`/courses/${A.id}/modules`)).send({ title: 'M' }),
        () => t.http().patch(api(`/modules/${moduleId}`)).send({ title: 'M' }),
        () => t.http().patch(api(`/courses/${A.id}/modules/reorder`)).send({ orderedIds: [`mod_${moduleId}`] }),
        () => t.http().patch(api(`/modules/${moduleId}/lessons/reorder`)).send({ orderedIds: lessons.map((l) => l.id) }),
        () => t.http().patch(api(`/lessons/${lessons[0].id}`)).send({ title: 'L' }),
        () => t.http().delete(api(`/lessons/${lessons[0].id}`)),
        () => t.http().delete(api(`/modules/${moduleId}`)),
      ];
      for (const write of writes) {
        await write().expect(401);
        await write().set(as.stu1).expect(403);
        await write().set(as.instrB).expect(403);
      }
      // Draft course of another instructor: not even visible.
      await t.http().post(api(`/courses/${D.id}/modules`)).set(as.instrB).send({ title: 'M' }).expect(404);
      // The course's own instructor may create modules (was Admin only).
      await t.http().post(api(`/courses/${A.id}/modules`)).set(as.instrA).send({ title: 'Week 2' }).expect(201);
    });
  });

  describe('week 6: quizzes and assignments', () => {
    const questions = loadVmlu('dev').slice(0, 3);

    it('T26: students never see correctOptionIndex', async () => {
      const quiz = await makeQuiz(t.prisma, A.id, lessons[1].id, questions);
      const res = await t.http().get(api(`/quizzes/${quiz.id}`)).set(as.stu1).expect(200);
      expect(JSON.stringify(res.body)).not.toContain('correctOptionIndex');
      const attempt = await t.http().post(api(`/quizzes/${quiz.id}/attempts`)).set(as.stu1).expect(200);
      expect(JSON.stringify(attempt.body)).not.toContain('correctOptionIndex');

      // T27: another student cannot submit it.
      await t.http().post(api(`/attempts/${attempt.body.id}/submit`)).set(as.stu2).send({}).expect(404);
      await t.http().get(api(`/attempts/${attempt.body.id}`)).set(as.stu2).expect(404);
      await t.http().get(api(`/attempts/${attempt.body.id}`)).set(as.instrB).expect(404);

      // T28: a suspended student cannot start.
      await t.http().post(api(`/quizzes/${quiz.id}/attempts`)).set(as.stu3).expect(403);

      // Week 6 authoring: course staff only, and only staff see all attempts.
      const quizBody = { title: 'Q', questions: [{ questionText: 'x?', options: ['a', 'b'], correctOptionIndex: 0 }] };
      for (const who of [as.stu1, as.instrB]) {
        await t.http().post(api(`/modules/${lessons[0].moduleId}/quizzes`)).set(who).send(quizBody).expect(403);
        await t.http().patch(api(`/quizzes/${quiz.id}`)).set(who).send({ title: 'x' }).expect(403);
        await t.http().get(api(`/quizzes/${quiz.id}/attempts`)).set(who).expect(403);
      }
      const all = await t.http().get(api(`/quizzes/${quiz.id}/attempts`)).set(as.instrA).expect(200);
      expect(all.body.data).toHaveLength(1);
      expect(JSON.stringify(all.body)).not.toMatch(/email|passwordHash/);
    });

    it('T29/T30: submissions are private, and scores are bounded', async () => {
      const assignment = await t.prisma.assignment.create({
        data: {
          lessonId: lessons[2].id,
          courseId: A.id,
          title: 'A1',
          instructions: 'Write',
          maxPoints: 10,
          publishedAt: new Date(),
        },
      });
      const sub = await t.prisma.submission.create({
        data: { assignmentId: assignment.id, userId: stu1.id, textBody: 'my answer' },
      });
      await t.http().get(api(`/submissions/${sub.id}`)).set(as.stu2).expect(404);
      await t.http().get(api(`/submissions/${sub.id}/download-url`)).set(as.stu2).expect(404);
      // 👻 in the matrix: another course's instructor cannot tell it exists.
      await t.http().get(api(`/submissions/${sub.id}`)).set(as.instrB).expect(404);
      await t.http().get(api(`/submissions/${sub.id}/download-url`)).set(as.instrB).expect(404);

      const res = await t.http().patch(api(`/submissions/${sub.id}/grade`)).set(as.instrA).send({ score: 999 });
      expect([400, 422]).toContain(res.status);
      await t.http().patch(api(`/submissions/${sub.id}/grade`)).set(as.stu1).send({ score: 10 }).expect(403);
      await t.http().patch(api(`/submissions/${sub.id}/grade`)).set(as.instrB).send({ score: 10 }).expect(403);
      expect((await t.prisma.submission.findUniqueOrThrow({ where: { id: sub.id } })).score).toBeNull();
    });
  });

  describe('week 7: notifications', () => {
    it("T31: another user's notification is 404", async () => {
      const n = await t.prisma.notification.create({
        data: { recipientId: stu1.id, type: 'System', title: 'Hi', messageBody: 'Private' },
      });
      await t.http().patch(api(`/notifications/ntf_${n.id}/read`)).set(as.stu2).expect(404);
      await t.http().get(api(`/notifications/ntf_${n.id}`)).set(as.stu2).expect(404);
      await t.http().delete(api(`/notifications/ntf_${n.id}`)).set(as.stu2).expect(404);
      expect((await t.prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).isRead).toBe(false);
    });
  });

  it('no response leaks password hashes, refresh tokens or course passwords', async () => {
    const pages = await Promise.all([
      t.http().get(api('/users/me')).set(as.stu1),
      t.http().get(api(`/courses/${R.id}`)).set(as.instrA),
      t.http().get(api(`/courses/${A.id}/students`)).set(as.instrA),
      t.http().get(api('/admin/users')).set(as.admin),
      t.http().get(api(`/admin/users/${stu1.id}`)).set(as.admin),
    ]);
    for (const p of pages) {
      expect(p.status).toBe(200);
      expect(JSON.stringify(p.body)).not.toMatch(/passwordHash|accessPasswordHash|tokenHash|\$argon2|not-a-real-hash/);
    }
  });
});

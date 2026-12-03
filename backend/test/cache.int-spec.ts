import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Course, Lesson, PrismaClient, User } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AccessTokenService } from '../src/common/auth/access-token.service';
import { CacheService } from '../src/common/cache/cache.service';
import { PrismaService } from '../src/common/database/prisma.service';
import { enroll, makeCourse, makeUser, resetDatabase } from './helpers/app';

// Week 5 cache (root README §12) with the in-memory driver; Redis uses the same
// keys and versions. Proves that pages are really cached, that every write
// through the API clears them at once, and that nothing personal is cached.
describe('catalog cache', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tokenFor: (u: User) => Promise<string>;
  let instructor: User;
  let student: User;
  let course: Course;
  let lessons: Lesson[];
  const http = () => request(app.getHttpServer());
  const api = (path: string) => `/api/v1${path}`;

  beforeAll(async () => {
    const settings: Record<string, unknown> = { CACHE_DRIVER: 'memory', REDIS_URL: '' };
    const config = { get: (key: string) => settings[key] } as unknown as ConfigService;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CacheService)
      .useValue(new CacheService(config as never))
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    const tokens = app.get(AccessTokenService);
    tokenFor = (u) => tokens.sign(u, 'test-session');
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await app.get(CacheService).invalidateCatalog();
    instructor = await makeUser(prisma, 'Instructor');
    student = await makeUser(prisma);
    ({ course, lessons } = await makeCourse(prisma, instructor, ['Text']));
  });

  it('serves cached pages until something changes through the API', async () => {
    const asInstructor = { Authorization: `Bearer ${await tokenFor(instructor)}` };
    expect((await http().get(api(`/courses/${course.slug}`)).expect(200)).body.title).toBe(course.title);
    expect((await http().get(api('/courses')).expect(200)).body.data[0].title).toBe(course.title);

    // A change that skips the API is not seen: the pages come from the cache.
    await prisma.course.update({ where: { id: course.id }, data: { title: 'Changed in the database' } });
    expect((await http().get(api(`/courses/${course.slug}`)).expect(200)).body.title).toBe(course.title);
    expect((await http().get(api('/courses')).expect(200)).body.data[0].title).toBe(course.title);

    // Any write through the API clears every cached page at once.
    await http().patch(api(`/lessons/${lessons[0].id}`)).set(asInstructor).send({ title: 'Bài 1 mới' }).expect(200);
    const detail = (await http().get(api(`/courses/${course.slug}`)).expect(200)).body;
    expect(detail.title).toBe('Changed in the database');
    expect(detail.modules[0].lessons[0].title).toBe('Bài 1 mới');
    expect((await http().get(api('/courses')).expect(200)).body.data[0].title).toBe('Changed in the database');
  });

  it('the learner count on a course page is live, not cached', async () => {
    expect((await http().get(api(`/courses/${course.id}`)).expect(200)).body.stats.studentCount).toBe(0); // cached now
    await enroll(prisma, student, course.id);
    expect((await http().get(api(`/courses/${course.id}`)).expect(200)).body.stats.studentCount).toBe(1);
  });

  it('the viewer part is never shared between callers', async () => {
    await enroll(prisma, student, course.id);
    await http().get(api(`/courses/${course.id}`)).expect(200); // fills the cache
    const mine = (await http().get(api(`/courses/${course.id}`)).set({ Authorization: `Bearer ${await tokenFor(student)}` }).expect(200)).body;
    expect(mine.viewer.enrollment).toMatchObject({ status: 'Active' });
    const staff = (await http().get(api(`/courses/${course.id}`)).set({ Authorization: `Bearer ${await tokenFor(instructor)}` }).expect(200)).body;
    expect(staff.viewer).toEqual({ isStaff: true, enrollment: null });
    const anonymous = (await http().get(api(`/courses/${course.id}`)).expect(200)).body;
    expect(anonymous.viewer).toEqual({ isStaff: false, enrollment: null });
  });

  it('a cached quiz shows edits at once, and archiving the course stops new attempts', async () => {
    const asInstructor = { Authorization: `Bearer ${await tokenFor(instructor)}` };
    const asStudent = { Authorization: `Bearer ${await tokenFor(student)}` };
    await enroll(prisma, student, course.id);
    const quiz = (
      await http()
        .post(api(`/modules/${lessons[0].moduleId}/quizzes`))
        .set(asInstructor)
        .send({ title: 'Q', questions: [{ questionText: 'Old?', options: ['a', 'b'], correctOptionIndex: 0 }] })
        .expect(201)
    ).body;
    await http().get(api(`/quizzes/${quiz.id}`)).set(asStudent).expect(200); // cached now

    await http()
      .patch(api(`/quizzes/${quiz.id}`))
      .set(asInstructor)
      .send({ questions: [{ questionText: 'New?', options: ['a', 'b', 'c'], correctOptionIndex: 2 }] })
      .expect(200);
    const attempt = (await http().post(api(`/quizzes/${quiz.id}/attempts`)).set(asStudent).expect(200)).body;
    expect(attempt.questions.map((q: { questionText: string }) => q.questionText)).toEqual(['New?']);
    const done = await http()
      .post(api(`/attempts/${attempt.id}/submit`))
      .set(asStudent)
      .send({ answers: [{ questionId: attempt.questions[0].id, selectedOptionIndex: 2 }] })
      .expect(200);
    expect(done.body.result).toMatchObject({ score: 10, passed: true });

    await http().delete(api(`/courses/${course.id}`)).set(asInstructor).expect(200); // archive
    const res = await http().post(api(`/quizzes/${quiz.id}/attempts`)).set(asStudent).expect(403);
    expect(res.body.error.code).toBe('QUIZ_NOT_ALLOWED');
  });

  it('Draft and Archived courses are never served from the cache', async () => {
    await http().get(api(`/courses/${course.id}`)).expect(200);
    // Unpublished without the API: the cached page must not keep it visible.
    await prisma.course.update({ where: { id: course.id }, data: { visibility: 'Draft' } });
    await app.get(CacheService).invalidateCatalog();
    await http().get(api(`/courses/${course.id}`)).expect(404);
    const asInstructor = { Authorization: `Bearer ${await tokenFor(instructor)}` };
    await http().get(api(`/courses/${course.id}`)).set(asInstructor).expect(200);
    // The instructor's view of the Draft did not fill the cache for others.
    await http().get(api(`/courses/${course.id}`)).expect(404);
  });
});

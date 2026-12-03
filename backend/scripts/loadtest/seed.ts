// Load test data (docs/capacity-and-load-test.md §2): one Public course with a
// 10-question quiz and N enrolled students, plus signed access tokens for them in
// loadtest/tokens.json, so the test never logs 500 users in (login is rate
// limited and argon2 is slow on purpose).
//
//   npm run loadtest:seed                 500 students
//   npm run loadtest:seed -- --students 50
//   npm run loadtest:seed -- --clean      remove everything this script created
//
// Everything it creates is named lt_… / load-test-course, and running it again
// reuses it. The students cannot log in (no password); the tokens are valid for
// LOADTEST_TOKEN_HOURS (default 3) and are signed with this .env's
// JWT_ACCESS_SECRET, so they only work against an API with the same secret.
import { PrismaClient } from '@prisma/client';
import { sign } from 'jsonwebtoken';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const COURSE_SLUG = 'load-test-course';
const PREFIX = 'lt_';
const OUT = join(__dirname, '..', '..', 'loadtest', 'tokens.json');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : (process.argv[i + 1] ?? '');
}

async function main() {
  const prisma = new PrismaClient();
  const dbName = new URL(process.env.DATABASE_URL ?? 'postgres://x/unknown').pathname.slice(1);
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--allow-production')) {
    throw new Error('NODE_ENV=production: add --allow-production to seed load test users here.');
  }

  if (process.argv.includes('--clean')) {
    const course = await prisma.course.deleteMany({ where: { slug: COURSE_SLUG } });
    const users = await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    console.log(`Removed ${course.count} course and ${users.count} users from ${dbName}.`);
    await prisma.$disconnect();
    return;
  }

  const count = Number(arg('students') ?? 500);
  if (!Number.isInteger(count) || count < 1 || count > 5000) throw new Error('--students must be 1–5000.');
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_ACCESS_SECRET is missing.');
  const hours = Number(process.env.LOADTEST_TOKEN_HOURS ?? 3);

  const instructor = await prisma.user.upsert({
    where: { username: `${PREFIX}instructor` },
    update: {},
    create: {
      username: `${PREFIX}instructor`,
      email: `${PREFIX}instructor@loadtest.invalid`,
      firstName: 'Load',
      lastName: 'Test',
      accountType: 'Instructor',
      // Not an argon2 hash: nobody can log in as a load test user.
      passwordHash: 'loadtest-no-login',
    },
  });

  let course = await prisma.course.findUnique({ where: { slug: COURSE_SLUG } });
  if (!course) {
    course = await prisma.course.create({
      data: {
        title: 'Load test course',
        slug: COURSE_SLUG,
        shortSummary: 'Created by scripts/loadtest/seed.ts. Safe to delete with --clean.',
        difficultyLevel: 'College',
        visibility: 'Public',
        instructors: { create: { instructorId: instructor.id } },
        modules: { create: { title: 'Module 1', sortOrder: 1 } },
      },
    });
    const module = await prisma.module.findFirstOrThrow({ where: { courseId: course.id } });
    const lesson = (n: number, type: 'Text' | 'Video' | 'Quiz', title: string) =>
      prisma.lesson.create({
        data: {
          moduleId: module.id,
          courseId: course!.id,
          title,
          slug: `lt-lesson-${n}`,
          type,
          sortOrder: n,
          estimatedDurationMinutes: 10,
          textContent: type === 'Text' ? 'Nội dung bài đọc. '.repeat(50) : null,
          isPreview: n === 1,
        },
      });
    for (let n = 1; n <= 5; n++) await lesson(n, 'Text', `Bài đọc ${n}`);
    await lesson(6, 'Video', 'Video bài giảng');
    const quizLesson = await lesson(7, 'Quiz', 'Bài kiểm tra');
    await prisma.quiz.create({
      data: {
        courseId: course.id,
        lessonId: quizLesson.id,
        title: 'Bài kiểm tra',
        passingScorePercentage: 50,
        timeLimitMinutes: 30,
        maxAttempts: null, // every k6 iteration starts a new attempt
        questions: {
          create: Array.from({ length: 10 }, (_, i) => ({
            questionText: `Câu ${i + 1}: ${i + 2} × 3 = ?`,
            options: [String((i + 2) * 3), String((i + 2) * 3 + 1), String((i + 2) * 3 - 1), String((i + 2) * 4)],
            correctOptionIndex: 0,
            points: 10,
            sortOrder: i + 1,
          })),
        },
      },
    });
  }

  const usernames = Array.from({ length: count }, (_, i) => `${PREFIX}student_${String(i + 1).padStart(4, '0')}`);
  await prisma.user.createMany({
    data: usernames.map((username) => ({
      username,
      email: `${username}@loadtest.invalid`,
      firstName: 'Student',
      lastName: username.slice(-4),
      accountType: 'Student' as const,
      passwordHash: 'loadtest-no-login',
    })),
    skipDuplicates: true,
  });
  const students = await prisma.user.findMany({
    where: { username: { in: usernames } },
    orderBy: { username: 'asc' },
    select: { id: true },
  });
  await prisma.enrollment.createMany({
    data: students.map((s) => ({ userId: s.id, courseId: course!.id, status: 'Active' as const })),
    skipDuplicates: true,
  });

  const lessons = await prisma.lesson.findMany({ where: { courseId: course.id }, orderBy: { sortOrder: 'asc' } });
  const quiz = await prisma.quiz.findFirstOrThrow({ where: { courseId: course.id, lessonId: { not: null } } });
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  const tokens = students.map((s) =>
    sign({ sub: s.id, role: 'Student', sid: 'loadtest', exp }, secret, { algorithm: 'HS256', issuer: 'eduline-api' }),
  );

  mkdirSync(join(OUT, '..'), { recursive: true });
  writeFileSync(
    OUT,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        expiresAt: new Date(exp * 1000).toISOString(),
        database: dbName,
        course: { id: `crs_${course.id}`, slug: course.slug },
        quizId: `qz_${quiz.id}`,
        videoLessonId: `les_${lessons.find((l) => l.type === 'Video')!.id}`,
        textLessonIds: lessons.filter((l) => l.type === 'Text').map((l) => `les_${l.id}`),
        tokens,
      },
      null,
      2,
    ),
  );
  console.log(`${students.length} students enrolled in ${course.slug} (${dbName}).`);
  console.log(`Tokens valid until ${new Date(exp * 1000).toISOString()}: ${OUT}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

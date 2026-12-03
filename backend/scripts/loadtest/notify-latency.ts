// Notification delivery time (root README §14 week 7: grade → event → notification).
// Grades N submissions through the API, spread over --seconds, and measures
// from the moment each grade request was sent until the student's notification
// row exists. Run it during the quiz load test to measure it under load.
//
//   npm run loadtest:notify                      300 grades over 60 s, API on :8000
//   npm run loadtest:notify -- --grades 300 --seconds 60 --api http://localhost:8100/api/v1
//
// Needs `npm run loadtest:seed` first. Grades go through 3 instructors, because
// the API's rate limit counts per user. Creates one assignment in the load test
// course; `npm run loadtest:seed -- --clean` removes it with the course.
import { PrismaClient } from '@prisma/client';
import { sign } from 'jsonwebtoken';

const INSTRUCTORS = 3;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];

async function main() {
  const api = arg('api', 'http://localhost:8000/api/v1').replace(/\/+$/, '');
  const grades = Number(arg('grades', '300'));
  const seconds = Number(arg('seconds', '60'));
  const secret = process.env.JWT_ACCESS_SECRET!;
  const prisma = new PrismaClient();

  const course = await prisma.course.findUnique({ where: { slug: 'load-test-course' } });
  if (!course) throw new Error('No load test course. Run npm run loadtest:seed first.');
  const module = await prisma.module.findFirstOrThrow({ where: { courseId: course.id } });

  // Instructors that may grade: the seeded one plus co-instructors.
  const instructors: string[] = [];
  for (let i = 1; i <= INSTRUCTORS; i++) {
    const username = i === 1 ? 'lt_instructor' : `lt_instructor${i}`;
    const user = await prisma.user.upsert({
      where: { username },
      update: {},
      create: {
        username,
        email: `${username}@loadtest.invalid`,
        firstName: 'Load',
        lastName: `Instructor ${i}`,
        accountType: 'Instructor',
        passwordHash: 'loadtest-no-login',
      },
    });
    await prisma.courseInstructor.createMany({ data: [{ courseId: course.id, instructorId: user.id }], skipDuplicates: true });
    const token = sign({ sub: user.id, role: 'Instructor', sid: 'loadtest', exp: Math.floor(Date.now() / 1000) + 3600 }, secret, {
      algorithm: 'HS256',
      issuer: 'eduline-api',
    });
    instructors.push(token);
  }

  // A fresh assignment, with one text submission per student.
  const stamp = Date.now();
  const lesson = await prisma.lesson.create({
    data: {
      moduleId: module.id,
      courseId: course.id,
      title: `Bài tập đo thông báo ${stamp}`,
      slug: `lt-notify-${stamp}`,
      type: 'Assignment',
      sortOrder: 1000 + (stamp % 1000),
    },
  });
  const assignment = await prisma.assignment.create({
    data: { lessonId: lesson.id, courseId: course.id, title: lesson.title, instructions: 'Load test', maxPoints: 10, publishedAt: new Date() },
  });
  const students = await prisma.enrollment.findMany({
    where: { courseId: course.id, status: 'Active' },
    select: { userId: true },
    take: grades,
    orderBy: { id: 'asc' },
  });
  if (students.length < grades) throw new Error(`Only ${students.length} students; seed more or lower --grades.`);
  await prisma.submission.createMany({
    data: students.map((s) => ({ assignmentId: assignment.id, userId: s.userId, textBody: 'Bài làm' })),
  });
  const submissions = await prisma.submission.findMany({ where: { assignmentId: assignment.id }, select: { id: true, userId: true } });

  console.log(`Grading ${submissions.length} submissions over ${seconds} s through ${api} ...`);
  const sentAt = new Map<string, number>(); // userId → when the grade request was sent
  const errors: string[] = [];
  const gap = (seconds * 1000) / submissions.length;
  const requests = submissions.map(
    (s, i) =>
      new Promise<void>((resolve) =>
        setTimeout(async () => {
          sentAt.set(s.userId, Date.now());
          try {
            const res = await fetch(`${api}/submissions/${s.id}/grade`, {
              method: 'PATCH',
              headers: { Authorization: `Bearer ${instructors[i % INSTRUCTORS]}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ score: 7, feedback: 'Tốt' }),
            });
            if (!res.ok) errors.push(`HTTP ${res.status}`);
          } catch (err) {
            errors.push(String(err));
          }
          resolve();
        }, i * gap),
      ),
  );
  await Promise.all(requests);

  // Wait until every graded student has the notification (up to 60 s more).
  const userIds = [...sentAt.keys()];
  const deadline = Date.now() + 60_000;
  let rows: { recipientId: string; createdAt: Date }[] = [];
  while (Date.now() < deadline) {
    rows = await prisma.notification.findMany({
      where: { type: 'AssignmentGraded', recipientId: { in: userIds }, createdAt: { gte: new Date(stamp) } },
      select: { recipientId: true, createdAt: true },
    });
    if (rows.length >= userIds.length - errors.length) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  const delays = rows.map((r) => r.createdAt.getTime() - sentAt.get(r.recipientId)!).sort((a, b) => a - b);
  const missing = userIds.length - errors.length - rows.length;
  console.log(`Grade requests failed: ${errors.length}/${userIds.length}${errors.length ? ` (${[...new Set(errors)].join(', ')})` : ''}`);
  console.log(`Notifications created: ${rows.length}, missing after 60 s: ${missing}`);
  if (delays.length) {
    const f = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
    console.log(
      `Delivery time (grade sent → notification row): p50 ${f(percentile(delays, 50))}, p90 ${f(percentile(delays, 90))}, ` +
        `p95 ${f(percentile(delays, 95))}, p99 ${f(percentile(delays, 99))}, max ${f(delays.at(-1)!)}`,
    );
  }
  await prisma.$disconnect();
  if (errors.length || missing > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
});

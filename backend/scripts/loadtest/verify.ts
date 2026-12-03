// Run after the quiz load test (L2/L4). docs/capacity-and-load-test.md §2:
// "every attempt scored exactly once".
//   npm run loadtest:verify
// Exit code 1 if any check fails.
import { PrismaClient } from '@prisma/client';

async function main() {
  const prisma = new PrismaClient();
  const course = await prisma.course.findUnique({ where: { slug: 'load-test-course' } });
  if (!course) throw new Error('No load test course. Run npm run loadtest:seed first.');
  const quiz = await prisma.quiz.findFirstOrThrow({ where: { courseId: course.id, lessonId: { not: null } } });

  const [byStatus, unscored, doubleOpen, events, wrongTotals] = await Promise.all([
    prisma.quizAttempt.groupBy({ by: ['status'], where: { quizId: quiz.id }, _count: { _all: true } }),
    prisma.quizAttempt.count({ where: { quizId: quiz.id, status: 'Submitted', OR: [{ score: null }, { maxScore: null }, { passed: null }] } }),
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (
        SELECT user_id FROM quiz_attempts WHERE quiz_id = ${quiz.id} AND status = 'InProgress'
        GROUP BY user_id HAVING count(*) > 1) t`,
    prisma.$queryRaw<{ attempt_id: string; n: bigint }[]>`
      SELECT payload->>'attemptId' AS attempt_id, count(*) AS n FROM outbox_events
      WHERE type = 'QUIZ_SUBMITTED' AND payload->>'quizId' = ${`qz_${quiz.id}`}
      GROUP BY 1`,
    // Score must equal the sum of points written per answer.
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM quiz_attempts a
      WHERE a.quiz_id = ${quiz.id} AND a.status = 'Submitted'
        AND a.score <> (SELECT coalesce(sum(points_awarded), 0) FROM attempt_answers WHERE attempt_id = a.id)`,
  ]);

  const submitted = byStatus.find((s) => s.status === 'Submitted')?._count._all ?? 0;
  const inProgress = byStatus.find((s) => s.status === 'InProgress')?._count._all ?? 0;
  const eventCount = events.reduce((sum, e) => sum + Number(e.n), 0);
  const repeated = events.filter((e) => Number(e.n) > 1).length;

  const checks: [string, boolean, string][] = [
    ['Submitted attempts all have a score', unscored === 0, `${unscored} without`],
    ['No student has two open attempts', Number(doubleOpen[0].n) === 0, `${doubleOpen[0].n} students`],
    ['Score = sum of points per answer', Number(wrongTotals[0].n) === 0, `${wrongTotals[0].n} differ`],
    ['One QUIZ_SUBMITTED event per submitted attempt', eventCount === submitted && repeated === 0, `${eventCount} events for ${submitted} attempts, ${repeated} repeated`],
  ];
  console.log(`Quiz qz_${quiz.id}: ${submitted} submitted, ${inProgress} still open.`);
  for (const [name, ok, detail] of checks) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${detail})`);
  await prisma.$disconnect();
  if (checks.some(([, ok]) => !ok)) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
});

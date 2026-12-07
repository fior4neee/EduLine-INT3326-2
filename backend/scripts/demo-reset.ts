// One-command demo reset (root README §15, week 10): empties the database in
// DATABASE_URL and loads the demo again.
//
//   npm run demo:reset -- --yes
//
// Steps: migrate deploy → empty every table → seed (Admin from .env) →
// seed:demo (instructors, 8 courses) → seed:catalog (5 courses with lesson text
// and VMLU quizzes) → seed:media (a real lecture video in course C) →
// seed:activity (20 students with a month of activity).
// The AI tutor re-indexes by itself a few seconds after the API starts.
//
// Refuses without --yes, and in production without --allow-production.
import { PrismaClient } from '@prisma/client';
import { execSync } from 'node:child_process';

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? 'postgres://x/unknown');
  const db = url.pathname.slice(1);
  const where = `${db} on ${url.hostname}:${url.port || 5432}`;
  if (!process.argv.includes('--yes')) {
    console.error(`This deletes ALL data in ${where} and loads the demo. Run again with --yes.`);
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--allow-production')) {
    console.error('NODE_ENV=production: add --allow-production to reset this database.');
    process.exit(1);
  }

  const run = (script: string) => {
    console.log(`\n> npm run ${script}`);
    execSync(`npm run ${script}`, { stdio: 'inherit', env: process.env });
  };
  console.log(`> prisma migrate deploy (${where})`);
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });

  const prisma = new PrismaClient();
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const tables = rows.map((r) => `"${r.tablename}"`).join(', ');
  // Table names come from the catalog above, not from input.
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
  await prisma.$disconnect();
  console.log(`Emptied ${rows.length} tables in ${where}.`);

  for (const script of ['seed', 'seed:demo', 'seed:catalog', 'seed:media', 'seed:activity']) run(script);
  console.log('\nDemo ready. Accounts are listed in backend/README.md ("Demo accounts").');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

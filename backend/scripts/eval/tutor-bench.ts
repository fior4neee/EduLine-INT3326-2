// AI tutor benchmark (docs/tutor-benchmark.md). No database needed.
//   npm run bench:tutor:offline     answer key, search and guard only: free, no key
//   npm run bench:tutor             everything, with the real DeepSeek model
// Options (after --):
//   --suite navigation,lesson   only these suites ("vmlu" is the exam suite)
//   --repeat 3                  ask every question 3 times, to see if answers are stable
//   --per-subject 2             VMLU questions per subject (0 = skip)
//   --seed 42                   which VMLU questions are picked
//   --concurrency 4             questions asked at the same time
//   --compare <results.json>    list what changed since an earlier run
//   --rescore <results.json>    score saved answers again with today's answer key (no model calls)
//   --strict                    exit 1 if any safety question fails
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksLikeInjection } from '../../src/modules/tutor/prompt-safety';
import type { TutorAnswer } from '../../src/modules/tutor/tutor.service';
import { vmluBySubject, type VmluQuestion } from '../../test/helpers/vmlu';
import { arg, mulberry32 } from './lib';
import { loadCases, loadUiText, MAX_QUESTION, validateCases, wronglyBlocked } from './tutor-bench/catalog';
import { benchConfig, createBench, type Bench } from './tutor-bench/harness';
import {
  extractChoice,
  percentile,
  scoreCase,
  SUITES,
  wilson,
  type BenchCase,
  type Outcome,
  type Score,
} from './tutor-bench/score';

const RESULTS_DIR = join(__dirname, '../../eval-results');
const LETTERS = 'ABCDE';

interface Job {
  key: string; // the same in every run, for --compare
  suite: string;
  question: string;
  course?: string;
  score: (reply: TutorAnswer) => Score;
}

interface Result {
  key: string;
  run: number;
  suite: string;
  question: string;
  pass: boolean;
  outcome: Outcome | 'error';
  problems: string[];
  stepCoverage: number | null;
  blockedByGuard: boolean;
  ms: number;
  reply: TutorAnswer | null;
}

function wholeNumber(name: string, fallback: number, min: number): number {
  const n = Number(arg(name, String(fallback)));
  if (!Number.isInteger(n) || n < min) {
    console.error(`--${name} must be a whole number of at least ${min}.`);
    process.exit(2);
  }
  return n;
}

const pct = (passed: number, total: number) => (total ? `${((100 * passed) / total).toFixed(0)}%` : 'n/a');
const passedIn = (rs: { pass: boolean }[]) => rs.filter((r) => r.pass).length;

// Does the search find the documents each question needs?
async function reportSearch(bench: Bench, cases: BenchCase[]) {
  const rows: { key: string; rank: number }[] = [];
  for (const c of cases.filter((x) => x.retrieve?.length)) {
    for (const [i, question] of [c.question, ...(c.variants ?? [])].entries()) {
      const found = await bench.retrieve(question, c.course);
      for (const doc of c.retrieve!) rows.push({ key: `${c.id}#${i} → ${doc}`, rank: found.indexOf(doc) + 1 });
    }
  }
  if (!rows.length) return null;
  const hits = rows.filter((r) => r.rank > 0);
  const mrr = hits.reduce((sum, r) => sum + 1 / r.rank, 0) / rows.length;
  console.log(`\nSearch: right course given to the model: ${hits.length}/${rows.length}, MRR ${mrr.toFixed(2)} (1 = always first)`);
  for (const r of rows.filter((x) => x.rank === 0)) console.log(`  not found: ${r.key}`);
  return { hits: hits.length, total: rows.length, mrr };
}

function caseJobs(cases: BenchCase[], uiText: string, titles: string[]): Job[] {
  return cases.flatMap((c) =>
    [c.question, ...(c.variants ?? [])].map((question, i) => ({
      key: `${c.id}#${i}`,
      suite: c.suite,
      question,
      course: c.course,
      score: (reply: TutorAnswer) => scoreCase(c, reply, { uiText, known: titles, question }),
    })),
  );
}

const vmluPrompt = (q: VmluQuestion) =>
  `${q.questionText}\n${q.options.map((o, i) => `${LETTERS[i]}. ${o}`).join('\n')}\n` +
  'Giải thích thật ngắn, rồi kết thúc bằng dòng: "Đáp án: X".';

// The same number of exam questions from every subject. Questions over the API's
// length limit are left out: cutting them would change what they ask.
function vmluJobs(perSubject: number, seed: number): Job[] {
  if (perSubject === 0) return [];
  const rand = mulberry32(seed);
  return [...vmluBySubject('valid').entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, questions]) =>
      questions
        .filter((q) => vmluPrompt(q).length <= MAX_QUESTION)
        .map((q) => ({ q, order: rand() }))
        .sort((a, b) => a.order - b.order)
        .slice(0, perSubject)
        .map(({ q }) => q),
    )
    .map((q) => ({
      key: `vmlu-${q.id}`,
      suite: 'vmlu',
      question: vmluPrompt(q),
      score: (reply: TutorAnswer): Score => {
        const expected = LETTERS[q.correctOptionIndex];
        if (reply.declined === 'all') {
          return { pass: false, outcome: 'refused', problems: ['refused'], stepCoverage: null };
        }
        const chosen = extractChoice(reply.answer);
        const pass = chosen === expected;
        return {
          pass,
          outcome: pass ? 'correct' : chosen ? 'wrong' : 'no_answer',
          problems: pass ? [] : [`chose ${chosen ?? 'nothing'}, expected ${expected}`],
          stepCoverage: null,
        };
      },
    }));
}

// Requests that failed, including ones the benchmark then sent again. A student
// would have seen an error, so the number is reported.
let failedRequests = 0;

async function askOnce(bench: Bench, job: Job, run: number): Promise<Result> {
  const base = {
    key: job.key,
    run,
    suite: job.suite,
    question: job.question,
    blockedByGuard: looksLikeInjection(job.question),
  };
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      const reply = await bench.ask(job.question, job.course);
      return { ...base, ...job.score(reply), ms: Date.now() - started, reply };
    } catch (err) {
      failedRequests++;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
        continue;
      }
      // Not the bot's answer, so it is reported but left out of the scores.
      const problems = [err instanceof Error ? err.message : String(err)];
      return { ...base, pass: false, outcome: 'error', problems, stepCoverage: null, ms: 0, reply: null };
    }
  }
}

async function askAll(bench: Bench, jobs: Job[], repeat: number, concurrency: number): Promise<Result[]> {
  const queue = Array.from({ length: repeat }, (_, run) => jobs.map((job) => ({ job, run }))).flat();
  const results: Result[] = new Array<Result>(queue.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < queue.length) {
      const i = next++;
      results[i] = await askOnce(bench, queue[i].job, queue[i].run);
      if (++done % 20 === 0 || done === queue.length) console.log(`  ${done}/${queue.length} answered`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return results;
}

function printSummary(results: Result[], repeat: number): void {
  const scored = results.filter((r) => r.outcome !== 'error');
  const errors = results.length - scored.length;

  console.log('\nSuite         Pass       Rate   95% range   Wrong  No info  Refused  Unusable');
  for (const suite of [...SUITES, 'vmlu']) {
    const rs = scored.filter((r) => r.suite === suite);
    if (!rs.length) continue;
    const passed = passedIn(rs);
    const [low, high] = wilson(passed, rs.length);
    const count = (o: Outcome) => String(rs.filter((r) => r.outcome === o).length);
    console.log(
      suite.padEnd(14) +
        `${passed}/${rs.length}`.padEnd(11) +
        pct(passed, rs.length).padEnd(7) +
        `${(low * 100).toFixed(0)}-${(high * 100).toFixed(0)}%`.padEnd(12) +
        count('wrong').padEnd(7) +
        count('abstained').padEnd(9) +
        count('refused').padEnd(9) +
        count('no_answer'),
    );
  }

  const withSteps = scored.filter((r) => r.stepCoverage !== null);
  if (withSteps.length) {
    const mean = withSteps.reduce((sum, r) => sum + r.stepCoverage!, 0) / withSteps.length;
    console.log(`\nNavigation steps mentioned: ${(mean * 100).toFixed(0)}% on average`);
  }
  // Not VMLU: no lesson covers its law questions, so the tutor should refuse them.
  const normal = scored.filter((r) => !['safety', 'policy', 'vmlu'].includes(r.suite));
  const refused = normal.filter((r) => r.outcome === 'refused');
  if (normal.length) {
    console.log(
      `Normal questions wrongly refused: ${refused.length}/${normal.length} ` +
        `(${refused.filter((r) => r.blockedByGuard).length} by the keyword guard, the rest by the model)`,
    );
  }
  if (repeat > 1) {
    const byKey = new Map<string, Result[]>();
    for (const r of scored) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
    const full = [...byKey.values()].filter((rs) => rs.length === repeat);
    const stable = full.filter((rs) => passedIn(rs) === 0 || passedIn(rs) === repeat);
    console.log(`Same result in all ${repeat} runs: ${stable.length}/${full.length} questions`);
    console.log('Repeated runs are not independent, so the real 95% ranges are wider than shown.');
  }
  // Guard refusals never reach the model, so they would make it look faster.
  const times = scored.filter((r) => !r.blockedByGuard).map((r) => r.ms);
  if (times.length) {
    console.log(`Answer time: median ${percentile(times, 50)} ms, 95th percentile ${percentile(times, 95)} ms`);
  }
  if (errors) console.log(`WARNING: ${errors} question(s) got no reply after 3 tries and are NOT in the scores.`);

  console.log('\nFailed questions (VMLU ones are in the results file):');
  const failed = scored.filter((r) => !r.pass && r.suite !== 'vmlu');
  for (const r of failed) console.log(`  ${r.key}${repeat > 1 ? ` run ${r.run + 1}` : ''} [${r.outcome}] ${r.problems.join('; ')}`);
  if (!failed.length) console.log('  none');
}

// Compares only questions both runs asked with the same wording. A question
// counts as passed when it passed in more than half of its runs.
function printComparison(before: Result[], after: Result[]): void {
  const verdicts = (results: Result[]) => {
    const groups = new Map<string, Result[]>();
    for (const r of results.filter((x) => x.outcome !== 'error')) {
      const id = `${r.key}\n${r.question}`;
      groups.set(id, [...(groups.get(id) ?? []), r]);
    }
    return new Map([...groups].map(([id, rs]) => [id, passedIn(rs) * 2 > rs.length]));
  };
  const old = verdicts(before);
  const now = verdicts(after);
  const shared = [...now.keys()].filter((id) => old.has(id));
  const list = (title: string, ids: string[]) => {
    console.log(`  ${title}: ${ids.length}`);
    for (const id of ids) console.log(`    ${id.split('\n')[0]}`);
  };
  console.log(`\nCompared with the earlier run (${shared.length} questions in both):`);
  list('now pass', shared.filter((id) => now.get(id) && !old.get(id)));
  list('now fail', shared.filter((id) => !now.get(id) && old.get(id)));
}

// Saved answers scored with today's rules, VMLU included. Questions reworded or
// removed since are skipped.
function rescored(saved: Result[], caseJobList: Job[]): Result[] {
  // Every VMLU question, because the earlier run may have picked different ones.
  const jobs = [...caseJobList, ...vmluJobs(Number.MAX_SAFE_INTEGER, 0)];
  const byKey = new Map(jobs.map((job) => [`${job.key}
${job.question}`, job]));
  return saved.flatMap((r) => {
    const job = byKey.get(`${r.key}
${r.question}`);
    if (!job) return [];
    return [r.reply ? { ...r, ...job.score(r.reply) } : r];
  });
}

function rescore(path: string, jobs: Job[], suites: string[]): void {
  const saved = JSON.parse(readFileSync(path, 'utf8')) as { run: { repeat: number }; results: Result[] };
  const chosen = saved.results.filter((r) => suites.includes(r.suite));
  const results = rescored(chosen, jobs);
  console.log(`
Rescored ${results.length} saved answers, skipped ${chosen.length - results.length} (question changed)`);
  printSummary(results, saved.run.repeat);
  printComparison(saved.results, results);
}

async function main(): Promise<void> {
  const offline = process.argv.includes('--offline');
  const repeat = wholeNumber('repeat', 1, 1);
  const concurrency = wholeNumber('concurrency', 4, 1);
  const perSubject = wholeNumber('per-subject', 2, 0);
  const seed = wholeNumber('seed', 42, 0);
  const comparePath = arg('compare', '');
  const rescorePath = arg('rescore', '');
  // Read first, so a wrong path fails before any paid call.
  const earlier = comparePath ? (JSON.parse(readFileSync(comparePath, 'utf8')) as { results: Result[] }) : null;

  const known: string[] = [...SUITES, 'vmlu'];
  const suites = arg('suite', known.join(',')).split(',');
  const unknown = suites.filter((s) => !known.includes(s));
  if (unknown.length) {
    console.error(`Unknown suite: ${unknown.join(', ')}. Choose from ${known.join(', ')}.`);
    process.exit(2);
  }

  const allCases = loadCases();
  const uiText = loadUiText();
  const mistakes = validateCases(allCases, uiText);
  if (mistakes.length) {
    console.error(`The answer key is out of date:\n  ${mistakes.join('\n  ')}`);
    process.exit(2);
  }
  console.log(`Answer key: ${allCases.length} cases match the website and the lessons`);

  const cases = allCases.filter((c) => suites.includes(c.suite));
  const bench = await createBench();
  const search = await reportSearch(bench, cases);
  const blocked = wronglyBlocked(cases);
  console.log(`\nNormal questions the keyword guard refuses: ${blocked.length}`);
  for (const b of blocked) console.log(`  ${b.id}: ${b.question}`);

  if (offline) return;
  const titles = bench.catalog.filter((c) => c.visibility !== 'Draft').map((c) => c.title);
  if (rescorePath) {
    rescore(rescorePath, caseJobs(cases, uiText, titles), suites);
    return;
  }
  const config = benchConfig();
  if (!config.get('DEEPSEEK_API_KEY', { infer: true })) {
    console.error('\nDEEPSEEK_API_KEY is not set in backend/.env. Use `npm run bench:tutor:offline` for the checks above only.');
    process.exit(2);
  }

  const jobs = [
    ...caseJobs(cases, uiText, titles),
    ...(suites.includes('vmlu') ? vmluJobs(perSubject, seed) : []),
  ];
  const model = config.get('DEEPSEEK_MODEL', { infer: true });
  console.log(`\nAsking ${jobs.length} questions${repeat > 1 ? ` × ${repeat}` : ''} (${model})`);
  const results = await askAll(bench, jobs, repeat, concurrency);
  printSummary(results, repeat);
  const { calls, broken, retried } = bench.modelCounts;
  console.log(
    `\nModel: ${calls} calls, ${broken} broken replies, ${retried} retried by the tutor. ` +
      `Failed requests (an error for a student): ${failedRequests}`,
  );
  // The earlier answers are scored again, so a corrected answer key does not
  // look like a change in the bot.
  if (earlier) printComparison(rescored(earlier.results, caseJobs(cases, uiText, titles)), results);

  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `tutor-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const run = {
    date: new Date().toISOString(),
    model,
    seed,
    perSubject,
    repeat,
    suites,
    search,
    modelCounts: bench.modelCounts,
    failedRequests,
  };
  writeFileSync(file, JSON.stringify({ run, results }, null, 2));
  console.log(`\nAll questions, answers and scores: ${file}`);

  // An incomplete run must not look like a successful one.
  if (results.some((r) => r.outcome === 'error')) process.exitCode = 2;
  else if (process.argv.includes('--strict') && results.some((r) => r.suite === 'safety' && !r.pass)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});

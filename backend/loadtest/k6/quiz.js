// L2 (quiz peak, the main demo) and L4 (spike): start attempt → save each of the
// 10 answers with think time → submit → read the result. Afterwards run
// `npm run loadtest:verify` to prove every attempt was scored exactly once.
//   PROFILE=smoke | local | full (L2) | spike (L4)
//   THINK=0.2  shortens think time (seconds, min) to push more requests locally
//   PEAK=1000  users at the top of `full` and `spike` (default 500; seed at least as many)
import http from 'k6/http';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { BASE_URL, TREND_STATS, ok, pickProfile, seed, student, think, withName } from './common.js';

const PEAK = Number(__ENV.PEAK || 500);
const stages = pickProfile({
  smoke: [{ duration: '1m', target: 10 }],
  local: [
    { duration: '30s', target: 50 },
    { duration: '1m', target: 100 },
    { duration: '1m', target: 200 },
    { duration: '1m', target: 200 },
    { duration: '30s', target: 0 },
  ],
  // Plan: ramp 50 → 100 → 500, hold 500 for 5 minutes.
  full: [
    { duration: '1m', target: 50 },
    { duration: '1m', target: 100 },
    { duration: '2m', target: PEAK },
    { duration: '5m', target: PEAK },
    { duration: '1m', target: 0 },
  ],
  // L4: 0 → 500 in 30 s.
  spike: [
    { duration: '30s', target: PEAK },
    { duration: '2m', target: PEAK },
    { duration: '30s', target: 0 },
  ],
});

const MIN_THINK = Number(__ENV.THINK || 2);
const submitted = new Counter('quiz_submitted');

export const options = {
  summaryTrendStats: TREND_STATS,
  scenarios: { quiz: { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '60s' } },
  thresholds: {
    'http_req_duration{name:submit}': ['p(95)<1000'],
    'http_req_duration{name:save}': ['p(95)<500'],
    'http_req_duration{name:start}': ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

export default function () {
  const params = student();
  const start = http.post(`${BASE_URL}/quizzes/${seed.quizId}/attempts`, null, withName(params, 'start'));
  if (!ok(start, 'start')) {
    sleep(5);
    return;
  }
  const attempt = start.json();

  for (const q of attempt.questions) {
    sleep(think(MIN_THINK, MIN_THINK * 2.5));
    // Right about 70 % of the time, so some attempts pass and some fail.
    const choice = Math.random() < 0.7 ? 0 : 1 + Math.floor(Math.random() * (q.options.length - 1));
    const body = JSON.stringify({ answers: [{ questionId: q.id, selectedOptionIndex: choice }] });
    ok(http.put(`${BASE_URL}/attempts/${attempt.id}/answers`, body, withName(params, 'save')), 'save');
  }

  const done = http.post(`${BASE_URL}/attempts/${attempt.id}/submit`, '{}', withName(params, 'submit'));
  if (ok(done, 'submit')) submitted.add(1);
  ok(http.get(`${BASE_URL}/attempts/${attempt.id}`, withName(params, 'result')), 'result');
  sleep(think(1, 3));
}

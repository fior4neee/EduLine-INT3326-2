// L1 / L1b: catalog read. GET /courses → GET /courses/:slug.
// Run once with the cache off and once on (CACHE_DRIVER on the API), and
// compare p95 (ADR-006). LABEL only names the run in the summary.
import http from 'k6/http';
import { sleep } from 'k6';
import { BASE_URL, TREND_STATS, ok, pickProfile, seed, student, think, withName } from './common.js';

const stages = pickProfile({
  smoke: [{ duration: '30s', target: 10 }],
  local: [
    { duration: '30s', target: 50 },
    { duration: '1m', target: 100 },
    { duration: '30s', target: 0 },
  ],
  // Plan: 50 → 200 VUs over 5 min.
  full: [
    { duration: '1m', target: 50 },
    { duration: '3m', target: 200 },
    { duration: '1m', target: 200 },
    { duration: '30s', target: 0 },
  ],
});

export const options = {
  summaryTrendStats: TREND_STATS,
  scenarios: { catalog: { executor: 'ramping-vus', startVUs: 1, stages } },
  thresholds: {
    'http_req_duration{name:catalog}': ['p(95)<300'],
    'http_req_duration{name:course}': ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
  tags: { label: __ENV.LABEL || 'catalog' },
};

export default function () {
  const params = student();
  const page = 1 + Math.floor(Math.random() * 2);
  ok(http.get(`${BASE_URL}/courses?page=${page}&pageSize=12`, withName(params, 'catalog')), 'catalog');
  sleep(think(0.5, 2));
  ok(http.get(`${BASE_URL}/courses/${seed.course.slug}`, withName(params, 'course')), 'course');
  sleep(think(1, 3));
}

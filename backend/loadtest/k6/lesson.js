// L3: lesson open. GET /lessons/:id for the video lesson (enrollment check and
// a signed media link per request) and a text lesson.
import http from 'k6/http';
import { sleep } from 'k6';
import { BASE_URL, TREND_STATS, ok, pickProfile, seed, student, think, withName } from './common.js';

const stages = pickProfile({
  smoke: [{ duration: '30s', target: 10 }],
  local: [
    { duration: '30s', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '20s', target: 0 },
  ],
  // Plan: 200 VUs.
  full: [
    { duration: '1m', target: 200 },
    { duration: '3m', target: 200 },
    { duration: '30s', target: 0 },
  ],
});

export const options = {
  summaryTrendStats: TREND_STATS,
  scenarios: { lesson: { executor: 'ramping-vus', startVUs: 1, stages } },
  thresholds: {
    'http_req_duration{name:video-lesson}': ['p(95)<300'],
    'http_req_duration{name:text-lesson}': ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const params = student();
  ok(http.get(`${BASE_URL}/lessons/${seed.videoLessonId}`, withName(params, 'video-lesson')), 'video lesson');
  sleep(think(1, 3));
  const text = seed.textLessonIds[Math.floor(Math.random() * seed.textLessonIds.length)];
  ok(http.get(`${BASE_URL}/lessons/${text}`, withName(params, 'text-lesson')), 'text lesson');
  sleep(think(1, 3));
}

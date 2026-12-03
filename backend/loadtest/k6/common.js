// Shared by the k6 scenarios (docs/capacity-and-load-test.md §2).
//   BASE_URL  API base, default http://localhost:8000/api/v1
//             (from the k6 Docker image: http://host.docker.internal:8000/api/v1)
//   PROFILE   smoke | local | full (see each scenario)
//   TOKENS    path to tokens.json from `npm run loadtest:seed`, default ../tokens.json
import { SharedArray } from 'k6/data';
import { check, fail } from 'k6';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8000/api/v1').replace(/\/+$/, '');
export const PROFILE = __ENV.PROFILE || 'smoke';
// Shown in the summary and in --summary-export (k6 leaves out p(99) by default).
export const TREND_STATS = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'];

const data = new SharedArray('loadtest', () => [JSON.parse(open(__ENV.TOKENS || '../tokens.json'))]);
export const seed = data[0];

if (Date.parse(seed.expiresAt) < Date.now()) {
  fail(`The tokens expired at ${seed.expiresAt}. Run npm run loadtest:seed again.`);
}

// Each virtual user acts as its own student. Requests are rate limited per
// user, and all k6 traffic comes from one IP, so every request carries a token.
export function student() {
  const token = seed.tokens[(__VU - 1) % seed.tokens.length];
  return { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } };
}

export function withName(params, name) {
  return { ...params, tags: { ...(params.tags || {}), name } };
}

// Fails the check (counted in checks) and logs the error code, never the token.
export function ok(res, name, status = 200) {
  const passed = check(res, { [`${name} ${status}`]: (r) => r.status === status });
  if (!passed && __ENV.DEBUG) {
    let code = '';
    try {
      code = res.json('error.code');
    } catch (_) {
      code = String(res.body).slice(0, 80);
    }
    console.warn(`${name}: HTTP ${res.status} ${code}`);
  }
  return passed;
}

// Random wait between min and max seconds ("think time").
export function think(min, max) {
  return min + Math.random() * (max - min);
}

export function pickProfile(profiles) {
  const p = profiles[PROFILE];
  if (!p) fail(`Unknown PROFILE=${PROFILE}. Use one of: ${Object.keys(profiles).join(', ')}`);
  return p;
}

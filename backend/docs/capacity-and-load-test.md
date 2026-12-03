# Capacity, Load Test and Credit Plan (M1 + M5, Week 9)

Closes root README §16 open decision: *"Cloud SQL connection limit vs Cloud Run max-instances"*.

## 1. The connection budget

Cloud Run scales the API out to many instances. Each instance opens its own Prisma connection pool. If the instances together open more connections than Cloud SQL allows, new connections fail exactly at peak load, which is the quiz test we have to demo.

```
api.maxInstances × api.poolSize
+ worker.maxInstances × worker.poolSize
+ reserve (migrations, psql, Cloud SQL internal)          ≈ 5
≤ Cloud SQL max_connections
```

- Read the real limit after creating the instance: `SHOW max_connections;`. It depends on the machine type, and small shared-core tiers are low. It can be raised with the `max_connections` database flag if memory allows.
- Prisma pool size: set it explicitly in the URL, `DATABASE_URL=…?connection_limit=10&pool_timeout=10`. The default is based on CPU count (about 3 for a 1-vCPU instance), which is too small for 80 concurrent requests.
- Cloud Run defaults: concurrency 80 requests per instance, max instances 100. **Always set `--max-instances` explicitly**; 100 × 10 connections would exceed any small Cloud SQL tier.

### Starting values (to be tuned by the week 9 test)

| Setting | api | worker |
|---|---|---|
| CPU / memory | 1 vCPU / 512 MiB | 1 vCPU / 512 MiB |
| `--concurrency` | 80 | 10 (jobs are slower, call external APIs) |
| `--min-instances` | 0 normally, **1 during demo and load test** (no cold start) | 0 |
| `--max-instances` | 4 | 2 |
| `connection_limit` | 10 | 3 |
| DB connections used | 40 | 6 |
| Total with reserve | **≈ 51** → Cloud SQL tier must allow at least ~60 | |

Example rule: if `SHOW max_connections` returns 100, the API can go to `max-instances 8` with pool 10 (80 + 6 + 5 = 91).

Rough throughput check: a quiz submit is ~5 short queries (a few ms each). One instance with 10 connections can run 10 transactions at a time, so a few hundred submits per second per instance in theory. Bottlenecks will more likely be CPU (argon2 on login, JSON) or slow queries, which is what the test is for.

## 2. Load test scenarios (k6)

Test data (M2 seed script): 1 course, 1 quiz with 10 questions, **500 student accounts enrolled**.

Login is rate limited and argon2 is deliberately slow, so do **not** log in 500 users inside the test. Log them in during `setup()` (spread over time) or with a seed endpoint that only exists in the test environment, and pass the tokens to the virtual users.

| ID | Scenario | Flow per virtual user | Load profile | Pass criteria |
|---|---|---|---|---|
| L1 | Catalog read | `GET /courses` → `GET /courses/:id` | 50 → 200 VUs over 5 min | p95 < 300 ms, errors < 1 % |
| L1b | Same, cache ON vs OFF | as L1 | as L1, run twice | Report both p95 values (ADR-006) |
| L2 | **Quiz peak** (main demo) | start attempt → 10 × save answer (2–5 s think time) → submit → get result | ramp 50 → 100 → 500 VUs, hold 500 for 5 min | p95 submit < 1 s, errors < 1 %, **every attempt scored exactly once** |
| L3 | Lesson open | `GET /lessons/:id` (signed URL generation) | 200 VUs | p95 < 300 ms |
| L4 | Spike | 0 → 500 VUs in 30 s on L2 | | Shows cold starts and scale-out speed |

After L2, verify in SQL: `SELECT count(*) FROM quiz_attempts WHERE status='Submitted' AND score IS NULL` = 0, and no student has two `InProgress` attempts.

### What to record (fill in during week 9)

| Metric | Source | L2 @100 VUs | L2 @500 VUs before fix | L2 @500 VUs after fix |
|---|---|---|---|---|
| Throughput (req/s) | k6 | | | |
| Latency p50 / p95 / p99 | k6 | | | |
| Error rate | k6 | | | |
| API instance count | Cloud Run metrics | | | |
| API CPU / memory | Cloud Run metrics | | | |
| DB connections in use | Cloud SQL metrics | | | |
| DB CPU | Cloud SQL metrics | | | |
| Slowest queries | Cloud SQL Query Insights | | | |

## 3. Credit plan ($300 trial)

Resources that bill **per hour even when nobody uses them** are created only when needed and stopped between demos.

| Resource | Bills while idle? | Create in | Between demos |
|---|---|---|---|
| Cloud Run api / worker | No (with `min-instances 0`) | Week 3 (dev deploy) | Keep `min-instances 0` |
| Cloud Storage buckets | Storage only (small) | Week 4 | Keep |
| Pub/Sub | No (per message) | Week 7 | Keep |
| **Cloud SQL** | **Yes** (instance hours) | Week 3 | **Stop the instance** (`gcloud sql instances patch … --activation-policy=NEVER`); storage still bills |
| **External HTTPS LB + CDN** | **Yes** (forwarding rule, ~$18/month per root README) | Week 4 (needed for CDN signed URLs) | Keep from week 4; before that use GCS V4 signed URLs |
| **Memorystore Redis** | **Yes** (~$35/month minimum per root README) | Week 5 **only if** ADR-006 measurements justify it | Delete between demos |
| Vertex AI | Per request | Week 8 | Per-user rate limit |

Must do on day one of using GCP (M1):
1. Billing **budget with alerts at 50 % / 80 % / 100 %** of the credit, sent to M1 and M5.
2. Labels on every resource: `app=eduline`, `owner=<member>`, `env=dev|demo`, so the billing report shows what costs money.
3. Weekly check of the billing report in the Monday meeting (1 line in the progress slide).

Monthly estimates for 100 / 1,000 / 10,000 users are M5's week 10 cost analysis; the table above is only about not running out of credit before week 9.

## 4. Running the load test (M2, week 9)

Everything is in `backend/`. k6 runs from its Docker image, so nothing else needs installing.

```powershell
# 1. Data: 500 students enrolled in "load-test-course", a 10-question quiz, and
#    signed tokens in loadtest/tokens.json (valid 3 h; signed with this .env's JWT secret).
npm run loadtest:seed                      # --students 100 for a smaller run, --clean to remove

# 2. The API, with a pool big enough for the test (§1), e.g. in .env:
#    DATABASE_URL=...?connection_limit=20&pool_timeout=10
npm run build; npm run start:prod         # not start:dev: watch mode costs CPU

# 3. A scenario. PROFILE = smoke | local | full (L2 also: spike = L4)
docker run --rm -i -v "${PWD}/loadtest:/loadtest" -w /loadtest/k6 `
  -e BASE_URL=http://host.docker.internal:8000/api/v1 -e PROFILE=local `
  grafana/k6:0.57.0 run --summary-export=/loadtest/results/quiz-local.json quiz.js

# 4. After L2/L4: every attempt scored exactly once
npm run loadtest:verify
```

| File | Scenario | Thresholds (fail the run when missed) |
|---|---|---|
| `k6/catalog.js` | L1 / L1b. Run with `CACHE_DRIVER=off`, then `redis`, and `-e LABEL=…` | p95 < 300 ms for the catalog and course page, errors < 1 % |
| `k6/quiz.js` | L2 (`full`: 50 → 100 → 500 VUs, hold 5 min) and L4 (`spike`) | p95 submit < 1 s, save < 500 ms, errors < 1 % |
| `k6/lesson.js` | L3 | p95 < 300 ms |

Notes:

- Every request carries a student token, because rate limits count per user and all k6 traffic comes from one IP. Through Cloud Armor (M5), allow the test machine's IP or raise the limit for the run.
- `THINK=0.2` shortens think time in `quiz.js`, to push a local machine harder with fewer VUs.
- Against Cloud Run: seed Cloud SQL with that environment's `DATABASE_URL` and `JWT_ACCESS_SECRET` (`npm run loadtest:seed -- --allow-production` if `NODE_ENV=production`), set `BASE_URL` to the API, and `--min-instances 1` first (§1). Remove the data afterwards with `--clean`.
- Results (`--summary-export`) go to `loadtest/results/`, which is not committed.

### Local results, 03/12/2026

One API process (production build, `connection_limit=20`, Redis cache on for the quiz runs), PostgreSQL 16 and Redis 7 in Docker, k6 0.57 in Docker, all on one 22-thread laptop. Cloud Run and Cloud SQL will differ: these numbers show the code's behaviour and its bottleneck, not cloud capacity. The cloud run (§2 table) is still M5's.

| Run | Load | p95 | Errors | Result |
|---|---|---|---|---|
| L1, cache off | 100 VUs | catalog 16.5 ms, course 19.7 ms | 0 % | ✅ |
| L1b, Redis cache | 100 VUs | catalog 8.9 ms, course 11.8 ms | 0 % | ✅ about 45 % lower |
| L2 `full` (the plan) | 50 → 100 → **500 VUs**, 5 min at 500 | submit **155 ms**, save 67 ms, start 102 ms | 0 % of 75,323 | ✅ 5,791 quizzes, all scored exactly once (`loadtest:verify`) |
| L2 `full`, **1,000 VUs** (`PEAK=1000`) | 50 → 100 → 1,000 VUs, 5 min at 1,000 | submit p90 892 ms, **p95 1.20 s**, p99 1.88 s; save p95 557 ms, p99 1.05 s; start p95 803 ms | 0 % of 139,963 | ❌ p95 just over target (submit < 1 s, save < 500 ms); 10,761 quizzes, 222 req/s, all scored exactly once |
| L3 | 100 VUs | 8.3 ms (video and text lesson) | 0 % | ✅ |
| L4 spike, before fix | 0 → 500 VUs in 30 s, think time 0.2 s | submit 1.82 s | 0.004 % | ❌ capped at 269 req/s |
| L4 spike, after fix | same | submit 2.1 s, save 1.21 s | 0 % | ❌ but 350 req/s (+30 %), 30 % more quizzes |

#### Performance targets (NFR) against the measured values

Measured 03/12/2026 on the setup above, Redis cache on, at the plan's load for each row. Target / measured.

| Route group | Load | p90 | p95 | p99 | Errors | Met |
|---|---|---|---|---|---|---|
| Catalog read (`GET /courses`, `GET /courses/{slug}`) | 200 VUs (L1 `full`) | < 200 ms / 3.9 ms (course page 5.5 ms) | < 300 ms / 4.3 ms (6.1 ms) | < 800 ms / 5.5 ms (7.3 ms) | < 1 % / 0 % of 24,092 | ✅ |
| Open lesson, including the signed URL | 200 VUs (L3 `full`) | < 200 ms / 7.3 ms | < 300 ms / 7.9 ms | < 800 ms / 10.2 ms | < 1 % / 0 % of 22,606 | ✅ |
| Quiz submit at 500 users | 500 VUs (L2 `full`) | < 600 ms / 38 ms | < 1 s / 46 ms | < 2 s / 72 ms | < 1 % / 0 % of 75,505 | ✅ 16,566 quizzes, all scored exactly once |
| Notification delivered (grade → student's notification) | 300 grades in 60 s during the 500-VU quiz run | 1.48 s | < 10 s / 1.61 s | 1.66 s | 0 of 300 grades failed, 0 notifications missing | ✅ |
| *Quiz submit at 1,000 users (beyond the plan)* | 1,000 VUs | 892 ms | 1.20 s | 1.88 s | 0 % of 139,963 | ❌ p95 over 1 s on one instance |

- Lesson open: the test lesson has no uploaded video, so the link is the development sample, not a signed Cloud CDN URL; the enrollment and access checks run as usual. Signing a CDN URL is a local HMAC (no network call), so on GCS it should add well under a millisecond.
- Notification time is from sending the grade request to the notification row existing, with the API's in-process outbox polling every 2 s (`OUTBOX_POLL_INTERVAL_MS=2000`). On the cloud the event also goes through Pub/Sub and the worker, which adds its own delay: measure it there with `npm run loadtest:notify -- --api <cloud API>`.
- The quiz at 500 VUs was faster in this run (submit p95 46 ms) than in the first run (155 ms) with the same code. The first run started right after a rebuild and with other work on the laptop; take this spread as normal run-to-run change, and compare runs only on the same machine and conditions.

**Bottleneck found:** at the spike, the API process used 288 % of a core (JavaScript plus Prisma's query engine) while PostgreSQL used 52 % and Redis under 1 %. One API instance is CPU-bound; the database is not the limit.

**Fixed (backend README change 89):** saving an answer took about 13 database round trips and now takes 4: the quiz and its questions are cached (they cannot change once attempted, and edits clear the cache), each answer is one conditional `UPDATE` instead of a 4-step transaction, and the response is built without reading it back. Scoring writes points with one `UPDATE` per distinct value instead of one per answer.

**At 1,000 users** one instance is just past its limit: no request failed, but the slowest 5 % waited over a second. During the hold the API used 205 % of a core (the spike saturated at 288 %), PostgreSQL 35 % and 21 connections (the pool of 20 plus one check), Redis 3 %. The median stayed low (submit 114 ms): most students noticed nothing, and the waits are queueing in the busy process, not slow queries. A second instance halves the load on each, which puts both back under the targets.

**What this means for Cloud Run:** the spike used think times of 0.2 s, about 10 times the plan's. At the plan's think time, one instance passes 500 VUs with a large margin. For spikes, the limit scales with instances: keep `--concurrency 80`, `--max-instances 4` and `connection_limit=10` (§1); 4 instances use at most 40 connections. Measure DB connections and CPU in Cloud SQL during the cloud run.


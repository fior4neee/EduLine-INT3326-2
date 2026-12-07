# Docs

Architecture, decisions, and review material. Code-level API shapes live in [`backend/README.md`](../backend/README.md).

| File | What it answers | Week | Owner |
|---|---|---|---|
| [architecture.md](architecture.md) | What are the components and how does data flow? (diagram: `architecture.drawio`, `architecture.png`) | 1 | M1 |
| [architecture-decisions.md](architecture-decisions.md) | Why GCP, monolith, PostgreSQL, CDN, async, Redis, SPA, header token? | 1–10 | M1 |
| [integration-review.md](integration-review.md) | Where do the README, schema, backend and frontend disagree, and who fixes it? | rolling | M1 |
| [rbac-matrix.md](rbac-matrix.md) | Who can call which endpoint, and the authorization test cases | 3–7 | M1, M2 |
| [storage-cdn-iam.md](storage-cdn-iam.md) | Buckets, object keys, upload/view flows, signed URL TTLs, service accounts | 4 | M1, M5, M6 |
| [quiz-submission-design.md](quiz-submission-design.md) | How quiz start/save/submit stay correct under concurrent load | 6 | M1, M2, M3 |
| [security-checklist.md](security-checklist.md) | Coding rules for every PR, and the week 8 review | 3–8 | M1 |
| [capacity-and-load-test.md](capacity-and-load-test.md) | DB connections vs Cloud Run instances, k6 scenarios, GCP credit plan | 9 | M1, M5 |
| [ai-tutor.md](ai-tutor.md) | AI tutor: DeepSeek + Vietnamese embeddings over the public catalog, security layers, eval | 8 | M2 |
| [tutor-benchmark.md](tutor-benchmark.md) | AI tutor benchmark: what it measures, how to run it, how to add questions, results | 8 | M2 |
| [cost-estimate.md](cost-estimate.md) | Monthly cost for 100 / 1,000 / 10,000 users, what dominates it, how to lower it | 10 | M2 (for M5's week 10 analysis) |
| [cloud-data-plan.md](cloud-data-plan.md) | How local data gets to Cloud SQL, files to Cloud Storage, and who runs the shared demo environment | 5–7 | M1, M6 |

## Diagrams

The diagrams marked "SVG" were redrawn on 2026-12-07 to match the code at that date (they are the figures in the technical report). Their `.svg` file is the source; the PNG is a 2× render. The others are still in [`diagrams.drawio`](diagrams.drawio), which holds the week 1–7 design versions.

| Diagram | Week | File |
|---|---|---|
| Architecture as deployed (dashed = planned/optional) | 10 | [architecture.png](architecture.png) · SVG `architecture.svg` |
| Architecture with the AI tutor (code-level) | 9 | [diagrams/architecture-ai-tutor.png](diagrams/architecture-ai-tutor.png) · SVG |
| Use cases (Student / Instructor / Admin), current | 9 | [diagrams/use-cases-current.png](diagrams/use-cases-current.png) · SVG |
| Use cases, week 1 design | 1 | [diagrams/use-cases.png](diagrams/use-cases.png) · drawio |
| Database schema, all 22 tables from `schema.prisma` | 10 | [diagrams/erd.png](diagrams/erd.png) · SVG |
| Deployment (Cloud Run settings, service accounts, secrets, Pub/Sub, Scheduler) | 10 | [diagrams/deployment.png](diagrams/deployment.png) · SVG |
| Sequence 1: upload video/PDF with signed URL | 10 | [diagrams/seq-1-upload-media.png](diagrams/seq-1-upload-media.png) · SVG |
| Sequence 2: open lesson, enrollment check, CDN (design) | 4 | [diagrams/seq-2-open-lesson.png](diagrams/seq-2-open-lesson.png) · drawio |
| Sequence 3: two concurrent quiz submits | 10 | [diagrams/seq-3-quiz-submit.png](diagrams/seq-3-quiz-submit.png) · SVG |
| Sequence 4: grade → outbox → Pub/Sub → worker → notification | 10 | [diagrams/seq-4-grade-notification.png](diagrams/seq-4-grade-notification.png) · SVG |

Redraw the ERD when the schema changes. To edit an SVG diagram, change the `.svg` text and render it again (any browser can screenshot it at 2×). To edit a drawio diagram, open the `.drawio` file in [app.diagrams.net](https://app.diagrams.net) (File → Open from → Device), then File → Export as → PNG over the matching file.

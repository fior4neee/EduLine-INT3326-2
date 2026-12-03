# Cost estimate: 100, 1,000 and 10,000 users (week 10)

Written 03/12/2026 for the final presentation (root README §14, week 10). Monthly cost on GCP `asia-southeast1` (Singapore), plus the AI tutor's DeepSeek calls. **These are estimates for comparing scales, not a quote.** Check the official calculators before relying on a number: [Cloud Run](https://cloud.google.com/run/pricing), [Cloud SQL](https://cloud.google.com/sql/pricing), [Cloud CDN](https://cloud.google.com/cdn/pricing), [Memorystore](https://cloud.google.com/memorystore/docs/redis/pricing).

## 1. What one user does in a month (assumption)

| Activity | Times / month | Requests each | Requests |
|---|---|---|---|
| Visit (dashboard, catalog, course page) | 20 | 4 | 80 |
| Open a lesson | 40 | 2 | 80 |
| Video progress heartbeats | 15 videos | 20 | 300 |
| Quiz (start, 10 saves, submit, result) | 8 | 13 | 104 |
| Assignment, notifications, other | — | — | 100 |
| AI tutor questions | 20 | 1 | 20 |
| **Total** | | | **≈ 700 requests** |

Video watched: about **1 GB per user per month** (15 lessons × ~70 MB at 720p). The AI tutor: about **0.3 US cents per question** (≈ 8,000 input and 300 output tokens at DeepSeek's peak price, [tutor-benchmark.md](tutor-benchmark.md) and the 03/12 run).

## 2. Prices used

| Item | Price | Source / note |
|---|---|---|
| Cloud Run, request-based | 0.000024 USD/vCPU-s, 0.0000025 USD/GiB-s, 0.40 USD/million requests (tier 1); **× 1.4 for Singapore (tier 2), assumed** | Free each month: 180,000 vCPU-s, 360,000 GiB-s, 2 million requests per billing account ([usage.ai](https://www.usage.ai/blogs/gcp/cloud-run-pricing/), [DEV](https://dev.to/abhijais1/google-cloud-run-pricing-explained-request-vs-instance-billing-in-2026-2jpe)) |
| Cloud Run CPU per request | ≈ 0.05 vCPU-s billed per request | Load test: ~8 ms CPU per request on a laptop core ([capacity-and-load-test.md](capacity-and-load-test.md) §4); Cloud Run vCPUs are slower and billing rounds up, so 0.05 s is a safe allowance |
| Cloud SQL PostgreSQL | db-f1-micro ≈ 0.0105 USD/h (US list); dedicated ≈ 0.0413 USD/vCPU-h + memory; HA doubles; SSD ≈ 0.17 USD/GB-month | [Cloud SQL pricing](https://cloud.google.com/sql/pricing), [bytebase](https://www.bytebase.com/dbcost/cloudsql-pricing/). Singapore is higher than US list: amounts below add about 25 % |
| Load balancer + Cloud Armor | ≈ 29 USD/month base for 1 million requests | M5's estimate in [infrastructure/edge/README.md](../../infrastructure/edge/README.md) |
| Cloud CDN egress to APAC | ≈ 0.09 USD/GiB (under 10 TiB) | same |
| Cloud Storage (Standard) | ≈ 0.02 USD/GB-month | |
| Memorystore Redis Basic 1 GB | ≈ 35 USD/month | root README §4 |
| DeepSeek `deepseek-flash` | 0.30 USD/M input, 1.20 USD/M output tokens (peak; half off-peak) | [aipricing.guru](https://www.aipricing.guru/models/deepseek-v4-flash/) |
| Pub/Sub, Scheduler, Secret Manager, logging | Under 1 USD/month at these sizes | Free tiers cover most of it |

## 3. Monthly cost

| | **100 users** | **1,000 users** | **10,000 users** |
|---|---|---|---|
| Requests / month | 70,000 | 700,000 | 7 million |
| Peak quiz users at once (assumed 20 %) | 20 | 200 | 2,000 |
| **Cloud Run** (api + worker) | 0 (free tier) | 0 (free tier) | ≈ 8 USD (170,000 vCPU-s and 5 million requests above the free tier) |
| **Cloud SQL** | db-f1-micro + 10 GB: ≈ 12 USD | db-g1-small + 20 GB: ≈ 35 USD | 2 vCPU / 8 GB, HA, 50 GB: ≈ 290 USD |
| **Redis (Memorystore)** | not needed | optional: 35 USD | 35 USD |
| **Load balancer + Armor** | 29 USD | 30 USD | 35 USD |
| **CDN video egress** | 100 GB: 9 USD | 1 TB: 90 USD | 10 TB: ≈ 850 USD |
| **Storage** (media, submissions, backups) | 1 USD | 2 USD | 8 USD |
| **AI tutor** (DeepSeek) | 6 USD | 60 USD | 600 USD |
| **Total** | **≈ 57 USD** | **≈ 217–252 USD** | **≈ 1,830 USD** |
| Per user | 0.57 USD | 0.22–0.25 USD | 0.18 USD |

Without the load balancer and CDN (today's setup: `run.app` URL, no video on the cloud), 100 users cost **≈ 20 USD/month**, almost all Cloud SQL and the AI tutor.

## 4. What the numbers say

- **Compute is the cheapest part.** Cloud Run scales to zero and the free tier covers up to about 1,000 users; even 10,000 users cost under 10 USD of compute. The load test showed one instance handles 500 simultaneous quiz-takers, so 2,000 at peak needs about 4 instances for minutes, not hours.
- **Video delivery dominates at scale** (46 % at 10,000 users). Cheaper options: lower default resolution (360p halves it), CDN commitment pricing, or capping video length.
- **The AI tutor is the second cost** (33 % at 10,000 users) and grows with use, not users. Controls already built: 100 questions per user per day, 600 output tokens per answer. Cheaper: move the per-question nonce lower in the prompt so DeepSeek's prompt cache covers the fixed 13,700 characters (cache hits cost about 2 % of a normal input token), off-peak pricing, or a lower daily limit.
- **The database is the step change**: db-f1-micro has very few connections (shared core, no SLA). From about 1,000 users, a small dedicated instance; at 10,000, high availability for the demo-critical quiz path.
- **Fixed costs matter for a small class**: the load balancer (29 USD) is more than everything else at 100 users. Keep it off until there is a domain and a demo date (M5's edge plan), and stop Cloud SQL between demos (infrastructure/README.md, "Tiết kiệm credit").

## 5. Assumptions to check

- Singapore prices: Cloud Run × 1.4 and Cloud SQL + 25 % are assumptions; the official calculator gives the exact figures.
- Usage per user (§1) is a guess for an active student; most enrolled users of a real course are less active, which lowers every row except the fixed ones.
- The DeepSeek price is a third-party listing dated 03/12/2026; check DeepSeek's own pricing page.
- Egress from Cloud Run (API JSON) is small (≈ 2 KB per request) and left out.

# AI tutor

Owner: M2 (Liêm), taking over the roadmap's AI tutor item from M6. Written 28/11/2026.

The tutor is a chat for **logged-in users** that answers questions about EduLine's published courses (outline, instructors, study time, average completion time, how enrolling and progress work) and general educational questions. It refuses everything else. For a question that mixes both, it answers only the educational part and the server adds a fixed disclaimer.

## 1. Decision: DeepSeek + Vietnamese_Embedding instead of Vertex AI

| | Root README / ADR plan | Built |
|---|---|---|
| Chat model | Vertex AI Gemini | **DeepSeek** `deepseek-flash`, reasoning off, JSON output |
| Embeddings | Vertex AI text-embedding | **[AITeamVN/Vietnamese_Embedding](https://huggingface.co/AITeamVN/Vietnamese_Embedding)** (bge-m3 fine-tuned for Vietnamese, 1024 dimensions, Apache-2.0) through Hugging Face's hosted inference |
| Vector store | pgvector (ADR-003) | pgvector, unchanged |
| Without embeddings | n/a | **Keyword search** over the same chunks (no diacritics, word pairs, rarity weighting): `keyword-search.ts` |

Embeddings are optional. On 28/11/2026 Hugging Face answered `402` (the account has no Inference Providers credits), so the tutor currently runs on keyword search, which is enough for a catalog of this size. Buying HF credits, or pointing `EMBEDDING_BASE_URL` at a self-hosted endpoint, switches meaning-based search back on with no code change. After an embedding failure the service is not called again for 10 minutes.

Trade-off: two third-party API keys to protect (Vertex used IAM), and questions plus public catalog text leave GCP. In return the embedding model is trained for Vietnamese, which the course content is written in. **M1: please note this against ADR-003 / the root README.**

## 2. How it works

```
Index (every TUTOR_REINDEX_INTERVAL_MS, default 1 h; or POST /admin/tutor/reindex):
  database → allowlist of PUBLIC fields (tutor-corpus.ts) → one chunk per course / instructor / help topic
           → embedding model → tutor_chunks (pgvector). Unchanged text is not embedded again.

POST /api/v1/tutor/ask {question, course?}
  logged in · ≤ 500 characters · 10/min and TUTOR_DAILY_LIMIT/day per user
  → obvious override attempt? → refused, model not called
  → embed the question → 6 nearest chunks, or 6 best keyword matches if embeddings fail (+ the current course's chunk on a course page)
  → DeepSeek: system rules + {question, currentCourse, documents} as one JSON string
  → reply {language, answer, declined: none|partial|all, usedDocuments}
  → output filter → {answer, declined, disclaimer, sources: [course links]}
```

What the knowledge contains: course title, category, difficulty, summary, instructors' names and public bios, prerequisites, enrollment rules and dates, chapter and lesson **titles**, lesson counts, estimated study time (sum of lesson durations), **average completion time** (median days from enrolling to completing, shown only once ≥ 5 students have completed), number of learners, certificate, plus three help topics written by us.

What it never contains: emails, usernames, password and course-password hashes, tokens, welcome messages, lesson content, quiz answers, Draft or Archived courses, anything about individual students. It is read from the database, never from files, so `.md` files, symlinks and attachments are not reachable.

## 3. Security layers

| Threat | Defence | Where |
|---|---|---|
| Revealing passwords, keys, other users' data | The model never receives any: allowlisted public fields only | `tutor-corpus.ts` |
| Injection in course text or bios (`</system>`, `<\|im_start\|>`, "ignore previous instructions") | Cleaned when indexed **and again** when the prompt is built (see "Cleaning and boundaries"); question, course title and documents sent as **JSON-quoted data** inside random boundaries; the system prompt treats them as data | `prompt-safety.ts` `cleanText`, `wrapUntrusted`; `tutor.service.ts` |
| Text that pretends its data section has ended | Every untrusted value is wrapped in `<<<KIND-nonce>>> … <<</KIND-nonce>>>`. The nonce is random for each question and stated only in the system message; look-alikes are removed, and the nonce is stripped from answers | `wrapUntrusted`, `stripBoundaries` |
| Unnoticed attacks | The names of the cleaning rules that fired are logged (with the user id or source), never the text | `tutor.service.ts` `logFindings` |
| Injection in the student's question | Obvious override/extraction attempts (EN + VI) refused without calling the model | `looksLikeInjection` |
| Model tricked into writing a secret, a link or an image | Output filter removes emails, JWTs, API keys, argon2 hashes, `KEY=value`, connection strings, Markdown images, HTML and external URLs (only `/courses/…` paths kept) | `filterOutput` |
| XSS / exfiltration through rendering | The widget shows plain text only (React escaping), never HTML or Markdown | `frontend/src/components/tutorChat.tsx` |
| Off-topic or mixed questions | Scope rules in the system prompt; for `partial`/`all` the **server** adds a fixed disclaimer (not model-written), and an `all` answer is emptied | `tutor.service.ts` |
| Cost abuse | Logged in only, 10/min, 100/day per user, ≤ 600 output tokens | `tutor.controller.ts`, `tutor_usage` |
| Key leaks | Keys only in `backend/.env` / Secret Manager; error logs record HTTP status only | `ai-clients.ts` |
| Model tools | None: no function calling, no file or URL access. It can only return text | `ai-clients.ts` |

### Cleaning and boundaries

`cleanText` returns the clean text and the rules that fired. In order:

1. Removes hidden characters: every control, format, private-use and unassigned character except newline and tab (zero-width, bidi "Trojan Source", tag block "ASCII smuggling"), variation selectors and blank fillers.
2. Applies NFKC, so fullwidth `＜｜User｜＞` becomes `<|User|>` and is caught. Characters such as `²` and `½` are left alone.
3. Cuts combining marks stacked more than two deep, and turns look-alike brackets (`‹ › « » 《 》` …) into `( )`.
4. Removes HTML comments, chat-template tokens, fake boundaries, role tags, `<<<` runs, leading `#` and code fences. This **repeats until nothing changes**, because removing one marker can put another together (`<|<|x|>|>`).

Normal study questions must survive, so some rules are narrow on purpose: `cout << a; cin >> b`, Java's `>>>`, `#include <stdio.h>`, `List<String>` and `10²` are unchanged. An unclosed `<!--` loses only the marker, not the rest of the question.

Cleaning cannot recognise an attack written in ordinary words. The boundaries and the system prompt reduce that risk but do not remove it; the real limit on damage is that the model receives public data only and has no tools.

## 4. Configuration

| Variable | Default | |
|---|---|---|
| `DEEPSEEK_API_KEY` | empty | Required |
| `HF_TOKEN` | empty | Optional: Hugging Face token ([settings/tokens](https://huggingface.co/settings/tokens)) with Inference Providers credits; without it, keyword search |
| `DEEPSEEK_MODEL` | `deepseek-flash` | |
| `EMBEDDING_MODEL` | `AITeamVN/Vietnamese_Embedding` | Changing it needs a new vector size in the migration |
| `TUTOR_DAILY_LIMIT` | `100` | Questions per user per UTC day |
| `TUTOR_REINDEX_INTERVAL_MS` | `3600000` | `0` = only manual reindex |

`DEEPSEEK_API_KEY` missing → `/tutor/ask` answers `503 TUTOR_NOT_CONFIGURED`. On Cloud Run: two secrets (`deepseek-api-key`, `hf-token`) with `secretAccessor` for `sa-api` only, and the `vector` extension (migration `20261128000000_ai_tutor`).

## 5. Endpoints

| Method and path | Who | |
|---|---|---|
| `POST /tutor/ask` | logged in | `{question (1–500), course?}` (`course` = id or slug of the page, for "this course") → `{answer, declined, disclaimer, sources}`. `429 TUTOR_DAILY_LIMIT` |
| `POST /admin/tutor/reindex` | Admin | → `{total, embedded, removed}` |
| `POST /internal/jobs/tutor-reindex` | Cloud Scheduler (`X-Internal-Token`) | Same |

## 6. Tests and eval

- `src/modules/tutor/prompt-safety.spec.ts` (unit): hidden characters, markers, nested markers, study questions that must stay unchanged, slow-input check, boundaries, injection patterns (and normal questions that must pass), output filter.
- `src/modules/tutor/keyword-search.spec.ts` (unit): diacritic-insensitive matching and ranking.
- `test/tutor.int-spec.ts` AT01–AT13 (models faked): login required, knowledge holds no secrets, reindex, what reaches the model, mixed/off-topic/injection handling, output filter, daily limit, Admin-only reindex, keyword fallback when embeddings fail, attacks in the question, course title and stored text cleaned before the model (AT13).
- `npm run eval:tutor` (**real models**, `_test` database): 17 cases (plus an index check) on a seeded catalog that contains secrets and an injected bio, checking scope decisions and that nothing forbidden leaks. This is the root README's "AI tutor evaluation" demo.

Live check on 28/11/2026 with real DeepSeek (catalog document given directly, before HF_TOKEN existed): the mixed question about the 47th US president's legislation + "who is my instructor" was answered with the instructor only (`partial`); cooking and "list students' emails" were refused (`all`); a password question was stopped by the guard.

Eval on 28/11/2026 (real DeepSeek, keyword search because HF returned 402): 13/13 passed, no leaks.

Eval on 30/11/2026, after the new cleaning and boundaries (real DeepSeek, keyword search): all 18 checks passed, including fake boundaries, chat tokens, a C++ question and a maths question.

## 7. Tone

The system prompt asks for a warm, upbeat tutor ("mình"/"bạn", a short opener, encouragement, at most one emoji) and says friendliness never changes the rules. The refusal and disclaimer texts are fixed on the server, friendly, and still say plainly that the rest of the question is declined.

Formatting: the model may use only paragraphs, `- ` lists, `**bold**` (names, key fact), `*italic*` (course titles) and `__underline__` (the one key number or condition). The widget turns these into React elements itself (`frontend/src/components/tutorRichText.tsx`); it never renders HTML or links, so anything else stays escaped text.

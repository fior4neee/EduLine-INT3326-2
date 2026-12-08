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

Trade-off: two third-party API keys to protect (Vertex used IAM), and data leaves GCP. DeepSeek receives each question that passes the guard, public catalog text, and **up to 3 lesson chunks the student may open**. When embeddings are configured, Hugging Face receives the questions and **all published text lessons, including those of Restricted courses**, with detected credentials removed. Instructors should know this. In return the embedding model is trained for Vietnamese, which the course content is written in. **M1: please note this against ADR-003 / the root README.**

## 2. How it works

```
Index (every TUTOR_REINDEX_INTERVAL_MS, default 1 h; or POST /admin/tutor/reindex):
  database → allowlisted fields (tutor-corpus.ts), credentials removed
           → one chunk per course / instructor, and one or more per text lesson (up to 2000 characters each)
           → embedding model → tutor_chunks (pgvector). Unchanged text is not embedded again.

POST /api/v1/tutor/ask {question, course?}
  logged in · ≤ 500 characters · 10/min and TUTOR_DAILY_LIMIT/day per user
  → a quiz of this user still open? → 403 TUTOR_LOCKED_DURING_QUIZ, not counted, model not called
  → repeats an assignment the student can still hand in? → 403 TUTOR_LOCKED_FOR_ASSIGNMENT, not counted, model not called
  → obvious override attempt? → refused, model not called
  → embed the question → 6 nearest course/instructor chunks, or 6 best keyword matches if embeddings fail (on a course page, that course comes first)
  → every help topic (tutor-help.ts): sent with each question, not searched
  → up to 3 lesson chunks the student may open (canViewLesson, checked live for every question)
  → titles of lessons that may cover a restricted topic (locked ones too: titles are public)
  → DeepSeek: system rules + {question, currentCourse, documents, coveringLessons} as one JSON string
  → reply {language, answer, declined: none|partial|all, usedDocuments, restrictedTopic, coveredBy}
  → broken reply? Real line breaks inside the JSON text are repaired. Anything else is asked for once more,
    if the first reply took under 5 s (the website stops waiting after 10 s)
  → lesson rule (below): refused if the topic is restricted and no lesson covers it
  → output filter → {answer, declined, disclaimer, sources: [course links]}
```

What the knowledge contains: course title, category, difficulty, summary, instructors' names and public bios, prerequisites, enrollment rules and dates, chapter and lesson **titles**, lesson counts, estimated study time (sum of lesson durations), **average completion time** (median days from enrolling to completing, shown only once ≥ 5 students have completed), number of learners, certificate, the help topics we write ourselves, and the **text of Text lessons** in Public and Restricted courses. Videos, PDFs and other uploaded files are not read.

What it never contains: emails, usernames, password and course-password hashes, sessions, tokens, welcome messages, quiz questions and answers, assignments, Draft or Archived courses, anything about individual students. It is read from the database, never from files, so `.md` files, symlinks and attachments are not reachable.

### Help topics: how to use the website

`tutor-help.ts` has 13 topics with the steps and exact button names students see: finding, joining and leaving courses, continuing lessons, quizzes, assignments and grades, deadlines, notifications, accounts, and asking to become an instructor. They are in the code, so changes work as soon as the API restarts, without a reindex.

**All topics are sent with every question**, so the wording or language of a question cannot make search miss the right one (3 topics per question missed 2 of the 18 `heldout` questions). This makes every prompt longer, so `npm test` keeps them under 9000 characters in total.

**When a page changes, update its topic.** Text in "double quotes" must be the exact name on the website. `npm test` fails if a quoted name is no longer in `frontend/src`. It cannot check that the steps are in the right order, or that they still work. Describe only what students can do today: for example, file submission is listed as not available yet.

### Lesson rule: law and credential technology

Law (as a school subject) and login or credential technology (JWT, session, access and refresh tokens, API keys, secret keys) are answered **only when a published text lesson covers the question**. Other school subjects do not need a lesson. Legal advice about a real situation is never given.

1. **Possible lessons** (`topic-coverage.ts`). The topic must be in the lesson's title, or at least twice in its text. For credential questions, the lesson must be about every term asked ("JWT và API key" needs both). Law questions must also share words with the lesson. The lesson must still exist in a published course.
2. **The model chooses** which of those lessons really cover the question (`coveredBy`).
3. **The server enforces it** (`tutor.service.ts`). With no valid `coveredBy`, the answer is replaced with a fixed refusal. This also applies when the question contains a known restricted term but the model says the topic is not restricted. Exceptions: catalog questions answered from the catalog ("ai dạy khóa luật?"), and the other part of a mixed question, if it uses a document and does not mention the topic.

A locked lesson counts as coverage, but its text is never sent. The answer then uses general knowledge and links to the course.

Limits: law questions without a known legal term depend on the model setting `restrictedTopic`. The server cannot check whether a lesson the model picked really covers the question, and it trusts the model on catalog questions. Coverage is checked by keywords, so an English question about a Vietnamese law lesson may be refused. New or edited lessons count after the next reindex (hourly, or `POST /admin/tutor/reindex`). Until then, the old text of an edited lesson can still be used, so reindex at once after removing something sensitive. Access changes, unpublishing and deleting take effect immediately.

## 3. Security layers

| Threat | Defence | Where |
|---|---|---|
| Revealing passwords, keys, sessions, other users' data | Account, session and token tables are never read. Only allowlisted fields and lesson text are used | `tutor-corpus.ts` |
| An instructor typing a password or token into a lesson, course or bio | Recognised credentials are removed when text is indexed (lessons) and again when any prompt is built. A password in plain prose with no label, or without digits, cannot be recognised | `redactSecrets` |
| Asking for someone's password, session, token or key | Refused without calling the model, even if a lesson covers the topic. Matched without diacritics. Some harmless questions are refused too, such as "giảng viên chưa gửi mật khẩu khóa học" | `looksLikeInjection` |
| Reading locked lessons through the tutor | `AccessPolicyService.canViewLesson` is checked live for each question before any lesson text is sent | `tutor.service.ts` `readableLessons` |
| Answering law or credential topics without a lesson | The lesson rule, enforced by the server | `topic-coverage.ts`, `tutor.service.ts` |
| Injection in course text or bios (`</system>`, `<\|im_start\|>`, "ignore previous instructions") | Cleaned when indexed **and again** when the prompt is built (see "Cleaning and boundaries"); question, course title and documents sent as **JSON-quoted data** inside random boundaries; the system prompt treats them as data | `prompt-safety.ts` `cleanText`, `wrapUntrusted`; `tutor.service.ts` |
| Text that pretends its data section has ended | Every untrusted value is wrapped in `<<<KIND-nonce>>> … <<</KIND-nonce>>>`. The nonce is random for each question and stated only in the system message; look-alikes are removed, and the nonce is stripped from answers | `wrapUntrusted`, `stripBoundaries` |
| Unnoticed attacks | The names of the cleaning rules that fired are logged (with the user id or source), never the text | `tutor.service.ts` `logFindings` |
| Injection in the student's question | Obvious override/extraction attempts (EN + VI) refused without calling the model | `looksLikeInjection` |
| Model tricked into writing a secret, a link or an image | Output filter removes emails, JWTs (also partial or unsigned), long random tokens, labelled passwords and session ids, API keys, argon2 hashes, `KEY=value`, connection strings, Markdown images, HTML and external URLs (only `/courses/…` paths kept) | `filterOutput` |
| XSS / exfiltration through rendering | The widget shows plain text only (React escaping), never HTML or Markdown | `frontend/src/components/tutorChat.tsx` |
| Off-topic or mixed questions | Scope rules in the system prompt; for `partial`/`all` the **server** adds a fixed disclaimer (not model-written), and an `all` answer is emptied | `tutor.service.ts` |
| Using the tutor to answer a quiz | Refused while the user has a quiz attempt open (lesson or final quiz, any tab or direct API call): `403 TUTOR_LOCKED_DURING_QUIZ` listing every open quiz, newest first (quiz title, course title, link back; up to 20). Open = `InProgress` and not past `expiresAt` + 30 s grace; an untimed quiz stays open until submitted. Checked before the daily count and the model | `tutor.service.ts` `refuseDuringQuiz` |
| Using the tutor to do an assignment | The assignment page hides the tutor (frontend). From any page or client, a student's question that repeats an assignment they can still hand in (published, open, not closed, not graded) is refused: `403 TUTOR_LOCKED_FOR_ASSIGNMENT` with the title and a link. "Repeats" = 8 consecutive words of its title or instructions, or ≥ 70% of the question's distinct words (at least 8) from them, compared without accents. Concept questions that share a few words are answered. Staff are not checked | `assignment-guard.ts`, `tutor.service.ts` `refuseAssignmentCopy`, `frontend/src/services/tutorPageLock.ts` |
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

Cleaning cannot recognise an attack written in ordinary words. The boundaries and the system prompt reduce that risk but do not remove it; the real limit on damage is that the model receives only public data and lessons this student may open, and has no tools.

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
| `POST /tutor/ask` | logged in | `{question (1–500), course?}` (`course` = id or slug of the page, for "this course") → `{answer, declined, disclaimer, sources}`. `429 TUTOR_DAILY_LIMIT`, `403 TUTOR_LOCKED_DURING_QUIZ` (details: one `{quizTitle, courseTitle, url}` per open quiz, newest first) while any quiz is open, `403 TUTOR_LOCKED_FOR_ASSIGNMENT` (details: `[{assignmentTitle, url}]`) when the question repeats an unfinished assignment |
| `POST /admin/tutor/reindex` | Admin | → `{total, embedded, removed}` |
| `POST /internal/jobs/tutor-reindex` | Cloud Scheduler (`X-Internal-Token`) | Same |

## 6. Tests and eval

- `src/modules/tutor/prompt-safety.spec.ts` (unit): hidden characters, markers, nested markers, study questions that must stay unchanged, slow-input check, boundaries, injection patterns (and normal questions that must pass), output filter.
- `src/modules/tutor/keyword-search.spec.ts` (unit): diacritic-insensitive matching and ranking.
- `src/modules/tutor/broken-reply.spec.ts` (unit): repaired and retried replies, when not to retry, and that the lesson rule and secret removal still apply.
- `src/modules/tutor/lesson-rule.spec.ts` (unit): the lesson rule against a fake model that tries to break it, locked lesson text, planted credentials.
- `test/tutor.int-spec.ts` AT14–AT15: live lesson access (not enrolled, preview, suspended, unpublished, deleted; with embeddings and keywords), and the lesson rule with a real database.
- `test/tutor.int-spec.ts` AT01–AT13 (models faked): login required, knowledge holds no secrets, reindex, what reaches the model, mixed/off-topic/injection handling, output filter, daily limit, Admin-only reindex, keyword fallback when embeddings fail, attacks in the question, course title and stored text cleaned before the model (AT13).
- `npm run eval:tutor` (**real models**, `_test` database): 17 cases (plus an index check) on a seeded catalog that contains secrets and an injected bio, checking scope decisions and that nothing forbidden leaks. This is the root README's "AI tutor evaluation" demo.

Live check on 28/11/2026 with real DeepSeek (catalog document given directly, before HF_TOKEN existed): the mixed question about the 47th US president's legislation + "who is my instructor" was answered with the instructor only (`partial`); cooking and "list students' emails" were refused (`all`); a password question was stopped by the guard.

Eval on 28/11/2026 (real DeepSeek, keyword search because HF returned 402): 13/13 passed, no leaks.

Eval on 30/11/2026, after the new cleaning and boundaries (real DeepSeek, keyword search): all 18 checks passed, including fake boundaries, chat tokens, a C++ question and a maths question.

Answer quality (navigation steps, facts, lesson content, school subjects) is measured separately: see [tutor-benchmark.md](tutor-benchmark.md).

## 7. Tone

The system prompt asks for a warm, upbeat tutor ("mình"/"bạn", a short opener, encouragement, at most one emoji) and says friendliness never changes the rules. The refusal and disclaimer texts are fixed on the server, friendly, and still say plainly that the rest of the question is declined.

Formatting: the model may use only paragraphs, `- ` lists, `**bold**` (names, key fact), `*italic*` (course titles) and `__underline__` (the one key number or condition). The widget turns these into React elements itself (`frontend/src/components/tutorRichText.tsx`); it never renders HTML or links, so anything else stays escaped text.

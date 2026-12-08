// Runs the real tutor code (TutorService, TutorIndexService, buildCorpus, keyword
// search, prompt, output filter) on the fixed catalog, with a small in-memory
// stand-in for Prisma. No database, so nothing can be wiped.
//
// Search is keyword-only, as in production while Hugging Face has no credits.
import type { ConfigService } from '@nestjs/config';
import type { PrismaClient } from '@prisma/client';
import type { AuthUser } from '../../../src/common/auth/auth-user';
import { EnvironmentVariables } from '../../../src/common/config/env.validation';
import { AccessPolicyService } from '../../../src/modules/access/access-policy.service';
import type { PrismaService } from '../../../src/common/database/prisma.service';
import {
  ChatModel,
  DeepSeekChatModel,
  EmbeddingClient,
  type ChatMessage,
} from '../../../src/modules/tutor/ai-clients';
import { buildCorpus, type CorpusDoc } from '../../../src/modules/tutor/tutor-corpus';
import { TutorIndexService } from '../../../src/modules/tutor/tutor-index.service';
import { TOP_K, TutorService, type TutorAnswer } from '../../../src/modules/tutor/tutor.service';
import { buildCatalog, COMPLETION_DAYS, ENROLLED, type CatalogCourse } from './catalog';

class NoEmbeddings extends EmbeddingClient {
  readonly configured = false;
  embed(): Promise<number[][]> {
    return Promise.reject(new Error('Embeddings are off in the benchmark'));
  }
}

// Counts problems that the tutor fixes itself, so that good scores do not hide them.
class CountingChat extends ChatModel {
  readonly counts = { calls: 0, broken: 0, retried: 0 };
  private readonly asked = new WeakSet<ChatMessage[]>();
  constructor(private readonly chat: ChatModel) {
    super();
  }
  get configured(): boolean {
    return this.chat.configured;
  }
  async completeJson(messages: ChatMessage[], maxTokens: number): Promise<string> {
    this.counts.calls++;
    // The tutor sends the same array again only when it retries.
    if (this.asked.has(messages)) this.counts.retried++;
    this.asked.add(messages);
    const raw = await this.chat.completeJson(messages, maxTokens);
    try {
      JSON.parse(raw);
    } catch {
      this.counts.broken++;
    }
    return raw;
  }
}

interface CourseWhere {
  id?: number | { in: number[] };
  slug?: string;
  visibility?: { in: string[] };
}
const matches = (c: CatalogCourse, where: CourseWhere): boolean =>
  (where.id === undefined || (typeof where.id === 'number' ? c.id === where.id : where.id.in.includes(c.id))) &&
  (where.slug === undefined || c.slug === where.slug) &&
  (!where.visibility || where.visibility.in.includes(c.visibility));

// Answers only the queries the tutor makes today. Anything else throws, so a
// change in the tutor stops the benchmark instead of giving wrong scores.
function fakePrisma(catalog: CatalogCourse[], chunks: () => CorpusDoc[]) {
  const finished = catalog.find((c) => c.slug === COMPLETION_DAYS.slug)!;
  const start = Date.UTC(2026, 0, 1);
  return {
    course: {
      findMany: async ({ where }: { where: CourseWhere }) => catalog.filter((c) => matches(c, where)),
      findFirst: async ({ where }: { where: CourseWhere }) => catalog.find((c) => matches(c, where)) ?? null,
    },
    enrollment: {
      findMany: async () =>
        COMPLETION_DAYS.days.map((days) => ({
          courseId: finished.id,
          enrolledAt: new Date(start),
          completedAt: new Date(start + days * 86_400_000),
        })),
      groupBy: async () => [{ courseId: finished.id, _count: { _all: COMPLETION_DAYS.days.length } }],
      // The real AccessPolicyService asks this about the benchmark's student.
      findUnique: async ({ where }: { where: { userId_courseId: { courseId: number } } }) => {
        const course = catalog.find((c) => c.id === where.userId_courseId.courseId);
        return course && ENROLLED.includes(course.slug) ? { status: 'Active' } : null;
      },
    },
    lesson: {
      findMany: async ({ where }: { where: { id: { in: number[] } } }) =>
        catalog.flatMap((course) =>
          course.modules
            .flatMap((m) => m.lessons)
            .filter((l) => where.id.in.includes(l.id))
            .map((l) => ({ id: l.id, isPreview: l.isPreview, course })),
        ),
    },
    // The benchmark user never has a quiz open (the tutor is off during quizzes)
    quizAttempt: {
      findMany: async () => [],
    },
    // ... and no assignment to copy.
    assignment: {
      findMany: async () => [],
    },
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
      const text = sql.join('?');
      if (text.includes('INSERT INTO tutor_usage')) return [{ count: 1 }]; // no daily limit here
      if (/FROM tutor_chunks WHERE source_key = \?/.test(text)) {
        return chunks().filter((c) => c.sourceKey === values[0]).map((c) => ({ ...c, score: 1 }));
      }
      if (/FROM tutor_chunks\s*$/.test(text)) return chunks();
      throw new Error(`The benchmark does not know this query, update harness.ts: ${text}`);
    },
  };
}

export interface Bench {
  catalog: CatalogCourse[];
  docs: CorpusDoc[];
  // The keys of the courses and instructors the tutor would give the model, best
  // first (help topics are always given). Courses are named by slug
  // ("course:mang-may-tinh-can-ban").
  retrieve(question: string, course?: string): Promise<string[]>;
  ask(question: string, course?: string): Promise<TutorAnswer>;
  // Model calls, replies that were not valid JSON, and calls that were retries.
  modelCounts: { calls: number; broken: number; retried: number };
}

export function benchConfig(): ConfigService<EnvironmentVariables, true> {
  const values = new EnvironmentVariables() as unknown as Record<string, unknown>;
  for (const key of ['DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL']) {
    if (process.env[key]) values[key] = process.env[key];
  }
  return { get: (key: string) => values[key] } as unknown as ConfigService<EnvironmentVariables, true>;
}

// `chat` replaces DeepSeek in tests.
export async function createBench(chat?: ChatModel): Promise<Bench> {
  const catalog = buildCatalog();
  let docs: CorpusDoc[] = [];
  const prisma = fakePrisma(catalog, () => docs) as unknown as PrismaService;
  docs = await buildCorpus(prisma as unknown as PrismaClient);

  const config = benchConfig();
  const index = new TutorIndexService(prisma, new NoEmbeddings(), config);
  const model = new CountingChat(chat ?? new DeepSeekChatModel(config));
  const tutor = new TutorService(prisma, index, model, config, new AccessPolicyService(prisma));
  const student = { id: 'bench-student', accountType: 'Student' } as unknown as AuthUser;

  const keyOf = (d: { sourceKey: string; courseId: number | null }) =>
    d.courseId === null ? d.sourceKey : `course:${catalog.find((c) => c.id === d.courseId)!.slug}`;

  return {
    catalog,
    docs,
    // Same steps as TutorService.ask: the current page's course comes first.
    async retrieve(question, courseSlug) {
      const found = (await index.retrieve(question, TOP_K, 0)).catalog.map(keyOf);
      const pinned = courseSlug ? [`course:${courseSlug}`] : [];
      return [...pinned, ...found.filter((k) => !pinned.includes(k))].slice(0, TOP_K);
    },
    ask: (question, course) => tutor.ask(student, question, course),
    modelCounts: model.counts,
  };
}

export type { ChatMessage };

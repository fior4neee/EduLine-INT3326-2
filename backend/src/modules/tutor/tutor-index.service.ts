import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type { EnvironmentVariables } from '../../common/config/env.validation';
import { PrismaService } from '../../common/database/prisma.service';
import { EMBEDDING_DIMENSIONS, EmbeddingClient } from './ai-clients';
import { rankByKeywords } from './keyword-search';
import { buildCorpus, type CorpusDoc } from './tutor-corpus';

export interface RetrievedChunk {
  sourceKey: string;
  kind: CorpusDoc['kind'];
  courseId: number | null;
  title: string;
  content: string;
  score: number;
}

export type StoredChunk = Omit<RetrievedChunk, 'score'>;

const BATCH = 16;
// Chunks less similar than this are left out (they only add noise and tokens).
const MIN_SIMILARITY = 0.3;
const EMBEDDING_RETRY_MS = 10 * 60_000;
const toVector = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(',')}]`;
const hashOf = (d: Pick<CorpusDoc, 'title' | 'content'>) =>
  createHash('sha256').update(`${d.title}\n${d.content}`).digest('hex');

// Keeps tutor_chunks in step with the public catalog. Only changed text is
// embedded again; chunks of courses that are no longer public are deleted.
// Embeddings are optional: without them chunks are stored as text only.
@Injectable()
export class TutorIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('TutorIndex');
  private timer?: NodeJS.Timeout;
  private running?: Promise<{ total: number; embedded: number; removed: number }>;
  private embeddingsDownUntil = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingClient,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  onApplicationBootstrap(): void {
    const interval = this.config.get('TUTOR_REINDEX_INTERVAL_MS', { infer: true });
    if (interval <= 0) return;
    const tick = () => void this.reindex().catch((err) => this.logger.warn(`Reindex failed: ${String(err)}`));
    setTimeout(tick, 5_000).unref(); // once shortly after start
    this.timer = setInterval(tick, interval);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // Concurrent calls share one run.
  reindex() {
    this.running ??= this.doReindex().finally(() => (this.running = undefined));
    return this.running;
  }

  // The chunks most relevant to a question: by meaning when the embedding service
  // works, otherwise by keywords. The tutor keeps working without embeddings.
  //   catalog    courses and instructors: public, safe to give to the model
  //   lessons    may be locked: check access before using the text
  //   allLessons every lesson chunk, to see which topics the lessons cover
  async retrieve(
    question: string,
    limit: number,
    lessonLimit: number,
  ): Promise<{ catalog: RetrievedChunk[]; lessons: RetrievedChunk[]; allLessons: StoredChunk[] }> {
    const [vector] = (await this.tryEmbed([question])) ?? [];
    const all = await this.prisma.$queryRaw<StoredChunk[]>`
      SELECT source_key AS "sourceKey", kind, course_id AS "courseId", title, content FROM tutor_chunks`;
    const rank = async (kinds: CorpusDoc['kind'][], max: number): Promise<RetrievedChunk[]> => {
      if (vector) {
        const found = (await this.search(vector, kinds, max)).filter((c) => c.score >= MIN_SIMILARITY);
        if (found.length) return found;
      }
      return rankByKeywords(question, all.filter((c) => kinds.includes(c.kind)), max);
    };
    return {
      catalog: await rank(['course', 'instructor'], limit),
      lessons: await rank(['lesson'], lessonLimit),
      allLessons: all.filter((c) => c.kind === 'lesson'),
    };
  }

  // Vectors, or null when embeddings are off or failing. After a failure (outage,
  // no credits) the service is not asked again for a while.
  private async tryEmbed(texts: string[]): Promise<number[][] | null> {
    if (!this.embeddings.configured || Date.now() < this.embeddingsDownUntil) return null;
    try {
      const vectors = await this.embeddings.embed(texts);
      if (vectors.length !== texts.length || vectors.some((v) => v?.length !== EMBEDDING_DIMENSIONS)) {
        throw new Error('Embedding has the wrong size');
      }
      return vectors;
    } catch (err) {
      this.embeddingsDownUntil = Date.now() + EMBEDDING_RETRY_MS;
      this.logger.warn(`Embeddings unavailable, using keyword search for ${EMBEDDING_RETRY_MS / 60_000} min: ${String(err)}`);
      return null;
    }
  }

  private async doReindex() {
    const docs = await buildCorpus(this.prisma);
    const existing = await this.prisma.$queryRaw<{ source_key: string; content_hash: string; has_embedding: boolean }[]>`
      SELECT source_key, content_hash, embedding IS NOT NULL AS has_embedding FROM tutor_chunks`;
    const known = new Map(existing.map((r) => [r.source_key, r]));
    const changed = docs.filter((d) => {
      const row = known.get(d.sourceKey);
      return !row || row.content_hash !== hashOf(d) || (!row.has_embedding && this.embeddings.configured);
    });

    let embedded = 0;
    for (let i = 0; i < changed.length; i += BATCH) {
      const batch = changed.slice(i, i + BATCH);
      // Without vectors the text is still stored, for keyword search.
      const vectors = await this.tryEmbed(batch.map((d) => `${d.title}\n${d.content}`));
      if (vectors) embedded += batch.length;
      for (const [j, d] of batch.entries()) {
        const v = vectors?.[j];
        // An unchanged chunk keeps its old vector when no new one was made.
        await this.prisma.$executeRaw`
          INSERT INTO tutor_chunks (source_key, kind, course_id, title, content, content_hash, embedding, updated_at)
          VALUES (${d.sourceKey}, ${d.kind}, ${d.courseId}, ${d.title}, ${d.content}, ${hashOf(d)}, ${v ? toVector(v) : null}::vector, now())
          ON CONFLICT (source_key) DO UPDATE SET
            kind = EXCLUDED.kind, course_id = EXCLUDED.course_id, title = EXCLUDED.title,
            content = EXCLUDED.content, content_hash = EXCLUDED.content_hash,
            embedding = CASE
              WHEN EXCLUDED.embedding IS NOT NULL THEN EXCLUDED.embedding
              WHEN tutor_chunks.content_hash = EXCLUDED.content_hash THEN tutor_chunks.embedding
            END,
            updated_at = now()`;
      }
    }

    const keep = docs.map((d) => d.sourceKey);
    const removed = await this.prisma.$executeRaw`
      DELETE FROM tutor_chunks WHERE NOT (source_key = ANY(${keep}::text[]))`;
    if (changed.length || removed) {
      this.logger.log(`Indexed ${docs.length} chunks (${changed.length} updated, ${embedded} embedded, ${removed} removed)`);
    }
    return { total: docs.length, embedded, removed };
  }

  // Nearest chunks of the given kinds by cosine similarity.
  private search(vector: number[], kinds: CorpusDoc['kind'][], limit: number): Promise<RetrievedChunk[]> {
    return this.prisma.$queryRaw<RetrievedChunk[]>`
      SELECT source_key AS "sourceKey", kind, course_id AS "courseId", title, content,
             1 - (embedding <=> ${toVector(vector)}::vector) AS score
      FROM tutor_chunks
      WHERE embedding IS NOT NULL AND kind = ANY(${kinds}::text[])
      ORDER BY embedding <=> ${toVector(vector)}::vector
      LIMIT ${limit}`;
  }

  // The chunk of one course, whatever the question's similarity (used when the
  // student asks from a course or lesson page: "this course").
  async courseChunk(courseId: number): Promise<RetrievedChunk | null> {
    const rows = await this.prisma.$queryRaw<RetrievedChunk[]>`
      SELECT source_key AS "sourceKey", kind, course_id AS "courseId", title, content, 1 AS score
      FROM tutor_chunks WHERE source_key = ${`course:${courseId}`}`;
    return rows[0] ?? null;
  }
}

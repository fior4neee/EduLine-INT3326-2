import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../common/config/env.validation';
import { AppException } from '../../common/errors/app.exception';

export const EMBEDDING_DIMENSIONS = 1024;

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

// Abstract classes double as DI tokens, so tests can swap in fakes.
export abstract class EmbeddingClient {
  abstract readonly configured: boolean;
  // One L2-normalized vector of EMBEDDING_DIMENSIONS per text.
  abstract embed(texts: string[]): Promise<number[][]>;
}

export abstract class ChatModel {
  abstract readonly configured: boolean;
  // The model's reply, which the caller expects to be a JSON object.
  // Throws if the service cannot be reached or refuses the request. A reply that
  // arrives empty or cut off is returned as '', so the caller can ask again.
  abstract completeJson(messages: ChatMessage[], maxTokens: number): Promise<string>;
}

const unavailable = () =>
  new AppException(HttpStatus.SERVICE_UNAVAILABLE, 'TUTOR_UNAVAILABLE', 'The AI tutor is temporarily unavailable.');

function normalize(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

// AITeamVN/Vietnamese_Embedding (bge-m3 fine-tuned for Vietnamese) through
// Hugging Face's hosted inference. Only public catalog text and the student's
// question are sent.
@Injectable()
export class HfEmbeddingClient extends EmbeddingClient {
  private readonly logger = new Logger('Embeddings');
  private readonly url: string;
  private readonly token: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super();
    this.token = config.get('HF_TOKEN', { infer: true });
    const base = config.get('EMBEDDING_BASE_URL', { infer: true }).replace(/\/+$/, '');
    this.url = `${base}/${config.get('EMBEDDING_MODEL', { infer: true })}/pipeline/feature-extraction`;
  }

  get configured(): boolean {
    return this.token !== '';
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: texts, options: { wait_for_model: true } }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      this.logger.warn('Embedding request failed (network or timeout)');
      throw unavailable();
    }
    if (!res.ok) {
      // Status only: the body may echo the request.
      this.logger.warn(`Embedding request failed: HTTP ${res.status}`);
      throw unavailable();
    }
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body) || body.length !== texts.length) throw unavailable();
    return body.map((row: unknown) => {
      // Sentence embedding [dim], or token embeddings [tokens][dim] to mean-pool.
      let v: number[];
      if (Array.isArray(row) && typeof row[0] === 'number') v = row as number[];
      else if (Array.isArray(row) && Array.isArray(row[0])) {
        const tokens = row as number[][];
        v = tokens[0].map((_, i) => tokens.reduce((s, t) => s + t[i], 0) / tokens.length);
      } else throw unavailable();
      if (v.length !== EMBEDDING_DIMENSIONS) throw unavailable();
      return normalize(v);
    });
  }
}

// DeepSeek chat (OpenAI-compatible), JSON output, reasoning off (faster, no
// hidden reasoning tokens). No tools and no function calling: the model can
// only return text.
@Injectable()
export class DeepSeekChatModel extends ChatModel {
  private readonly logger = new Logger('DeepSeek');
  private readonly key: string;
  private readonly url: string;
  private readonly model: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super();
    this.key = config.get('DEEPSEEK_API_KEY', { infer: true });
    this.url = `${config.get('DEEPSEEK_BASE_URL', { infer: true }).replace(/\/+$/, '')}/chat/completions`;
    this.model = config.get('DEEPSEEK_MODEL', { infer: true });
  }

  get configured(): boolean {
    return this.key !== '';
  }

  async completeJson(messages: ChatMessage[], maxTokens: number): Promise<string> {
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: maxTokens,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          thinking: { type: 'disabled' },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      this.logger.warn('Chat request failed (network or timeout)');
      throw unavailable();
    }
    if (!res.ok) {
      this.logger.warn(`Chat request failed: HTTP ${res.status}`);
      throw unavailable();
    }
    try {
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return body.choices?.[0]?.message?.content ?? '';
    } catch {
      this.logger.warn('Chat reply was cut off or not JSON');
      return '';
    }
  }
}

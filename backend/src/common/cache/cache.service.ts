import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvironmentVariables } from '../config/env.validation';

// Cache-aside for public, read-heavy data (root README §12, ADR-006):
//   off    = every read goes to the database (the "before" in the load test)
//   memory = one process only. Invalidation reaches this instance only, so other
//            Cloud Run instances can serve old data until the TTL ends.
//   redis  = shared by every instance (Memorystore). The default when REDIS_URL is set.
//
// The cache is never required: if Redis fails, reads fall back to the database
// and writes still invalidate what they can. Personal data (progress, attempts,
// submissions, enrollments) is never cached.
//
// Invalidation uses a version number in every key. Any change to a course or
// its outline bumps the version, so all catalog pages and course pages are
// refreshed at once without listing their keys.
export type CacheDriver = 'off' | 'memory' | 'redis';

const VERSION_KEY = 'cache:catalog-version';
// Bound the in-memory driver.
const MEMORY_MAX_ENTRIES = 5_000;

@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger('Cache');
  readonly driver: CacheDriver;
  private readonly redis: Redis | null = null;
  private readonly memory = new Map<string, { value: string; expiresAt: number }>();
  private memoryVersion = 0;
  // Last moment Redis failed: errors are logged once a minute, not per request.
  private lastErrorLog = 0;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.driver = config.get('CACHE_DRIVER', { infer: true }) as CacheDriver;
    if (this.driver === 'redis') {
      this.redis = new Redis(config.get('REDIS_URL', { infer: true }), {
        // Fail fast instead of queueing requests while Redis is down.
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        connectTimeout: 2_000,
        commandTimeout: 500,
        lazyConnect: false,
      });
      this.redis.on('error', (err: Error) => this.warn(err));
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis) await this.redis.quit().catch(() => this.redis?.disconnect());
  }

  // The cached value of `key`, or `load()` stored for `ttlSeconds`. `key` must not
  // include anything personal: it is shared by every caller.
  async wrap<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    if (this.driver === 'off') return load();
    const fullKey = `${key}:v${await this.version()}`;
    const hit = await this.get(fullKey);
    if (hit !== null) return JSON.parse(hit) as T;
    const value = await load();
    // undefined cannot be stored as JSON; such reads are simply not cached.
    if (value !== undefined) await this.set(fullKey, JSON.stringify(value), ttlSeconds);
    return value;
  }

  // Call after any change to a course, its instructors, prerequisites, modules,
  // lessons, quizzes or assignments. Old entries expire by their TTL.
  async invalidateCatalog(): Promise<void> {
    if (this.driver === 'memory') {
      this.memoryVersion += 1;
      this.memory.clear();
    } else if (this.redis) {
      await this.redis.incr(VERSION_KEY).catch((err: Error) => this.warn(err));
    }
  }

  private async version(): Promise<string> {
    if (this.driver === 'memory') return String(this.memoryVersion);
    // On an error the key gets an unused version, so nothing stale is served.
    return (await this.redis!.get(VERSION_KEY).catch((err: Error) => (this.warn(err), 'unavailable'))) ?? '0';
  }

  private async get(key: string): Promise<string | null> {
    if (this.driver === 'memory') {
      const entry = this.memory.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        this.memory.delete(key);
        return null;
      }
      return entry.value;
    }
    return this.redis!.get(key).catch((err: Error) => (this.warn(err), null));
  }

  private async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.driver === 'memory') {
      if (this.memory.size >= MEMORY_MAX_ENTRIES) {
        // Drop the oldest entry (Maps keep insertion order).
        this.memory.delete(this.memory.keys().next().value!);
      }
      this.memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
      return;
    }
    await this.redis!.set(key, value, 'EX', ttlSeconds).catch((err: Error) => this.warn(err));
  }

  private warn(err: Error): void {
    if (Date.now() - this.lastErrorLog < 60_000) return;
    this.lastErrorLog = Date.now();
    this.logger.warn(`Redis unavailable, reading from the database: ${err.message}`);
  }
}

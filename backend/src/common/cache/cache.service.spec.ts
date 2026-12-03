import { ConfigService } from '@nestjs/config';
import { CacheService } from './cache.service';

const make = (settings: Record<string, unknown>) =>
  new CacheService({ get: (key: string) => settings[key] } as unknown as ConfigService as never);

describe('CacheService', () => {
  it('off: always loads', async () => {
    const cache = make({ CACHE_DRIVER: 'off' });
    let calls = 0;
    const load = async () => ++calls;
    await cache.wrap('k', 60, load);
    await cache.wrap('k', 60, load);
    expect(calls).toBe(2);
  });

  it('memory: caches per key until invalidated or expired', async () => {
    const cache = make({ CACHE_DRIVER: 'memory' });
    let calls = 0;
    const load = async () => ({ n: ++calls, at: new Date(0) });
    expect(await cache.wrap('a', 60, load)).toEqual({ n: 1, at: new Date(0) });
    // Served as JSON, like Redis would: dates come back as strings.
    expect(await cache.wrap('a', 60, load)).toEqual({ n: 1, at: '1970-01-01T00:00:00.000Z' });
    expect((await cache.wrap('b', 60, load)).n).toBe(2);

    await cache.invalidateCatalog();
    expect((await cache.wrap('a', 60, load)).n).toBe(3);

    jest.useFakeTimers({ now: Date.now() + 61_000 });
    try {
      expect((await cache.wrap('a', 60, load)).n).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });

  it('memory: null is cached, undefined is not', async () => {
    const cache = make({ CACHE_DRIVER: 'memory' });
    let calls = 0;
    await cache.wrap('n', 60, async () => (calls++, null));
    await cache.wrap('n', 60, async () => (calls++, null));
    await cache.wrap('u', 60, async () => (calls++, undefined));
    await cache.wrap('u', 60, async () => (calls++, undefined));
    expect(calls).toBe(3);
  });

  it('redis down: requests still work, from the database', async () => {
    const cache = make({ CACHE_DRIVER: 'redis', REDIS_URL: 'redis://127.0.0.1:1' });
    try {
      const started = Date.now();
      expect(await cache.wrap('k', 60, async () => 'from db')).toBe('from db');
      await expect(cache.invalidateCatalog()).resolves.toBeUndefined();
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      await cache.onModuleDestroy();
    }
  });
});

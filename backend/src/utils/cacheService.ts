/**
 * Application cache store.
 * Supports synchronous in-memory access for fast lookups with zero external dependency.
 */

interface CacheItem<T = unknown> {
  value: T;
  expiresAt: number;
}

class MemoryCacheStore {
  private readonly store = new Map<string, CacheItem>();
  private readonly defaultTtlMs: number;

  constructor(defaultTtlSeconds = 300) {
    this.defaultTtlMs = defaultTtlSeconds * 1000;
  }

  get<T = unknown>(key: string): T | undefined {
    const item = this.store.get(key);
    if (!item) return undefined;
    if (Date.now() > item.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return item.value as T;
  }

  set<T = unknown>(key: string, value: T, ttlSeconds?: number): void {
    const ttlMs = ttlSeconds !== undefined ? ttlSeconds * 1000 : this.defaultTtlMs;
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  del(keys: string | string[]): void {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.store.delete(key);
    }
  }
}

export const appCache = new MemoryCacheStore(300);

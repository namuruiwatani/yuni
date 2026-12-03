import { Redis } from "@upstash/redis";
import { ApiError } from "@/lib/api/http";

export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
export type CacheStatus = "HIT" | "MISS" | "STALE";
export type CacheBackgroundScheduler = (task: () => Promise<void>) => void;

interface StaleCacheEntry<T> {
  __yuniSWR: true;
  freshUntil: number;
  value: T;
}

let client: Redis | undefined;
const inFlight = new Map<string, Promise<unknown>>();
const staleRefreshes = new Map<string, Promise<unknown>>();
const queuedStaleRefreshes = new Set<string>();

function getRedis(): Redis {
  if (client) return client;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new ApiError(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are not configured",
      "provider",
    );
  }

  client = new Redis({ url, token });
  return client;
}

function cacheError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError("Upstash Redis cache request failed", "provider");
}

export async function getCache<T>(key: string): Promise<T | null> {
  try {
    return await getRedis().get<T>(key);
  } catch (error) {
    throw cacheError(error);
  }
}

export async function setCache<T>(
  key: string,
  value: T,
  ttlMs = DEFAULT_CACHE_TTL_MS,
): Promise<void> {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new RangeError("ttlMs must be a positive number");
  }

  try {
    await getRedis().set(key, value, {
      ex: Math.max(1, Math.ceil(ttlMs / 1000)),
    });
  } catch (error) {
    throw cacheError(error);
  }
}

function isStaleCacheEntry<T>(value: unknown): value is StaleCacheEntry<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "__yuniSWR" in value &&
    value.__yuniSWR === true &&
    "freshUntil" in value &&
    typeof value.freshUntil === "number" &&
    "value" in value
  );
}

function refreshStaleEntry<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  ttlMs: number,
  staleGraceMs: number,
): Promise<T> {
  const pending = loader()
    .then(async (value) => {
      const entry: StaleCacheEntry<T> = {
        __yuniSWR: true,
        freshUntil: Date.now() + ttlMs,
        value,
      };
      await setCache(cacheKey, entry, ttlMs + staleGraceMs);
      return value;
    })
    .finally(() => staleRefreshes.delete(cacheKey));
  staleRefreshes.set(cacheKey, pending);
  return pending;
}

export async function withStaleCache<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs = DEFAULT_CACHE_TTL_MS,
  staleGraceMs = ttlMs,
  scheduleBackground: CacheBackgroundScheduler = (task) => {
    void task().catch(() => undefined);
  },
): Promise<{ value: T; status: CacheStatus }> {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new RangeError("ttlMs must be a positive number");
  }
  if (!Number.isFinite(staleGraceMs) || staleGraceMs < 0) {
    throw new RangeError("staleGraceMs must be a non-negative number");
  }

  const cacheKey = `swr:${key}`;
  const cached = await getCache<unknown>(cacheKey);
  if (isStaleCacheEntry<T>(cached)) {
    if (cached.freshUntil > Date.now()) {
      return { value: cached.value, status: "HIT" };
    }

    if (!staleRefreshes.has(cacheKey) && !queuedStaleRefreshes.has(cacheKey)) {
      queuedStaleRefreshes.add(cacheKey);
      try {
        scheduleBackground(async () => {
          queuedStaleRefreshes.delete(cacheKey);
          if (staleRefreshes.has(cacheKey)) return;
          await refreshStaleEntry(cacheKey, loader, ttlMs, staleGraceMs);
        });
      } catch (error) {
        queuedStaleRefreshes.delete(cacheKey);
        throw error;
      }
    }
    return { value: cached.value, status: "STALE" };
  }

  const pending = staleRefreshes.get(cacheKey);
  if (pending) {
    return { value: (await pending) as T, status: "MISS" };
  }

  const request = refreshStaleEntry(cacheKey, loader, ttlMs, staleGraceMs);
  return { value: await request, status: "MISS" };
}

export async function withCache<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs = DEFAULT_CACHE_TTL_MS,
): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;

  const request = (async () => {
    const cached = await getCache<T>(key);
    if (cached !== null) return cached;

    const value = await loader();
    await setCache(key, value, ttlMs);
    return value;
  })().finally(() => inFlight.delete(key));

  inFlight.set(key, request);
  return request;
}

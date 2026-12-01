import { Redis } from "@upstash/redis";
import { ApiError } from "@/lib/api/http";

export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

let client: Redis | undefined;
const inFlight = new Map<string, Promise<unknown>>();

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

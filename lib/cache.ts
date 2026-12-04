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
const staleRefreshes = new Map<string, Promise<unknown>>();
const queuedStaleRefreshes = new Set<string>();
const PROVIDER_COVERAGE_KEY = "yuni:metrics:provider-coverage:v1";

export type CacheInvalidationScope = "analysis" | "providers" | "all";
export type CoverageOutcome = "success" | "empty" | "error";

export interface ProviderCoverageMetric {
  provider: "bitquery" | "etherscan";
  operation: string;
  chain: string;
  outcome: CoverageOutcome;
  requests: number;
  rows: number;
}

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
  const result = await withCacheResult(key, loader, ttlMs);
  return result.value;
}

export type CacheLookupStatus = "HIT" | "MISS" | "COALESCED";
export type CacheOperationStatus = CacheLookupStatus | "ERROR";

export interface CacheLookup<T> {
  value: T;
  status: CacheLookupStatus;
}

const observedInFlight = new Map<string, Promise<CacheLookup<unknown>>>();

export async function withCacheResult<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs = DEFAULT_CACHE_TTL_MS,
  onStatus?: (status: CacheOperationStatus) => void,
): Promise<CacheLookup<T>> {
  const pending = observedInFlight.get(key);
  if (pending) {
    onStatus?.("COALESCED");
    const result = await pending;
    return { value: result.value as T, status: "COALESCED" };
  }

  const request = (async (): Promise<CacheLookup<T>> => {
    let cached: T | null;
    try {
      cached = await getCache<T>(key);
    } catch (error) {
      onStatus?.("ERROR");
      throw error;
    }
    if (cached !== null) {
      onStatus?.("HIT");
      return { value: cached, status: "HIT" };
    }

    onStatus?.("MISS");
    const value = await loader();
    await setCache(key, value, ttlMs);
    return { value, status: "MISS" };
  })().finally(() => observedInFlight.delete(key));

  observedInFlight.set(key, request as Promise<CacheLookup<unknown>>);
  return request;
}

export async function recordProviderCoverage(
  metric: Omit<ProviderCoverageMetric, "outcome" | "requests" | "rows">,
  outcome: CoverageOutcome,
  rows: number,
): Promise<void> {
  const keyBase = `${metric.provider}|${metric.operation}|${metric.chain}|${outcome}`;
  try {
    const pipeline = getRedis().pipeline();
    pipeline.hincrby(PROVIDER_COVERAGE_KEY, `${keyBase}|requests`, 1);
    pipeline.hincrby(
      PROVIDER_COVERAGE_KEY,
      `${keyBase}|rows`,
      Math.max(0, Math.floor(rows)),
    );
    await pipeline.exec();
  } catch (error) {
    throw cacheError(error);
  }
}

export async function getProviderCoverage(): Promise<ProviderCoverageMetric[]> {
  try {
    const values =
      (await getRedis().hgetall<Record<string, string | number>>(
        PROVIDER_COVERAGE_KEY,
      )) ?? {};
    const metrics = new Map<string, ProviderCoverageMetric>();

    for (const [field, rawValue] of Object.entries(values)) {
      const [provider, operation, chain, outcome, measure] = field.split("|");
      if (
        (provider !== "bitquery" && provider !== "etherscan") ||
        !operation ||
        !chain ||
        (outcome !== "success" && outcome !== "empty" && outcome !== "error") ||
        (measure !== "requests" && measure !== "rows")
      ) {
        continue;
      }
      const id = `${provider}|${operation}|${chain}|${outcome}`;
      const item = metrics.get(id) ?? {
        provider,
        operation,
        chain,
        outcome,
        requests: 0,
        rows: 0,
      };
      const value = Number(rawValue);
      if (Number.isFinite(value) && value >= 0) item[measure] = value;
      metrics.set(id, item);
    }

    return [...metrics.values()].sort(
      (left, right) =>
        left.provider.localeCompare(right.provider) ||
        left.operation.localeCompare(right.operation) ||
        left.chain.localeCompare(right.chain) ||
        left.outcome.localeCompare(right.outcome),
    );
  } catch (error) {
    throw cacheError(error);
  }
}

const INVALIDATION_PATTERNS: Record<CacheInvalidationScope, string[]> = {
  analysis: ["swr:analyze:*"],
  providers: ["bitquery:*", "etherscan:*", PROVIDER_COVERAGE_KEY],
  all: ["swr:analyze:*", "bitquery:*", "etherscan:*", PROVIDER_COVERAGE_KEY],
};

export async function invalidateCache(
  scope: CacheInvalidationScope,
): Promise<number> {
  if (!Object.hasOwn(INVALIDATION_PATTERNS, scope)) {
    throw new RangeError("Unsupported cache invalidation scope");
  }

  try {
    const redis = getRedis();
    const deleted = new Set<string>();
    for (const pattern of INVALIDATION_PATTERNS[scope]) {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(cursor, {
          match: pattern,
          count: 100,
        });
        for (const key of keys) deleted.add(key);
        cursor = nextCursor;
      } while (cursor !== "0");
    }

    const keys = [...deleted];
    let deletedCount = 0;
    for (let index = 0; index < keys.length; index += 50) {
      deletedCount += await redis.del(...keys.slice(index, index + 50));
    }
    return deletedCount;
  } catch (error) {
    throw cacheError(error);
  }
}

export function parseCacheInvalidationScope(
  value: unknown,
): CacheInvalidationScope | null {
  return value === "analysis" || value === "providers" || value === "all"
    ? value
    : null;
}

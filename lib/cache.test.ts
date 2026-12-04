import { beforeEach, describe, expect, it, vi } from "vitest";

const redisValues = vi.hoisted(() => new Map<string, unknown>());

vi.mock("@upstash/redis", () => ({
  Redis: class {
    async get(key: string) {
      return redisValues.get(key) ?? null;
    }

    async set(key: string, value: unknown) {
      redisValues.set(key, value);
      return "OK";
    }

    async hgetall(key: string) {
      return (
        (redisValues.get(key) as Record<string, number> | undefined) ?? null
      );
    }

    async scan(_cursor: string, options: { match: string }) {
      const expression = new RegExp(
        `^${options.match.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`,
      );
      return [
        "0",
        [...redisValues.keys()].filter((key) => expression.test(key)),
      ];
    }

    async del(...keys: string[]) {
      let deleted = 0;
      for (const key of keys) deleted += Number(redisValues.delete(key));
      return deleted;
    }

    pipeline() {
      const operations: Array<[string, string, number]> = [];
      const pipeline = {
        hincrby: (key: string, field: string, amount: number) => {
          operations.push([key, field, amount]);
          return pipeline;
        },
        exec: async () => {
          for (const [key, field, amount] of operations) {
            const hash =
              (redisValues.get(key) as Record<string, number> | undefined) ??
              {};
            hash[field] = (hash[field] ?? 0) + amount;
            redisValues.set(key, hash);
          }
          return [];
        },
      };
      return pipeline;
    }
  },
}));

import {
  getProviderCoverage,
  invalidateCache,
  parseCacheInvalidationScope,
  recordProviderCoverage,
  withCacheResult,
  withStaleCache,
} from "@/lib/cache";

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

beforeEach(() => {
  redisValues.clear();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
});

describe("withStaleCache", () => {
  it("returns MISS when loading an empty cache and HIT while fresh", async () => {
    let calls = 0;
    const loader = async () => ++calls;
    const first = await withStaleCache("fresh-test", loader, 1000);
    const second = await withStaleCache("fresh-test", loader, 1000);

    expect(first).toEqual({ value: 1, status: "MISS" });
    expect(second).toEqual({ value: 1, status: "HIT" });
    expect(calls).toBe(1);
  });

  it("reports strict-cache misses, hits, and coalesced requests", async () => {
    let calls = 0;
    let finish!: (value: string) => void;
    const loader = () => {
      calls += 1;
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    };
    const firstRequest = withCacheResult("strict-cache-test", loader);
    await wait(0);
    const coalescedRequest = withCacheResult("strict-cache-test", loader);
    finish("shared");
    const [first, coalesced] = await Promise.all([
      firstRequest,
      coalescedRequest,
    ]);
    const cached = await withCacheResult("strict-cache-test", loader);

    expect(first.status).toBe("MISS");
    expect(coalesced.status).toBe("COALESCED");
    expect(cached.status).toBe("HIT");
    expect(calls).toBe(1);
  });

  it("returns stale data immediately and refreshes it in the background", async () => {
    const initial = await withStaleCache(
      "stale-test",
      async () => "old",
      100,
      500,
    );
    expect(initial.status).toBe("MISS");
    await wait(120);

    let finishRefresh!: (value: string) => void;
    const refreshed = new Promise<string>((resolve) => {
      finishRefresh = resolve;
    });
    let refreshCalls = 0;
    const stale = await withStaleCache(
      "stale-test",
      () => {
        refreshCalls += 1;
        return refreshed;
      },
      100,
      500,
    );

    expect(stale).toEqual({ value: "old", status: "STALE" });
    expect(refreshCalls).toBe(1);
    finishRefresh("new");
    await wait(0);

    const fresh = await withStaleCache(
      "stale-test",
      async () => "unexpected",
      100,
      500,
    );
    expect(fresh).toEqual({ value: "new", status: "HIT" });
  });
});

describe("provider coverage and scoped invalidation", () => {
  it("aggregates request and row counts by provider, operation, chain, and outcome", async () => {
    const metric = {
      provider: "bitquery" as const,
      operation: "buyer_discovery",
      chain: "ethereum",
    };
    await recordProviderCoverage(metric, "success", 12);
    await recordProviderCoverage(metric, "success", 8);
    await recordProviderCoverage(metric, "empty", 0);
    await recordProviderCoverage(metric, "error", 0);

    expect(await getProviderCoverage()).toEqual([
      { ...metric, outcome: "empty", requests: 1, rows: 0 },
      { ...metric, outcome: "error", requests: 1, rows: 0 },
      { ...metric, outcome: "success", requests: 2, rows: 20 },
    ]);
  });

  it("accepts only analysis, providers, and all scopes", () => {
    expect(parseCacheInvalidationScope("analysis")).toBe("analysis");
    expect(parseCacheInvalidationScope("providers")).toBe("providers");
    expect(parseCacheInvalidationScope("all")).toBe("all");
    expect(parseCacheInvalidationScope("*")).toBeNull();
    expect(parseCacheInvalidationScope({ scope: "all" })).toBeNull();
  });

  it("clears only analysis response keys for the analysis scope", async () => {
    redisValues.set("swr:analyze:wallet:ethereum:0xabc", "response");
    redisValues.set("etherscan:tokentx:ethereum:0xabc", "provider");
    redisValues.set("unrelated:application:key", "keep");

    expect(await invalidateCache("analysis")).toBe(1);
    expect(redisValues.has("swr:analyze:wallet:ethereum:0xabc")).toBe(false);
    expect(redisValues.has("etherscan:tokentx:ethereum:0xabc")).toBe(true);
    expect(redisValues.has("unrelated:application:key")).toBe(true);
  });
});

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
  },
}));

import { withStaleCache } from "@/lib/cache";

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

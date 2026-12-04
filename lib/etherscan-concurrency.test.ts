import { beforeEach, describe, expect, it, vi } from "vitest";

const requests = vi.hoisted(() => ({ calls: 0, active: 0, maximum: 0 }));

vi.mock("@/lib/cache", () => ({
  recordProviderCoverage: async () => undefined,
  withCache: (_key: string, loader: () => Promise<unknown>) => loader(),
  withCacheResult: async (_key: string, loader: () => Promise<unknown>) => ({
    value: await loader(),
    status: "MISS",
  }),
}));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...actual,
    fetchJson: async () => {
      requests.calls += 1;
      requests.active += 1;
      requests.maximum = Math.max(requests.maximum, requests.active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      requests.active -= 1;
      return { status: "1", message: "OK", result: [] };
    },
  };
});

import {
  getTokenTransfers,
  getTxList,
  MAX_CONCURRENT_ETHERSCAN_REQUESTS,
} from "@/lib/etherscan";

beforeEach(() => {
  vi.stubEnv("ETHERSCAN_API_KEY", "test-key");
  requests.calls = 0;
  requests.active = 0;
  requests.maximum = 0;
});

describe("Etherscan concurrency queue", () => {
  it("shares the five-request limit across token and normal transaction calls", async () => {
    const addresses = Array.from(
      { length: 12 },
      (_, index) => `0x${(index + 1).toString(16).padStart(40, "0")}`,
    );
    await Promise.all(
      addresses.map((address, index) =>
        index % 2 === 0 ? getTokenTransfers(address) : getTxList(address),
      ),
    );

    expect(MAX_CONCURRENT_ETHERSCAN_REQUESTS).toBe(5);
    expect(requests.calls).toBe(12);
    expect(requests.maximum).toBe(5);
    expect(requests.active).toBe(0);
  });
});

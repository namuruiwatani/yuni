import { beforeEach, describe, expect, it, vi } from "vitest";

const providers = vi.hoisted(() => ({
  getRecentBuyers: vi.fn(),
  getWalletSwaps: vi.fn(),
  getTokenTransfers: vi.fn(),
}));
const concurrency = vi.hoisted(() => ({ active: 0, maximum: 0 }));

vi.mock("@/lib/bitquery", () => ({
  getRecentBuyers: providers.getRecentBuyers,
}));
vi.mock("@/lib/bitquery-swaps", () => ({
  getWalletSwaps: providers.getWalletSwaps,
}));
vi.mock("@/lib/etherscan", () => ({
  getTokenTransfers: providers.getTokenTransfers,
}));
vi.mock("@/lib/cache", () => ({
  recordProviderCoverage: async () => undefined,
  withCache: async (_key: string, loader: () => Promise<unknown>) => loader(),
  withStaleCache: async (_key: string, loader: () => Promise<unknown>) => ({
    value: await loader(),
    status: "MISS" as const,
  }),
}));

import { POST } from "@/app/api/analyze/route";

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

beforeEach(() => {
  vi.clearAllMocks();
  concurrency.active = 0;
  concurrency.maximum = 0;
  const discoveredBuyers = Array.from(
    { length: 20 },
    (_, index) => `0x${(index + 1).toString(16).padStart(40, "0")}`,
  );
  providers.getRecentBuyers.mockResolvedValue({
    buyers: discoveredBuyers,
    scannedTradeRows: discoveredBuyers.length,
    discoveryCapped: false,
  });
  providers.getWalletSwaps.mockImplementation(async () => {
    concurrency.active += 1;
    concurrency.maximum = Math.max(concurrency.maximum, concurrency.active);
    await wait(25);
    return [];
  });
  providers.getTokenTransfers.mockImplementation(async () => {
    await wait(25);
    concurrency.active -= 1;
    return [];
  });
});

describe("/api/analyze controlled latency benchmark", () => {
  it("measures a token-analysis response for 20 wallets", async () => {
    const request = new Request("http://localhost/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: "0x1111111111111111111111111111111111111111",
        type: "token",
        chain: "ethereum",
        window: "24h",
      }),
    });
    const startedAt = performance.now();
    const response = await POST(request);
    const elapsedMs = Math.round(performance.now() - startedAt);
    const body = await response.json();

    console.info(
      `BENCHMARK /api/analyze: ${elapsedMs} ms; 20 wallets; maximum concurrent wallet analyses ${concurrency.maximum}; 25 ms mocked Bitquery + 25 ms mocked Etherscan per wallet; status ${response.status}`,
    );
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(response.headers.get("X-Cache")).toBe("MISS");
    expect(body.buyers).toHaveLength(20);
    expect(providers.getTokenTransfers).toHaveBeenCalledTimes(20);
    expect(concurrency.maximum).toBe(5);
  }, 15_000);
});

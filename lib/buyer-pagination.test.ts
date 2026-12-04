import { describe, expect, it } from "vitest";
import {
  BUYER_DISCOVERY_PAGE_SIZE,
  BUYER_PAGE_SIZE,
  collectUniqueBuyers,
  MAX_BUYER_DISCOVERY_ROWS,
  MAX_ANALYZED_BUYERS,
  paginateBuyers,
  parseBuyerCursor,
} from "@/lib/buyer-pagination";
import {
  getDiscoverySince,
  TOKEN_ANALYSIS_WINDOWS,
  type TokenAnalysisWindow,
} from "@/lib/discovery";
import type { RecentBuyer } from "@/types/api";

function buyers(count: number): RecentBuyer[] {
  return Array.from(
    { length: count },
    (_, index) => `0x${index.toString(16).padStart(40, "0")}` as RecentBuyer,
  );
}

function discovery(
  list: RecentBuyer[],
  scannedTradeRows = list.length,
  discoveryCapped = false,
) {
  return { buyers: list, scannedTradeRows, discoveryCapped };
}

describe("token discovery windows", () => {
  it.each([
    ["1h", 1],
    ["6h", 6],
    ["24h", 24],
    ["7d", 168],
  ] as const)("maps %s to %i hours", (window, hours) => {
    expect(TOKEN_ANALYSIS_WINDOWS[window].hours).toBe(hours);
  });

  it.each([
    ["1h", 3_600_000],
    ["6h", 21_600_000],
    ["24h", 86_400_000],
    ["7d", 604_800_000],
  ] as const)("calculates the %s timestamp lower bound", (window, duration) => {
    const now = Date.parse("2026-12-03T12:00:00.000Z");
    expect(getDiscoverySince(window as TokenAnalysisWindow, now)).toBe(
      new Date(now - duration).toISOString(),
    );
  });
});

describe("buyer cursor pagination", () => {
  it("returns the first 20 buyers and a cursor for page two", () => {
    const page = paginateBuyers(discovery(buyers(45)), 0);
    expect(page.buyers).toHaveLength(BUYER_PAGE_SIZE);
    expect(page.buyers[0]).toBe(buyers(1)[0]);
    expect(page.cursor).toBe("20");
    expect(page.limitReached).toBe(false);
  });

  it("returns the second page and a cursor for page three", () => {
    const page = paginateBuyers(discovery(buyers(45)), 20);
    expect(page.buyers).toHaveLength(20);
    expect(page.buyers[0]).toBe(buyers(45)[20]);
    expect(page.cursor).toBe("40");
  });

  it("returns the final page and stops at the 60-wallet safety cap", () => {
    const page = paginateBuyers(discovery(buyers(80)), 40);
    expect(page.buyers).toHaveLength(20);
    expect(page.cursor).toBeNull();
    expect(page.limitReached).toBe(true);
    expect(page.totalBuyersFound).toBe(80);
    expect(page.buyers.length * 3).toBe(MAX_ANALYZED_BUYERS);
  });

  it("does not report the cap when discovery found fewer than 60", () => {
    const page = paginateBuyers(discovery(buyers(39)), 20);
    expect(page.buyers).toHaveLength(19);
    expect(page.cursor).toBeNull();
    expect(page.limitReached).toBe(false);
  });

  it.each(["bad", "10", "60", "-20", ""])("rejects cursor %s", (cursor) => {
    expect(parseBuyerCursor(cursor)).toBeNull();
  });

  it("starts at zero when no cursor is supplied", () => {
    expect(parseBuyerCursor(undefined)).toBe(0);
  });

  it("paginates Bitquery trade rows and deduplicates wallets across pages", async () => {
    const firstBuyer = buyers(1)[0];
    const remaining = buyers(BUYER_PAGE_SIZE).slice(1);
    const offsets: number[] = [];
    const result = await collectUniqueBuyers(async (offset, limit) => {
      offsets.push(offset);
      if (offset === 0) {
        return {
          buyers: Array.from({ length: limit }, () => firstBuyer),
          tradeCount: limit,
        };
      }
      return { buyers: [firstBuyer, ...remaining], tradeCount: 20 };
    }, BUYER_PAGE_SIZE);

    expect(offsets).toEqual([0, BUYER_DISCOVERY_PAGE_SIZE]);
    expect(result.buyers).toHaveLength(BUYER_PAGE_SIZE);
    expect(result.buyers[0]).toBe(firstBuyer);
    expect(result.scannedTradeRows).toBe(BUYER_DISCOVERY_PAGE_SIZE + 20);
    expect(result.discoveryCapped).toBe(false);
  });

  it("reports when the trade-row safety cap prevents reaching the target", async () => {
    let calls = 0;
    const result = await collectUniqueBuyers(
      async (_offset, limit) => {
        calls += 1;
        return {
          buyers: Array.from({ length: limit }, () => buyers(1)[0]),
          tradeCount: limit,
        };
      },
      2,
      MAX_BUYER_DISCOVERY_ROWS,
    );

    expect(calls).toBe(MAX_BUYER_DISCOVERY_ROWS / BUYER_DISCOVERY_PAGE_SIZE);
    expect(result.scannedTradeRows).toBe(MAX_BUYER_DISCOVERY_ROWS);
    expect(result.buyers).toHaveLength(1);
    expect(result.discoveryCapped).toBe(true);
  });
});

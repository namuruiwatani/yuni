import { describe, expect, it } from "vitest";
import {
  BUYER_PAGE_SIZE,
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
    const page = paginateBuyers(buyers(45), 0);
    expect(page.buyers).toHaveLength(BUYER_PAGE_SIZE);
    expect(page.buyers[0]).toBe(buyers(1)[0]);
    expect(page.cursor).toBe("20");
    expect(page.limitReached).toBe(false);
  });

  it("returns the second page and a cursor for page three", () => {
    const page = paginateBuyers(buyers(45), 20);
    expect(page.buyers).toHaveLength(20);
    expect(page.buyers[0]).toBe(buyers(45)[20]);
    expect(page.cursor).toBe("40");
  });

  it("returns the final page and stops at the 60-wallet safety cap", () => {
    const page = paginateBuyers(buyers(80), 40);
    expect(page.buyers).toHaveLength(20);
    expect(page.cursor).toBeNull();
    expect(page.limitReached).toBe(true);
    expect(page.totalBuyersFound).toBe(80);
    expect(page.buyers.length * 3).toBe(MAX_ANALYZED_BUYERS);
  });

  it("does not report the cap when discovery found fewer than 60", () => {
    const page = paginateBuyers(buyers(39), 20);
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
});

import type { RecentBuyer } from "@/types/api";

export const BUYER_PAGE_SIZE = 20;
export const MAX_ANALYZED_BUYERS = 60;

export interface BuyerPage {
  buyers: RecentBuyer[];
  cursor: string | null;
  totalBuyersFound: number;
  limitReached: boolean;
}

export function parseBuyerCursor(value: unknown): number | null {
  if (value === undefined) return 0;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const offset = Number(value);
  return [0, BUYER_PAGE_SIZE, BUYER_PAGE_SIZE * 2].includes(offset)
    ? offset
    : null;
}

export function paginateBuyers(
  buyers: readonly RecentBuyer[],
  offset: number,
): BuyerPage {
  const end = Math.min(
    offset + BUYER_PAGE_SIZE,
    MAX_ANALYZED_BUYERS,
    buyers.length,
  );
  const pageBuyers = buyers.slice(offset, end);
  const cursor =
    end < buyers.length && end < MAX_ANALYZED_BUYERS ? String(end) : null;
  return {
    buyers: pageBuyers,
    cursor,
    totalBuyersFound: buyers.length,
    limitReached:
      end >= MAX_ANALYZED_BUYERS && buyers.length >= MAX_ANALYZED_BUYERS,
  };
}

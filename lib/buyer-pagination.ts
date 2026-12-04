import type { RecentBuyer } from "@/types/api";

export const BUYER_PAGE_SIZE = 20;
export const MAX_ANALYZED_BUYERS = 60;
export const BUYER_DISCOVERY_PAGE_SIZE = 500;
export const MAX_BUYER_DISCOVERY_ROWS = 10_000;

export interface BuyerDiscoveryBatch {
  buyers: readonly RecentBuyer[];
  tradeCount: number;
}

export interface BuyerDiscoveryResult {
  buyers: RecentBuyer[];
  scannedTradeRows: number;
  discoveryCapped: boolean;
}

export interface BuyerPage extends BuyerDiscoveryResult {
  cursor: string | null;
  totalBuyersFound: number;
  limitReached: boolean;
}

export async function collectUniqueBuyers(
  fetchPage: (offset: number, limit: number) => Promise<BuyerDiscoveryBatch>,
  targetUniqueBuyers: number,
  maxTradeRows = MAX_BUYER_DISCOVERY_ROWS,
): Promise<BuyerDiscoveryResult> {
  if (
    !Number.isInteger(targetUniqueBuyers) ||
    targetUniqueBuyers < 1 ||
    targetUniqueBuyers > MAX_ANALYZED_BUYERS
  ) {
    throw new RangeError(
      `targetUniqueBuyers must be between 1 and ${MAX_ANALYZED_BUYERS}`,
    );
  }
  if (!Number.isInteger(maxTradeRows) || maxTradeRows < 1) {
    throw new RangeError("maxTradeRows must be a positive integer");
  }

  const buyers: RecentBuyer[] = [];
  const seen = new Set<string>();
  let scannedTradeRows = 0;
  let offset = 0;
  let exhausted = false;

  while (
    buyers.length < targetUniqueBuyers &&
    scannedTradeRows < maxTradeRows
  ) {
    const limit = Math.min(
      BUYER_DISCOVERY_PAGE_SIZE,
      maxTradeRows - scannedTradeRows,
    );
    const batch = await fetchPage(offset, limit);
    if (
      !Number.isInteger(batch.tradeCount) ||
      batch.tradeCount < 0 ||
      batch.tradeCount > limit
    ) {
      throw new RangeError("Bitquery page returned an invalid trade count");
    }

    for (const buyer of batch.buyers) {
      const normalized = buyer.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      buyers.push(normalized as RecentBuyer);
      if (buyers.length >= targetUniqueBuyers) break;
    }

    scannedTradeRows += batch.tradeCount;
    if (batch.tradeCount < limit) {
      exhausted = true;
      break;
    }
    offset += limit;
  }

  return {
    buyers,
    scannedTradeRows,
    discoveryCapped:
      !exhausted &&
      buyers.length < targetUniqueBuyers &&
      scannedTradeRows >= maxTradeRows,
  };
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
  discovery: BuyerDiscoveryResult,
  offset: number,
): BuyerPage {
  const end = Math.min(
    offset + BUYER_PAGE_SIZE,
    MAX_ANALYZED_BUYERS,
    discovery.buyers.length,
  );
  const buyers = discovery.buyers.slice(offset, end);
  const cursor =
    end < discovery.buyers.length && end < MAX_ANALYZED_BUYERS
      ? String(end)
      : null;
  return {
    ...discovery,
    buyers,
    cursor,
    totalBuyersFound: discovery.buyers.length,
    limitReached:
      end >= MAX_ANALYZED_BUYERS &&
      discovery.buyers.length >= MAX_ANALYZED_BUYERS,
  };
}

import { withObservedCache } from "@/lib/observability";
import {
  collectUniqueBuyers,
  MAX_ANALYZED_BUYERS,
  type BuyerDiscoveryResult,
} from "@/lib/buyer-pagination";
import { DEFAULT_CHAIN, SUPPORTED_CHAINS, type ChainId } from "@/lib/chains";
import {
  getDiscoverySince,
  TOKEN_ANALYSIS_WINDOWS,
  type TokenAnalysisWindow,
} from "@/lib/discovery";
import { ApiError, fetchJson } from "@/lib/api/http";
import type {
  BitqueryResponse,
  BitqueryTrade,
  RecentBuyer,
  WalletTokenHistory,
} from "@/types/api";

const ENDPOINT = "https://streaming.bitquery.io/graphql";
export const BUYERS_QUERY = `query RecentTokenBuyers($token: String!, $since: DateTime!, $offset: Int!, $count: Int!) {
  EVM(network: eth) {
    DEXTrades(
      limit: { count: $count, offset: $offset }
      orderBy: [
        { descending: Block_Time }
        { descending: Transaction_Index }
        { descending: Trade_Index }
      ]
      where: {
        Block: { Time: { since: $since } }
        Trade: { Buy: { Currency: { SmartContract: { is: $token } } } }
      }
    ) {
      Block { Time Number }
      Transaction { Hash From }
      Trade {
        Buy { Amount Currency { Symbol SmartContract } }
        Sell { Amount Buyer Currency { Symbol SmartContract } }
      }
    }
  }
}`;
const HISTORY_QUERY = `query WalletTokenHistory($wallet: String!, $token: String!) { EVM(network: eth) { DEXTrades(limit: {count: 1000}, orderBy: {ascending: Block_Time}, where: {Transaction: {From: {is: $wallet}}, any: [{Trade: {Sell: {Currency: {SmartContract: {is: $token}}}}}, {Trade: {Buy: {Currency: {SmartContract: {is: $token}}}}}]}) { Block { Time Number } Transaction { Hash From } Trade { Buy { Amount Currency { Symbol SmartContract } } Sell { Amount Buyer Currency { Symbol SmartContract } } } } } }`;

function forChain(queryText: string, chain: ChainId): string {
  return queryText.replace(
    "EVM(network: eth)",
    `EVM(network: ${SUPPORTED_CHAINS[chain].bitqueryNetwork})`,
  );
}

function parseTrades(payload: BitqueryResponse): BitqueryTrade[] {
  if (payload.errors?.length)
    throw new ApiError(
      payload.errors
        .map((error) => error.message ?? "GraphQL error")
        .join("; "),
      "provider",
    );
  return payload.data?.EVM?.DEXTrades ?? [];
}

export function parseBuyerRows(payload: BitqueryResponse): RecentBuyer[] {
  return parseTrades(payload).map(
    (trade) => trade.Transaction.From.toLowerCase() as RecentBuyer,
  );
}

export function parseRecentBuyers(payload: BitqueryResponse): RecentBuyer[] {
  return [...new Set(parseBuyerRows(payload))];
}

export function parseWalletHistory(
  payload: BitqueryResponse,
  walletAddress: string,
  tokenAddress: string,
): WalletTokenHistory {
  const wallet = walletAddress.toLowerCase();
  const token = tokenAddress.toLowerCase();
  return parseTrades(payload).flatMap((trade) => {
    if (trade.Transaction.From.toLowerCase() !== wallet) return [];
    const tokenIsSold =
      trade.Trade.Sell.Currency?.SmartContract?.toLowerCase() === token;
    const tokenIsBought =
      trade.Trade.Buy.Currency?.SmartContract?.toLowerCase() === token;
    if (!tokenIsSold && !tokenIsBought) return [];
    return [
      {
        walletAddress: wallet as `0x${string}`,
        tokenAddress: token as `0x${string}`,
        timestamp: Math.floor(new Date(trade.Block.Time).getTime() / 1000),
        side: tokenIsSold ? "sell" : "buy",
        transactionHash: trade.Transaction.Hash as `0x${string}`,
      },
    ];
  });
}

async function query<T>(
  queryText: string,
  variables: Record<string, string | number>,
): Promise<T> {
  const key = process.env.BITQUERY_API_KEY;
  if (!key)
    throw new ApiError("BITQUERY_API_KEY is not configured", "provider");
  const payload = await fetchJson<BitqueryResponse>(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ query: queryText, variables }),
  });
  return payload as T;
}

export function getRecentBuyers(
  tokenAddress: string,
  timeWindow: TokenAnalysisWindow | number,
  chain: ChainId = DEFAULT_CHAIN,
  targetUniqueBuyers = MAX_ANALYZED_BUYERS,
): Promise<BuyerDiscoveryResult> {
  const hours =
    typeof timeWindow === "number"
      ? timeWindow
      : TOKEN_ANALYSIS_WINDOWS[timeWindow].hours;
  if (!Number.isFinite(hours) || hours <= 0)
    throw new RangeError("hours must be a positive number");
  const windowKey = typeof timeWindow === "number" ? `${hours}h` : timeWindow;
  const since =
    typeof timeWindow === "number"
      ? new Date(Date.now() - hours * 3_600_000).toISOString()
      : getDiscoverySince(timeWindow);
  const token = tokenAddress.toLowerCase();

  return collectUniqueBuyers(async (offset, count) => {
    const rows = await withObservedCache({
      cacheKey: `bitquery:buyers:${chain}:${token}:${windowKey}:${offset}:${count}`,
      endpoint: `${ENDPOINT}#RecentTokenBuyers`,
      address: token,
      chain,
      metric: {
        provider: "bitquery",
        operation: "buyer_discovery",
        rowCount: (value: RecentBuyer[]) => value.length,
      },
      loader: async () =>
        parseBuyerRows(
          await query<BitqueryResponse>(forChain(BUYERS_QUERY, chain), {
            token,
            since,
            offset,
            count,
          }),
        ),
    });
    return { buyers: rows, tradeCount: rows.length };
  }, targetUniqueBuyers);
}

export function getWalletTokenHistory(
  walletAddress: string,
  tokenAddress: string,
  chain: ChainId = DEFAULT_CHAIN,
): Promise<WalletTokenHistory> {
  const wallet = walletAddress.toLowerCase();
  const token = tokenAddress.toLowerCase();
  return withObservedCache({
    cacheKey: `bitquery:history:${chain}:${wallet}:${token}`,
    endpoint: `${ENDPOINT}#WalletTokenHistory`,
    address: wallet,
    chain,
    loader: async () =>
      parseWalletHistory(
        await query<BitqueryResponse>(forChain(HISTORY_QUERY, chain), {
          wallet,
          token,
        }),
        wallet,
        token,
      ),
  });
}

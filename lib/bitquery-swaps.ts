import { withCache } from "@/lib/cache";
import { ApiError, fetchJson } from "@/lib/api/http";
import type { BitqueryResponse, BitquerySwapTrade } from "@/types/api";
import type { EvmAddress, WalletSwapEvent } from "@/types";

const ENDPOINT = "https://streaming.bitquery.io/graphql";

export const WALLET_SWAPS_QUERY = `query WalletDexSwaps($wallet: String!, $since: DateTime!) {
  EVM(network: eth) {
    DEXTrades(
      limit: { count: 1000 }
      orderBy: { descending: Block_Time }
      where: {
        Block: { Time: { since: $since } }
        Transaction: { From: { is: $wallet } }
      }
    ) {
      Block { Time Number }
      Transaction { Hash From }
      Trade {
        Buy { Amount Currency { Symbol SmartContract } }
        Sell { Amount Currency { Symbol SmartContract } }
        Dex { ProtocolName ProtocolFamily }
      }
    }
  }
}`;

function parseTrades(payload: BitqueryResponse): BitquerySwapTrade[] {
  if (payload.errors?.length) {
    throw new ApiError(
      payload.errors
        .map((error) => error.message ?? "GraphQL error")
        .join("; "),
      "provider",
    );
  }
  return payload.data?.EVM?.DEXTrades ?? [];
}

function tokenEvent(
  trade: BitquerySwapTrade,
  wallet: string,
  direction: "buy" | "sell",
): WalletSwapEvent[] {
  const leg = direction === "buy" ? trade.Trade.Buy : trade.Trade.Sell;
  const tokenAddress = leg.Currency?.SmartContract;
  const timestamp = Math.floor(new Date(trade.Block.Time).getTime() / 1000);
  if (
    !tokenAddress ||
    !/^0x[0-9a-fA-F]{40}$/.test(tokenAddress) ||
    !Number.isFinite(timestamp) ||
    timestamp < 0
  ) {
    return [];
  }

  const dex =
    trade.Trade.Dex?.ProtocolName ??
    trade.Trade.Dex?.ProtocolFamily ??
    "Unknown DEX";
  return [
    {
      walletAddress: wallet.toLowerCase() as EvmAddress,
      tokenAddress: tokenAddress.toLowerCase() as EvmAddress,
      timestamp,
      side: direction,
      transactionHash: trade.Transaction.Hash.toLowerCase() as `0x${string}`,
      amount: leg.Amount,
      symbol: leg.Currency?.Symbol,
      dex,
    },
  ];
}

export function parseWalletSwaps(
  payload: BitqueryResponse,
  walletAddress: string,
): WalletSwapEvent[] {
  const wallet = walletAddress.toLowerCase();
  return parseTrades(payload).flatMap((trade) => {
    if (trade.Transaction.From.toLowerCase() !== wallet) return [];
    const timestamp = new Date(trade.Block.Time).getTime();
    if (!Number.isFinite(timestamp)) return [];
    return [
      ...tokenEvent(trade, wallet, "sell"),
      ...tokenEvent(trade, wallet, "buy"),
    ];
  });
}

async function queryWalletSwaps(wallet: string, since: string) {
  const key = process.env.BITQUERY_API_KEY;
  if (!key)
    throw new ApiError("BITQUERY_API_KEY is not configured", "provider");

  return fetchJson<BitqueryResponse>(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      query: WALLET_SWAPS_QUERY,
      variables: { wallet, since },
    }),
  });
}

export function getWalletSwaps(
  walletAddress: string,
  days: number,
): Promise<WalletSwapEvent[]> {
  if (!Number.isFinite(days) || days <= 0) {
    throw new RangeError("days must be a positive number");
  }
  const wallet = walletAddress.toLowerCase();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return withCache(`bitquery:swaps:${wallet}:${days}`, async () =>
    parseWalletSwaps(await queryWalletSwaps(wallet, since), wallet),
  );
}

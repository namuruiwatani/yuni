import { getRecentBuyers } from "@/lib/bitquery";
import { getWalletSwaps } from "@/lib/bitquery-swaps";
import { withCache } from "@/lib/cache";
import { ApiError } from "@/lib/api/http";
import { getTokenTransfers } from "@/lib/etherscan";
import { scoreWallet } from "@/lib/heuristics";
import type { EtherscanTokenTransfer } from "@/types/api";
import type { WalletSwapEvent } from "@/types";

export const runtime = "nodejs";

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const TRANSACTION_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const MAX_BUYERS = 20;
const RECENT_BUYER_HOURS = 24;
const WALLET_SWAP_DAYS = 30;
const RESPONSE_CACHE_TTL_MS = 5 * 60 * 1000;

type AnalyzeType = "token" | "wallet";

interface AnalyzeRequest {
  address: string;
  type: AnalyzeType;
}

function toTransferEvents(
  walletAddress: string,
  transfers: EtherscanTokenTransfer[],
): WalletSwapEvent[] {
  const wallet = walletAddress.toLowerCase();
  return transfers.flatMap((transfer) => {
    if (
      !ADDRESS_PATTERN.test(transfer.contractAddress) ||
      !ADDRESS_PATTERN.test(transfer.from) ||
      !ADDRESS_PATTERN.test(transfer.to) ||
      !TRANSACTION_PATTERN.test(transfer.hash)
    ) {
      return [];
    }

    const from = transfer.from.toLowerCase();
    const to = transfer.to.toLowerCase();
    if (from === wallet && to === wallet) return [];

    const side = to === wallet ? "buy" : from === wallet ? "sell" : null;
    const timestamp = Number(transfer.timeStamp);
    if (!side || !Number.isFinite(timestamp) || timestamp < 0) return [];

    return [
      {
        walletAddress: wallet as `0x${string}`,
        tokenAddress: transfer.contractAddress.toLowerCase() as `0x${string}`,
        timestamp,
        side,
        transactionHash: transfer.hash.toLowerCase() as `0x${string}`,
        amount: transfer.value,
        symbol: transfer.tokenSymbol,
      },
    ];
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function getTransfersWithRetry(
  walletAddress: string,
): Promise<EtherscanTokenTransfer[]> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await getTokenTransfers(walletAddress);
    } catch (error) {
      const retryable =
        error instanceof ApiError &&
        (error.code === "rate_limit" || error.status === 429);
      if (!retryable || attempt >= 2) throw error;
      await delay(300 * (attempt + 1));
    }
  }
}

async function analyzeWallet(walletAddress: string) {
  const swaps = await getWalletSwaps(walletAddress, WALLET_SWAP_DAYS);
  const usedFallback = swaps.length === 0;
  const history = usedFallback
    ? toTransferEvents(
        walletAddress,
        await getTransfersWithRetry(walletAddress),
      )
    : swaps;
  const historySource = usedFallback
    ? "Fallback: Etherscan ERC-20 transfers (direction-based estimates; not verified swaps). No Bitquery DEX swaps were returned for the last 30 days."
    : `Bitquery DEX swaps from the last ${WALLET_SWAP_DAYS} days. Only indexed and matched swaps are included.`;

  return {
    walletAddress,
    history,
    ...scoreWallet(history),
    historySource,
    historyType: usedFallback ? "transfer-fallback" : "dex-swaps",
  };
}

async function analyzeToken(tokenAddress: string) {
  const buyers = (
    await getRecentBuyers(tokenAddress, RECENT_BUYER_HOURS)
  ).slice(0, MAX_BUYERS);
  const results = [];

  for (const walletAddress of buyers) {
    results.push(await analyzeWallet(walletAddress));
  }

  return {
    tokenAddress,
    hours: RECENT_BUYER_HOURS,
    buyers: results,
  };
}

function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    if (error.code === "rate_limit") {
      return Response.json(
        { error: "A data provider is rate-limited. Please retry shortly." },
        { status: 429 },
      );
    }
    if (error.code === "timeout") {
      return Response.json(
        { error: "A data provider did not respond in time. Please retry." },
        { status: 504 },
      );
    }
    if (
      error.code === "provider" &&
      /API_KEY is not configured/.test(error.message)
    ) {
      return Response.json(
        { error: "Server data provider credentials are not configured." },
        { status: 500 },
      );
    }
    return Response.json(
      { error: "A data provider request failed. Please retry later." },
      { status: 502 },
    );
  }

  return Response.json(
    { error: "Analysis failed unexpectedly. Please retry later." },
    { status: 500 },
  );
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object") {
    return Response.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    );
  }

  const { address, type } = body as Partial<AnalyzeRequest>;
  if (typeof address !== "string" || !ADDRESS_PATTERN.test(address)) {
    return Response.json(
      {
        error:
          "Invalid address. Expected 0x followed by 40 hexadecimal characters.",
      },
      { status: 400 },
    );
  }
  if (type !== "token" && type !== "wallet") {
    return Response.json(
      { error: "Invalid type. Expected 'token' or 'wallet'." },
      { status: 400 },
    );
  }

  const normalizedAddress = address.toLowerCase();
  try {
    if (type === "token") {
      const result = await withCache(
        `analyze:token:${normalizedAddress}`,
        () => analyzeToken(normalizedAddress),
        RESPONSE_CACHE_TTL_MS,
      );
      return Response.json({ type, ...result });
    }

    const result = await withCache(
      `analyze:wallet:${normalizedAddress}`,
      () => analyzeWallet(normalizedAddress),
      RESPONSE_CACHE_TTL_MS,
    );
    return Response.json({ type, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}

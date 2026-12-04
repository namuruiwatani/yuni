import { after } from "next/server";
import { getRecentBuyers } from "@/lib/bitquery";
import { getWalletSwaps } from "@/lib/bitquery-swaps";
import { withStaleCache } from "@/lib/cache";
import { DEFAULT_CHAIN, parseChain, type ChainId } from "@/lib/chains";
import { mapWithConcurrency } from "@/lib/concurrency";
import {
  BUYER_PAGE_SIZE,
  MAX_ANALYZED_BUYERS,
  paginateBuyers,
  parseBuyerCursor,
} from "@/lib/buyer-pagination";
import {
  DEFAULT_TOKEN_ANALYSIS_WINDOW,
  parseTokenAnalysisWindow,
  TOKEN_ANALYSIS_WINDOWS,
  type TokenAnalysisWindow,
} from "@/lib/discovery";
import { ApiError } from "@/lib/api/http";
import { getTokenTransfers } from "@/lib/etherscan";
import { scoreWallet } from "@/lib/heuristics";
import { errorDetails, logger } from "@/lib/logger";
import type { EtherscanTokenTransfer } from "@/types/api";
import type { WalletSwapEvent } from "@/types";

export const runtime = "nodejs";

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const TRANSACTION_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const WALLET_SWAP_DAYS = 90;
const MAX_CONCURRENT_WALLET_ANALYSES = 5;
const RESPONSE_CACHE_TTL_MS = 5 * 60 * 1000;

type AnalyzeType = "token" | "wallet";

interface AnalyzeRequest {
  address: string;
  type: AnalyzeType;
  chain?: ChainId;
  window?: TokenAnalysisWindow;
  cursor?: string;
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
  chain: ChainId,
): Promise<EtherscanTokenTransfer[]> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await getTokenTransfers(walletAddress, chain);
    } catch (error) {
      const retryable =
        error instanceof ApiError &&
        (error.code === "rate_limit" || error.status === 429);
      if (!retryable || attempt >= 2) throw error;
      await delay(300 * (attempt + 1));
    }
  }
}

async function analyzeWallet(walletAddress: string, chain: ChainId) {
  const swaps = await getWalletSwaps(walletAddress, WALLET_SWAP_DAYS, chain);
  const usedFallback = swaps.length === 0;
  const history = usedFallback
    ? toTransferEvents(
        walletAddress,
        await getTransfersWithRetry(walletAddress, chain),
      )
    : swaps;
  const historySource = usedFallback
    ? `Fallback: Etherscan ERC-20 transfers on ${chain} (direction-based estimates; not verified swaps). No Bitquery DEX swaps were returned for the last ${WALLET_SWAP_DAYS} days.`
    : `Bitquery DEX swaps on ${chain} from the last ${WALLET_SWAP_DAYS} days. Only indexed and matched swaps are included.`;

  return {
    walletAddress,
    history,
    ...scoreWallet(history),
    historySource,
    historyType: usedFallback ? "transfer-fallback" : "dex-swaps",
  };
}

async function analyzeToken(
  tokenAddress: string,
  chain: ChainId,
  window: TokenAnalysisWindow,
  offset: number,
) {
  const targetUniqueBuyers = Math.min(
    offset + BUYER_PAGE_SIZE + 1,
    MAX_ANALYZED_BUYERS,
  );
  const page = paginateBuyers(
    await getRecentBuyers(tokenAddress, window, chain, targetUniqueBuyers),
    offset,
  );
  const results = await mapWithConcurrency(
    page.buyers,
    MAX_CONCURRENT_WALLET_ANALYSES,
    (walletAddress) => analyzeWallet(walletAddress, chain),
  );

  return {
    tokenAddress,
    window,
    hours: TOKEN_ANALYSIS_WINDOWS[window].hours,
    buyers: results,
    nextCursor: page.cursor,
    totalBuyersFound: page.totalBuyersFound,
    limitReached: page.limitReached,
    discoveryCapped: page.discoveryCapped,
    scannedTradeRows: page.scannedTradeRows,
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
      /(API_KEY|UPSTASH_REDIS_REST_.*) (is not configured|are not configured)/.test(
        error.message,
      )
    ) {
      return Response.json(
        {
          error:
            "Server data provider or cache credentials are not configured.",
        },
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

async function handleAnalyze(request: Request): Promise<Response> {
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

  const chain =
    (body as Partial<AnalyzeRequest>).chain === undefined
      ? DEFAULT_CHAIN
      : parseChain((body as Partial<AnalyzeRequest>).chain);
  if (!chain) {
    return Response.json(
      {
        error: "Invalid chain. Expected ethereum, base, arbitrum, or bsc.",
      },
      { status: 400 },
    );
  }

  const normalizedAddress = address.toLowerCase();
  let window: TokenAnalysisWindow = DEFAULT_TOKEN_ANALYSIS_WINDOW;
  let offset = 0;
  if (type === "token") {
    const requestBody = body as Partial<AnalyzeRequest>;
    if (requestBody.window !== undefined) {
      const parsedWindow = parseTokenAnalysisWindow(requestBody.window);
      if (!parsedWindow) {
        return Response.json(
          { error: "Invalid window. Expected 1h, 6h, 24h, or 7d." },
          { status: 400 },
        );
      }
      window = parsedWindow;
    }
    const parsedCursor = parseBuyerCursor(requestBody.cursor);
    if (parsedCursor === null) {
      return Response.json(
        { error: "Invalid cursor. Load the next available wallet page." },
        { status: 400 },
      );
    }
    offset = parsedCursor;
  }

  try {
    if (type === "token") {
      const cached = await withStaleCache(
        `analyze:token:${chain}:${normalizedAddress}:${window}:${offset}`,
        () => analyzeToken(normalizedAddress, chain, window, offset),
        RESPONSE_CACHE_TTL_MS,
        RESPONSE_CACHE_TTL_MS,
        (task) => after(task),
      );
      return Response.json(
        { type, chain, ...cached.value },
        { headers: { "X-Cache": cached.status } },
      );
    }

    const cached = await withStaleCache(
      `analyze:wallet:${chain}:${normalizedAddress}`,
      () => analyzeWallet(normalizedAddress, chain),
      RESPONSE_CACHE_TTL_MS,
      RESPONSE_CACHE_TTL_MS,
      (task) => after(task),
    );
    return Response.json(
      { type, chain, ...cached.value },
      { headers: { "X-Cache": cached.status } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  let address: string | null = null;
  let chain: string = DEFAULT_CHAIN;

  try {
    const body = (await request.clone().json()) as Partial<AnalyzeRequest>;
    if (
      typeof body.address === "string" &&
      ADDRESS_PATTERN.test(body.address)
    ) {
      address = body.address.toLowerCase();
    }
    if (typeof body.chain === "string") {
      chain = parseChain(body.chain) ?? body.chain;
    }
  } catch {}

  let response: Response;
  let caughtError: unknown;
  try {
    response = await handleAnalyze(request);
  } catch (error) {
    caughtError = error;
    response = errorResponse(error);
  }

  const cacheStatus = response.headers.get("X-Cache") ?? "BYPASS";
  let error = caughtError ? errorDetails(caughtError) : undefined;
  if (!error && response.status >= 400) {
    error = { message: `Request failed with status ${response.status}` };
    try {
      const payload = (await response.clone().json()) as { error?: unknown };
      if (typeof payload.error === "string") error.message = payload.error;
    } catch {}
  }

  const fields = {
    endpoint: "/api/analyze",
    address,
    chain,
    duration_ms: Math.round(performance.now() - startedAt),
    cache_status: cacheStatus,
    ...(error ? { error } : {}),
  };
  if (response.status >= 500) {
    logger.error(fields, "api_request_failed");
  } else if (response.status >= 400) {
    logger.warn(fields, "api_request_rejected");
  } else {
    logger.info(fields, "api_request_complete");
  }

  return response;
}

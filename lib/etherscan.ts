import { withObservedCache } from "@/lib/observability";
import { DEFAULT_CHAIN, SUPPORTED_CHAINS, type ChainId } from "@/lib/chains";
import { createConcurrencyLimiter } from "@/lib/concurrency";
import { ApiError, fetchJson } from "@/lib/api/http";
import type {
  EtherscanResult,
  EtherscanTokenTransfer,
  EtherscanTransaction,
} from "@/types/api";

const ENDPOINT = "https://api.etherscan.io/v2/api";
export const MAX_CONCURRENT_ETHERSCAN_REQUESTS = 5;
const limitEtherscanRequest = createConcurrencyLimiter(
  MAX_CONCURRENT_ETHERSCAN_REQUESTS,
);

export function parseEtherscanList<T>(payload: EtherscanResult<T[]>): T[] {
  if (Array.isArray(payload.result)) return payload.result;
  const message =
    typeof payload.result === "string" ? payload.result : payload.message;
  if (/no transactions found|no records found/i.test(message)) return [];
  if (/rate limit|too many requests|query timeout/i.test(message))
    throw new ApiError(message, "rate_limit", 429);
  if (payload.status === "0")
    throw new ApiError(message || "Etherscan request failed", "provider");
  throw new ApiError(
    "Etherscan returned an unexpected response",
    "invalid_response",
  );
}

async function request<T>(
  walletAddress: string,
  action: "tokentx" | "txlist",
  chain: ChainId,
): Promise<T[]> {
  const apiKey = process.env.ETHERSCAN_API_KEY;
  if (!apiKey)
    throw new ApiError("ETHERSCAN_API_KEY is not configured", "provider");
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({
    chainid: String(SUPPORTED_CHAINS[chain].chainId),
    module: "account",
    action,
    address: walletAddress,
    startblock: "0",
    endblock: "99999999",
    page: "1",
    offset: "1000",
    sort: "desc",
    apikey: apiKey,
  }).toString();
  const payload = await fetchJson<EtherscanResult<T[]>>(url.toString());
  return parseEtherscanList(payload);
}

export function getTokenTransfers(
  walletAddress: string,
  chain: ChainId = DEFAULT_CHAIN,
): Promise<EtherscanTokenTransfer[]> {
  const wallet = walletAddress.toLowerCase();
  return withObservedCache({
    cacheKey: `etherscan:tokentx:${chain}:${wallet}`,
    endpoint: `${ENDPOINT}?module=account&action=tokentx`,
    address: wallet,
    chain,
    metric: {
      provider: "etherscan",
      operation: "tokentx",
      rowCount: (rows) => rows.length,
    },
    loader: () =>
      limitEtherscanRequest(() =>
        request<EtherscanTokenTransfer>(wallet, "tokentx", chain),
      ),
  });
}

export function getTxList(
  walletAddress: string,
  chain: ChainId = DEFAULT_CHAIN,
): Promise<EtherscanTransaction[]> {
  const wallet = walletAddress.toLowerCase();
  return withObservedCache({
    cacheKey: `etherscan:txlist:${chain}:${wallet}`,
    endpoint: `${ENDPOINT}?module=account&action=txlist`,
    address: wallet,
    chain,
    metric: {
      provider: "etherscan",
      operation: "txlist",
      rowCount: (rows) => rows.length,
    },
    loader: () =>
      limitEtherscanRequest(() =>
        request<EtherscanTransaction>(wallet, "txlist", chain),
      ),
  });
}

export const SUPPORTED_CHAINS = {
  ethereum: { label: "Ethereum", chainId: 1, bitqueryNetwork: "eth" },
  base: { label: "Base", chainId: 8453, bitqueryNetwork: "base" },
  arbitrum: { label: "Arbitrum", chainId: 42161, bitqueryNetwork: "arbitrum" },
  bsc: { label: "BNB Smart Chain", chainId: 56, bitqueryNetwork: "bsc" },
} as const;

export type ChainId = keyof typeof SUPPORTED_CHAINS;

export const DEFAULT_CHAIN: ChainId = "ethereum";

export function parseChain(value: unknown): ChainId | null {
  return typeof value === "string" && Object.hasOwn(SUPPORTED_CHAINS, value)
    ? (value as ChainId)
    : null;
}

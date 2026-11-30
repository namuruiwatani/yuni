export type EvmAddress = `0x${string}`;

export type WalletFlag = "green" | "yellow" | "red" | "unknown";

export interface TokenTradeEvent {
  walletAddress: EvmAddress;
  tokenAddress: EvmAddress;
  timestamp: number;
  side: "buy" | "sell";
  transactionHash: `0x${string}`;
}

export interface HoldingPeriod {
  boughtAt: number;
  soldAt: number | null;
  durationSeconds: number | null;
}

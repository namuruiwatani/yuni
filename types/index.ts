export type EvmAddress = `0x${string}`;

export type WalletFlag = "green" | "yellow" | "red" | "unknown";

export interface WalletSwapEvent {
  walletAddress: EvmAddress;
  tokenAddress: EvmAddress;
  timestamp: number;
  side: "buy" | "sell";
  transactionHash: `0x${string}`;
  amount?: string;
  symbol?: string;
  dex?: string;
}

export type TokenTradeEvent = WalletSwapEvent;

export interface HoldingPeriod {
  boughtAt: number;
  soldAt: number | null;
  durationSeconds: number | null;
}

export type EvmAddress = `0x${string}`;

export type WalletFlag = "green" | "yellow" | "red" | "unknown";

export interface WalletSwapEvent {
  walletAddress: EvmAddress;
  tokenAddress: EvmAddress;
  timestamp: number;
  side: "buy" | "sell";
  transactionHash: `0x${string}`;
  amount?: string | number;
  symbol?: string;
  dex?: string;
  priceUsd?: string | number;
  quoteAmount?: string | number;
  quoteAsset?: string;
  quoteSymbol?: string;
}

export interface CompletedWalletTrade {
  tokenAddress: EvmAddress;
  symbol?: string;
  boughtAt: number;
  soldAt: number;
  durationSeconds: number;
  amount?: string;
  pnlPercent: number | null;
  pnlCurrency: string | null;
  pnlSource: "usd" | "quote-token" | "unavailable";
}

export type TokenTradeEvent = WalletSwapEvent;

export interface HoldingPeriod {
  boughtAt: number;
  soldAt: number | null;
  durationSeconds: number | null;
}

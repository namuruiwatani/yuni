import type { EvmAddress, WalletSwapEvent } from "@/types";

export interface BitqueryTrade {
  Block: { Time: string; Number?: string };
  Transaction: { Hash: string; From: string };
  Trade: {
    Buy: {
      Amount?: string | number;
      Currency?: { Symbol?: string; SmartContract?: string };
    };
    Sell: {
      Amount?: string | number;
      Buyer?: string;
      Currency?: { Symbol?: string; SmartContract?: string };
    };
  };
}

export interface BitquerySwapTrade {
  Block: { Time: string; Number?: string };
  Transaction: { Hash: string; From: string };
  Trade: {
    Buy: {
      Amount?: string | number;
      PriceInUSD?: string | number;
      Currency?: { Symbol?: string; SmartContract?: string };
    };
    Sell: {
      Amount?: string | number;
      PriceInUSD?: string | number;
      Currency?: { Symbol?: string; SmartContract?: string };
    };
    Dex?: { ProtocolName?: string; ProtocolFamily?: string };
  };
}

export interface BitqueryResponse {
  data?: { EVM?: { DEXTrades?: Array<BitqueryTrade | BitquerySwapTrade> } };
  errors?: Array<{ message?: string }>;
}

export interface EtherscanResult<T> {
  status: string;
  message: string;
  result: T | string;
}

export interface EtherscanTokenTransfer {
  blockNumber: string;
  timeStamp: string;
  hash: string;
  nonce: string;
  blockHash: string;
  from: string;
  contractAddress: string;
  to: string;
  value: string;
  tokenName: string;
  tokenSymbol: string;
  tokenDecimal: string;
  transactionIndex: string;
  gas: string;
  gasPrice: string;
  gasUsed: string;
  cumulativeGasUsed: string;
  input: string;
  confirmations: string;
}

export interface EtherscanTransaction {
  blockNumber: string;
  timeStamp: string;
  hash: string;
  nonce: string;
  blockHash: string;
  transactionIndex: string;
  from: string;
  to: string;
  value: string;
  gas: string;
  gasPrice: string;
  isError: string;
  txreceipt_status: string;
  input: string;
  contractAddress: string;
  cumulativeGasUsed: string;
  gasUsed: string;
  confirmations: string;
  methodId: string;
  functionName: string;
}

export type RecentBuyer = EvmAddress;
export type WalletTokenHistory = WalletSwapEvent[];

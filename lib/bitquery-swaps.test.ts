import { describe, expect, it } from "vitest";
import {
  parseWalletSwaps,
  walletSwapsQueryForChain,
  WALLET_SWAPS_QUERY,
} from "@/lib/bitquery-swaps";
import type { BitqueryResponse } from "@/types/api";

const wallet = "0x1111111111111111111111111111111111111111";
const soldToken = "0x2222222222222222222222222222222222222222";
const boughtToken = "0x3333333333333333333333333333333333333333";
const hash = `0x${"a".repeat(64)}`;

const sample: BitqueryResponse = {
  data: {
    EVM: {
      DEXTrades: [
        {
          Block: { Time: "2026-12-01T08:00:00Z", Number: "123" },
          Transaction: { Hash: hash, From: wallet },
          Trade: {
            Sell: {
              Amount: "4.5",
              PriceInUSD: "20",
              Currency: { Symbol: "OLD", SmartContract: soldToken },
            },
            Buy: {
              Amount: "120",
              PriceInUSD: "1.5",
              Currency: { Symbol: "NEW", SmartContract: boughtToken },
            },
            Dex: { ProtocolName: "Uniswap v3", ProtocolFamily: "Uniswap" },
          },
        },
      ],
    },
  },
};

describe("parseWalletSwaps", () => {
  it("turns both swap legs into token-specific sell and buy events", () => {
    expect(parseWalletSwaps(sample, wallet)).toEqual([
      {
        walletAddress: wallet,
        tokenAddress: soldToken,
        timestamp: 1796112000,
        side: "sell",
        transactionHash: hash,
        amount: "4.5",
        symbol: "OLD",
        dex: "Uniswap v3",
        priceUsd: "20",
        quoteAmount: "120",
        quoteAsset: boughtToken,
        quoteSymbol: "NEW",
      },
      {
        walletAddress: wallet,
        tokenAddress: boughtToken,
        timestamp: 1796112000,
        side: "buy",
        transactionHash: hash,
        amount: "120",
        symbol: "NEW",
        dex: "Uniswap v3",
        priceUsd: "1.5",
        quoteAmount: "4.5",
        quoteAsset: soldToken,
        quoteSymbol: "OLD",
      },
    ]);
  });

  it("only includes swaps initiated by the requested wallet", () => {
    const otherWallet = "0x4444444444444444444444444444444444444444";
    const payload: BitqueryResponse = {
      data: {
        EVM: {
          DEXTrades: [
            {
              ...sample.data!.EVM!.DEXTrades![0],
              Transaction: { Hash: hash, From: otherWallet },
            },
          ],
        },
      },
    };
    expect(parseWalletSwaps(payload, wallet)).toEqual([]);
  });

  it("queries a wallet and a time boundary and requests DEX metadata", () => {
    expect(WALLET_SWAPS_QUERY).toContain("$wallet: String!");
    expect(WALLET_SWAPS_QUERY).toContain("$since: DateTime!");
    expect(WALLET_SWAPS_QUERY).toContain(
      "Transaction: { From: { is: $wallet } }",
    );
    expect(WALLET_SWAPS_QUERY).toContain("orderBy: { descending: Block_Time }");
    expect(WALLET_SWAPS_QUERY).toContain("PriceInUSD");
    expect(WALLET_SWAPS_QUERY).toContain("Dex { ProtocolName ProtocolFamily }");
  });

  it.each([
    ["ethereum", "eth"],
    ["base", "base"],
    ["arbitrum", "arbitrum"],
    ["bsc", "bsc"],
  ] as const)("uses the Bitquery network for %s", (chain, network) => {
    expect(walletSwapsQueryForChain(chain)).toContain(
      `EVM(network: ${network})`,
    );
  });
});

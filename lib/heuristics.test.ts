import { describe, expect, it } from "vitest";
import type { WalletSwapEvent } from "@/types";
import { scoreWallet } from "@/lib/heuristics";

const wallet = "0x1111111111111111111111111111111111111111" as const;
const token = "0x2222222222222222222222222222222222222222" as const;
const secondToken = "0x3333333333333333333333333333333333333333" as const;
const quoteAsset = "0x4444444444444444444444444444444444444444";
const BASE = 1_700_000_000;
const NOW = BASE + 80 * 86_400;

interface CycleOptions {
  buyPriceUsd?: number | null;
  sellPriceUsd?: number | null;
  buyAmount?: number;
  sellAmount?: number;
  buyQuoteAmount?: number;
  sellQuoteAmount?: number;
  quoteAsset?: string;
  startAt?: number;
}

function cycle(
  holdSeconds: number,
  tokenAddress: WalletSwapEvent["tokenAddress"] = token,
  options: CycleOptions = {},
): WalletSwapEvent[] {
  const {
    buyPriceUsd = 100,
    sellPriceUsd = 110,
    buyAmount = 10,
    sellAmount = 10,
    buyQuoteAmount = 1,
    sellQuoteAmount = 1.1,
    quoteAsset: quote = quoteAsset,
    startAt = BASE,
  } = options;
  const common = {
    walletAddress: wallet,
    tokenAddress,
    transactionHash:
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const,
  };

  return [
    {
      ...common,
      timestamp: startAt,
      side: "buy",
      amount: buyAmount,
      priceUsd: buyPriceUsd ?? undefined,
      quoteAmount: buyQuoteAmount,
      quoteAsset: quote,
      quoteSymbol: "WETH",
    },
    {
      ...common,
      transactionHash:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      timestamp: startAt + holdSeconds,
      side: "sell",
      amount: sellAmount,
      priceUsd: sellPriceUsd ?? undefined,
      quoteAmount: sellQuoteAmount,
      quoteAsset: quote,
      quoteSymbol: "WETH",
    },
  ];
}

describe("scoreWallet", () => {
  it("returns red for any hold shorter than three hours and includes P&L", () => {
    const score = scoreWallet(cycle(2 * 60 * 60 + 15 * 60), NOW);
    expect(score.flag).toBe("red");
    expect(score.reason).toContain("sold after 2h 15m, +10% USD");
  });

  it("returns yellow at the three-hour boundary", () => {
    expect(scoreWallet(cycle(3 * 60 * 60), NOW).flag).toBe("yellow");
  });

  it("returns red for a loss worse than 20 percent within 24 hours", () => {
    const score = scoreWallet(
      cycle(12 * 60 * 60, token, { sellPriceUsd: 65 }),
      NOW,
    );
    expect(score.flag).toBe("red");
    expect(score.reason).toContain("-35% USD");
  });

  it("does not flag exactly -20 percent as a red loss", () => {
    expect(
      scoreWallet(cycle(12 * 60 * 60, token, { sellPriceUsd: 80 }), NOW).flag,
    ).toBe("yellow");
  });

  it("does not apply the loss rule at the 24-hour boundary", () => {
    expect(
      scoreWallet(cycle(24 * 60 * 60, token, { sellPriceUsd: 50 }), NOW).flag,
    ).toBe("yellow");
  });

  it("returns green only for holds over three days with positive P&L", () => {
    const score = scoreWallet(cycle(3 * 24 * 60 * 60 + 1), NOW);
    expect(score.flag).toBe("green");
    expect(score.reason).toContain("+10% USD");
  });

  it("returns yellow for a long hold that is not profitable", () => {
    expect(
      scoreWallet(cycle(4 * 24 * 60 * 60, token, { sellPriceUsd: 90 }), NOW)
        .flag,
    ).toBe("yellow");
  });

  it("calculates P&L in a shared quote token when USD prices are unavailable", () => {
    const [buy, sell] = cycle(4 * 60 * 60, token, {
      buyPriceUsd: null,
      sellPriceUsd: null,
      buyQuoteAmount: 2,
      sellQuoteAmount: 1.3,
    });
    const score = scoreWallet([buy, sell], NOW);
    expect(score.trades[0]).toMatchObject({
      pnlPercent: -35,
      pnlCurrency: "WETH",
      pnlSource: "quote-token",
    });
    expect(score.reason).toContain("-35% WETH");
  });

  it("leaves P&L unavailable when no comparable USD or quote-token data exists", () => {
    const [buy, sell] = cycle(4 * 60 * 60, token, {
      buyPriceUsd: null,
      sellPriceUsd: null,
      quoteAsset,
      sellQuoteAmount: 1.3,
    });
    const score = scoreWallet([buy, { ...sell, quoteAsset: secondToken }], NOW);
    expect(score.trades[0].pnlPercent).toBeNull();
    expect(score.trades[0].pnlSource).toBe("unavailable");
    expect(score.reason).toContain("P&L unavailable");
  });

  it("marks low activity separately and counts only completed trades sold in the last 90 days", () => {
    const oneRecentTrade = scoreWallet(cycle(4 * 60 * 60), NOW);
    expect(oneRecentTrade.lowActivity).toBe(true);
    expect(oneRecentTrade.completedTrades90d).toBe(1);
    expect(oneRecentTrade.reason).toContain("Low activity: 1 completed trade");

    const oldTrade = scoreWallet(
      cycle(4 * 60 * 60, token, { startAt: BASE }),
      BASE + 100 * 86_400,
    );
    expect(oldTrade.completedTrades90d).toBe(0);
    expect(oldTrade.lowActivity).toBe(true);
  });

  it("clears the low-activity marker at five recent completed trades", () => {
    const history = Array.from({ length: 5 }, (_, index) =>
      cycle(4 * 24 * 60 * 60, token, {
        startAt: BASE + index * 5 * 86_400,
      }),
    ).flat();
    const score = scoreWallet(history, NOW);
    expect(score.completedTrades90d).toBe(5);
    expect(score.lowActivity).toBe(false);
  });

  it("uses FIFO amounts when a buy is closed by multiple partial sells", () => {
    const [buy] = cycle(0, token, { buyAmount: 10, startAt: BASE });
    const [firstSell] = cycle(0, token, {
      buyAmount: 4,
      sellAmount: 4,
      startAt: BASE + 2 * 60 * 60,
    });
    const [lastSell] = cycle(0, token, {
      buyAmount: 6,
      sellAmount: 6,
      startAt: BASE + 4 * 60 * 60,
    });
    const history = [
      buy,
      { ...firstSell, side: "sell" as const, amount: 4 },
      { ...lastSell, side: "sell" as const, amount: 6 },
    ];
    const score = scoreWallet(history, NOW);
    expect(score.trades.map((trade) => trade.amount)).toEqual(["4", "6"]);
    expect(score.trades.map((trade) => trade.durationSeconds)).toEqual([
      2 * 60 * 60,
      4 * 60 * 60,
    ]);
  });

  it("returns unknown when there is no completed pair", () => {
    const [buy] = cycle(60 * 60);
    expect(scoreWallet([buy], NOW)).toMatchObject({
      flag: "unknown",
      completedTrades90d: 0,
      lowActivity: true,
    });
  });

  it("matches events by token and sorts out-of-order input", () => {
    const history = [
      ...cycle(4 * 60 * 60, secondToken).reverse(),
      ...cycle(2 * 60 * 60, token).reverse(),
    ];
    expect(scoreWallet(history, NOW).flag).toBe("red");
  });
});

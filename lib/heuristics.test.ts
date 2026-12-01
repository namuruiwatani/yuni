import { describe, expect, it } from "vitest";
import type { TokenTradeEvent } from "@/types";
import { scoreWallet } from "@/lib/heuristics";

const wallet = "0x1111111111111111111111111111111111111111" as const;
const token = "0x2222222222222222222222222222222222222222" as const;
const secondToken = "0x3333333333333333333333333333333333333333" as const;

function cycle(
  holdSeconds: number,
  tokenAddress: TokenTradeEvent["tokenAddress"] = token,
): TokenTradeEvent[] {
  return [
    {
      walletAddress: wallet,
      tokenAddress,
      timestamp: 1_700_000_000,
      side: "buy",
      transactionHash:
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
    {
      walletAddress: wallet,
      tokenAddress,
      timestamp: 1_700_000_000 + holdSeconds,
      side: "sell",
      transactionHash:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    },
  ];
}

describe("scoreWallet", () => {
  it("returns red for a completed hold shorter than three hours", () => {
    const score = scoreWallet(cycle(2 * 60 * 60 + 15 * 60));
    expect(score).toEqual({
      flag: "red",
      reason: "Quick sell: sold a token after 2h 15m.",
    });
  });

  it("returns yellow at the three-hour boundary", () => {
    expect(scoreWallet(cycle(3 * 60 * 60)).flag).toBe("yellow");
  });

  it("returns yellow at the three-day boundary", () => {
    expect(scoreWallet(cycle(3 * 24 * 60 * 60)).flag).toBe("yellow");
  });

  it("returns green only when the completed hold exceeds three days", () => {
    const score = scoreWallet(cycle(3 * 24 * 60 * 60 + 1));
    expect(score.flag).toBe("green");
    expect(score.reason).toContain("3d");
  });

  it("returns unknown when the history is empty", () => {
    expect(scoreWallet([])).toEqual({
      flag: "unknown",
      reason: "No wallet swap history is available.",
    });
  });

  it("returns unknown when there is no completed buy/sell pair", () => {
    const [buy] = cycle(60 * 60);
    expect(scoreWallet([buy])).toMatchObject({ flag: "unknown" });
  });

  it("matches events by token and sorts out-of-order input", () => {
    const history = [
      ...cycle(4 * 60 * 60, secondToken).reverse(),
      ...cycle(2 * 60 * 60, token).reverse(),
    ];
    expect(scoreWallet(history).flag).toBe("red");
  });

  it("gives a quick sell precedence over longer holds", () => {
    const history = [
      ...cycle(5 * 24 * 60 * 60),
      ...cycle(30 * 60, secondToken),
    ];
    expect(scoreWallet(history).flag).toBe("red");
  });
});

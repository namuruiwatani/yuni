import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateLabeledHistories } from "@/lib/heuristic-evaluation";
import type { LabeledWalletHistory } from "@/lib/heuristic-evaluation";
import type { WalletFlag, WalletSwapEvent } from "@/types";

interface SyntheticCase {
  id: string;
  expectedFlag: WalletFlag;
  holdSeconds: number | null;
  buyPriceUsd: number | null;
  sellPriceUsd: number | null;
}

interface SyntheticDataset {
  datasetType: string;
  note: string;
  cases: SyntheticCase[];
}

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "docs/samples/heuristic-evaluation.json"),
    "utf8",
  ),
) as SyntheticDataset;
const evaluationTime = 1_900_000_000;
const walletAddress = `0x${"1".repeat(40)}` as const;

function historyFor(
  testCase: SyntheticCase,
  index: number,
): LabeledWalletHistory {
  const tokenAddress =
    `0x${(index + 1).toString(16).padStart(40, "0")}` as const;
  const common = {
    walletAddress,
    tokenAddress,
    transactionHash: `0x${(index + 1).toString(16).padStart(64, "0")}` as const,
  };
  const boughtAt = evaluationTime - 20 * 86_400 - (testCase.holdSeconds ?? 0);
  const events: WalletSwapEvent[] = [
    {
      ...common,
      timestamp: boughtAt,
      side: "buy",
      amount: 1,
      priceUsd: testCase.buyPriceUsd ?? undefined,
    },
  ];

  if (testCase.holdSeconds !== null) {
    events.push({
      ...common,
      transactionHash:
        `0x${(index + 100).toString(16).padStart(64, "0")}` as const,
      timestamp: boughtAt + testCase.holdSeconds,
      side: "sell",
      amount: 1,
      priceUsd: testCase.sellPriceUsd ?? undefined,
    });
  }

  return { expectedFlag: testCase.expectedFlag, swaps: events };
}

describe("labeled heuristic evaluation", () => {
  it("measures the documented rules on the explicitly synthetic dataset", () => {
    expect(fixture.datasetType).toBe("synthetic-rule-conformance");
    const histories = fixture.cases.map(historyFor);
    const evaluation = evaluateLabeledHistories(histories, evaluationTime);

    expect(evaluation).toMatchObject({
      total: 13,
      correct: 13,
      accuracy: 1,
      confusionMatrix: {
        red: { red: 3, yellow: 0, green: 0, unknown: 0 },
        yellow: { red: 0, yellow: 6, green: 0, unknown: 0 },
        green: { red: 0, yellow: 0, green: 3, unknown: 0 },
        unknown: { red: 0, yellow: 0, green: 0, unknown: 1 },
      },
    });
    expect(fixture.note).toContain("not real wallet histories");
    expect(fixture.cases.map(({ id }) => id)).toHaveLength(13);
  });
});

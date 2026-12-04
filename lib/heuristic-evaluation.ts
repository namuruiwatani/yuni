import { scoreWallet } from "@/lib/heuristics";
import type { WalletFlag, WalletSwapEvent } from "@/types";

export interface LabeledWalletHistory {
  expectedFlag: WalletFlag;
  swaps: readonly WalletSwapEvent[];
}

export interface HeuristicEvaluation {
  total: number;
  correct: number;
  accuracy: number | null;
  confusionMatrix: Record<WalletFlag, Record<WalletFlag, number>>;
}

const FLAGS: WalletFlag[] = ["red", "yellow", "green", "unknown"];

export function evaluateLabeledHistories(
  histories: readonly LabeledWalletHistory[],
  nowSeconds: number,
): HeuristicEvaluation {
  const confusionMatrix = Object.fromEntries(
    FLAGS.map((expected) => [
      expected,
      Object.fromEntries(FLAGS.map((predicted) => [predicted, 0])),
    ]),
  ) as Record<WalletFlag, Record<WalletFlag, number>>;
  let correct = 0;

  for (const history of histories) {
    const predicted = scoreWallet(history.swaps, nowSeconds).flag;
    confusionMatrix[history.expectedFlag][predicted] += 1;
    if (predicted === history.expectedFlag) correct += 1;
  }

  return {
    total: histories.length,
    correct,
    accuracy: histories.length === 0 ? null : correct / histories.length,
    confusionMatrix,
  };
}

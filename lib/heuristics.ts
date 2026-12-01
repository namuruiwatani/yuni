import type { WalletFlag, WalletSwapEvent } from "@/types";

export interface WalletScore {
  flag: WalletFlag;
  reason: string;
}

const THREE_HOURS = 3 * 60 * 60;
const THREE_DAYS = 3 * 24 * 60 * 60;

function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const remainder = seconds % 60;

  if (days > 0) return `${days}d${hours > 0 ? ` ${hours}h` : ""}`;
  if (hours > 0) return `${hours}h${minutes > 0 ? ` ${minutes}m` : ""}`;
  if (minutes > 0) return `${minutes}m${remainder > 0 ? ` ${remainder}s` : ""}`;
  return `${remainder}s`;
}

function getHoldingDurations(swaps: readonly WalletSwapEvent[]): number[] {
  const sorted = swaps
    .map((swap, index) => ({ swap, index }))
    .filter(
      ({ swap }) => Number.isFinite(swap.timestamp) && swap.timestamp >= 0,
    )
    .sort(
      (left, right) =>
        left.swap.timestamp - right.swap.timestamp || left.index - right.index,
    );

  const openBuys = new Map<string, number[]>();
  const durations: number[] = [];

  for (const { swap } of sorted) {
    const token = swap.tokenAddress.toLowerCase();
    if (swap.side === "buy") {
      const buys = openBuys.get(token) ?? [];
      buys.push(swap.timestamp);
      openBuys.set(token, buys);
      continue;
    }

    const boughtAt = openBuys.get(token)?.shift();
    if (boughtAt !== undefined) durations.push(swap.timestamp - boughtAt);
  }

  return durations.filter((duration) => duration >= 0);
}

export function scoreWallet(swaps: readonly WalletSwapEvent[]): WalletScore {
  if (swaps.length === 0) {
    return { flag: "unknown", reason: "No wallet swap history is available." };
  }

  const durations = getHoldingDurations(swaps);
  if (durations.length === 0) {
    return {
      flag: "unknown",
      reason:
        "No completed buy-and-sell swap pair is available to measure holding time.",
    };
  }

  const shortestHold = Math.min(...durations);
  const formatted = formatDuration(shortestHold);

  if (shortestHold < THREE_HOURS) {
    return {
      flag: "red",
      reason: `Quick sell: sold a token after ${formatted}.`,
    };
  }

  if (shortestHold <= THREE_DAYS) {
    return {
      flag: "yellow",
      reason: `Held and sold a token after ${formatted}.`,
    };
  }

  return {
    flag: "green",
    reason: `Held and sold a token after ${formatted}.`,
  };
}

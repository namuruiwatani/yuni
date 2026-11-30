import type { TokenTradeEvent, WalletFlag } from "@/types";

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

function getHoldingDurations(history: readonly TokenTradeEvent[]): number[] {
  const sorted = history
    .map((event, index) => ({ event, index }))
    .filter(
      ({ event }) => Number.isFinite(event.timestamp) && event.timestamp >= 0,
    )
    .sort(
      (left, right) =>
        left.event.timestamp - right.event.timestamp ||
        left.index - right.index,
    );

  const openBuys = new Map<string, number[]>();
  const durations: number[] = [];

  for (const { event } of sorted) {
    const token = event.tokenAddress.toLowerCase();
    if (event.side === "buy") {
      const buys = openBuys.get(token) ?? [];
      buys.push(event.timestamp);
      openBuys.set(token, buys);
      continue;
    }

    const buys = openBuys.get(token);
    const boughtAt = buys?.shift();
    if (boughtAt !== undefined) durations.push(event.timestamp - boughtAt);
  }

  return durations.filter((duration) => duration >= 0);
}

export function scoreWallet(
  walletHistory: readonly TokenTradeEvent[],
): WalletScore {
  if (walletHistory.length === 0) {
    return { flag: "unknown", reason: "No wallet history is available." };
  }

  const durations = getHoldingDurations(walletHistory);
  if (durations.length === 0) {
    return {
      flag: "unknown",
      reason:
        "No completed buy-and-sell history is available to measure holding time.",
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

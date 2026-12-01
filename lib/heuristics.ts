import type {
  CompletedWalletTrade,
  WalletFlag,
  WalletSwapEvent,
} from "@/types";

export interface WalletScore {
  flag: WalletFlag;
  reason: string;
  lowActivity: boolean;
  completedTrades90d: number;
  trades: CompletedWalletTrade[];
}

const THREE_HOURS = 3 * 60 * 60;
const TWENTY_FOUR_HOURS = 24 * 60 * 60;
const THREE_DAYS = 3 * 24 * 60 * 60;
const NINETY_DAYS = 90 * 24 * 60 * 60;
const MINIMUM_RECENT_TRADES = 5;
const RED_PNL_THRESHOLD = -20;

interface OpenLot {
  event: WalletSwapEvent;
  remainingAmount: number | null;
}

function positiveNumber(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function calculatePnl(
  buy: WalletSwapEvent,
  sell: WalletSwapEvent,
): Pick<CompletedWalletTrade, "pnlPercent" | "pnlCurrency" | "pnlSource"> {
  const buyUsd = positiveNumber(buy.priceUsd);
  const sellUsd = positiveNumber(sell.priceUsd);
  if (buyUsd !== null && sellUsd !== null) {
    return {
      pnlPercent: ((sellUsd - buyUsd) / buyUsd) * 100,
      pnlCurrency: "USD",
      pnlSource: "usd",
    };
  }

  const buyAmount = positiveNumber(buy.amount);
  const sellAmount = positiveNumber(sell.amount);
  const buyQuote = positiveNumber(buy.quoteAmount);
  const sellQuote = positiveNumber(sell.quoteAmount);
  const sameQuoteAsset =
    buy.quoteAsset !== undefined &&
    sell.quoteAsset !== undefined &&
    buy.quoteAsset.toLowerCase() === sell.quoteAsset.toLowerCase();

  if (
    sameQuoteAsset &&
    buyAmount !== null &&
    sellAmount !== null &&
    buyQuote !== null &&
    sellQuote !== null
  ) {
    const buyQuotePerToken = buyQuote / buyAmount;
    const sellQuotePerToken = sellQuote / sellAmount;
    if (buyQuotePerToken > 0) {
      return {
        pnlPercent:
          ((sellQuotePerToken - buyQuotePerToken) / buyQuotePerToken) * 100,
        pnlCurrency: buy.quoteSymbol ?? "quote token",
        pnlSource: "quote-token",
      };
    }
  }

  return { pnlPercent: null, pnlCurrency: null, pnlSource: "unavailable" };
}

function getCompletedTrades(
  events: readonly WalletSwapEvent[],
): CompletedWalletTrade[] {
  const ordered = events
    .map((event, index) => ({ event, index }))
    .filter(
      ({ event }) => Number.isFinite(event.timestamp) && event.timestamp >= 0,
    )
    .sort(
      (left, right) =>
        left.event.timestamp - right.event.timestamp ||
        left.index - right.index,
    );

  const openBuys = new Map<string, OpenLot[]>();
  const completed: CompletedWalletTrade[] = [];

  for (const { event } of ordered) {
    const token = event.tokenAddress.toLowerCase();
    if (event.side === "buy") {
      const lots = openBuys.get(token) ?? [];
      lots.push({ event, remainingAmount: positiveNumber(event.amount) });
      openBuys.set(token, lots);
      continue;
    }

    const lots = openBuys.get(token);
    if (!lots?.length) continue;

    let remainingSell = positiveNumber(event.amount);
    while (lots.length > 0) {
      const lot = lots[0];
      const boughtAt = lot.event.timestamp;
      const durationSeconds = event.timestamp - boughtAt;
      if (durationSeconds < 0) break;

      let matchedAmount: number | undefined;
      const quantityKnown =
        lot.remainingAmount !== null && remainingSell !== null;
      if (lot.remainingAmount !== null && remainingSell !== null) {
        matchedAmount = Math.min(lot.remainingAmount, remainingSell);
        lot.remainingAmount = lot.remainingAmount - matchedAmount;
        remainingSell = remainingSell - matchedAmount;
      }

      completed.push({
        tokenAddress: event.tokenAddress,
        symbol: event.symbol ?? lot.event.symbol,
        boughtAt,
        soldAt: event.timestamp,
        durationSeconds,
        amount: matchedAmount?.toString(),
        ...calculatePnl(lot.event, event),
      });

      const buyIsClosed =
        lot.remainingAmount === null || lot.remainingAmount <= Number.EPSILON;
      if (!quantityKnown) {
        lot.remainingAmount = 0;
        remainingSell = null;
      }
      const sellIsClosed =
        remainingSell === null || remainingSell <= Number.EPSILON;
      if (buyIsClosed) lots.shift();
      if (sellIsClosed || remainingSell === null) break;
    }
  }

  return completed;
}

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

function formatPnl(trade: CompletedWalletTrade): string {
  if (trade.pnlPercent === null) return "P&L unavailable";
  const rounded = Math.round(trade.pnlPercent * 10) / 10;
  const value = Number.isInteger(rounded)
    ? rounded.toFixed(0)
    : rounded.toFixed(1);
  const signed = rounded > 0 ? `+${value}` : value;
  return `${signed}%${trade.pnlCurrency ? ` ${trade.pnlCurrency}` : ""}`;
}

function describeTrade(trade: CompletedWalletTrade): string {
  return `sold after ${formatDuration(trade.durationSeconds)}, ${formatPnl(trade)}`;
}

export function scoreWallet(
  swaps: readonly WalletSwapEvent[],
  nowSeconds = Math.floor(Date.now() / 1000),
): WalletScore {
  const trades = getCompletedTrades(swaps);
  const recentTrades = trades.filter(
    (trade) =>
      trade.soldAt >= nowSeconds - NINETY_DAYS && trade.soldAt <= nowSeconds,
  );
  const lowActivity = recentTrades.length < MINIMUM_RECENT_TRADES;
  const activityNote = lowActivity
    ? `Low activity: ${recentTrades.length} completed trade${recentTrades.length === 1 ? "" : "s"} in the last 90 days (5 needed for regular activity). `
    : "";

  if (trades.length === 0) {
    return {
      flag: "unknown",
      reason:
        `${activityNote || ""}No completed buy-and-sell swap pair is available to measure holding time.`.trim(),
      lowActivity,
      completedTrades90d: recentTrades.length,
      trades,
    };
  }

  const redTrade =
    trades.find((trade) => trade.durationSeconds < THREE_HOURS) ??
    trades
      .filter(
        (trade) =>
          trade.durationSeconds < TWENTY_FOUR_HOURS &&
          trade.pnlPercent !== null &&
          trade.pnlPercent < RED_PNL_THRESHOLD,
      )
      .sort(
        (left, right) => (left.pnlPercent ?? 0) - (right.pnlPercent ?? 0),
      )[0];

  if (redTrade) {
    return {
      flag: "red",
      reason: `${activityNote}Quick-risk trade: ${describeTrade(redTrade)}.`,
      lowActivity,
      completedTrades90d: recentTrades.length,
      trades,
    };
  }

  const consistentlyProfitableLongHolds = trades.every(
    (trade) =>
      trade.durationSeconds > THREE_DAYS &&
      trade.pnlPercent !== null &&
      trade.pnlPercent > 0,
  );
  if (consistentlyProfitableLongHolds) {
    const representative = [...trades].sort(
      (left, right) => right.durationSeconds - left.durationSeconds,
    )[0];
    return {
      flag: "green",
      reason: `${activityNote}Long profitable hold: ${describeTrade(representative)}.`,
      lowActivity,
      completedTrades90d: recentTrades.length,
      trades,
    };
  }

  const representative = [...trades].sort(
    (left, right) => left.durationSeconds - right.durationSeconds,
  )[0];
  return {
    flag: "yellow",
    reason: `${activityNote}Typical completed hold: ${describeTrade(representative)}.`,
    lowActivity,
    completedTrades90d: recentTrades.length,
    trades,
  };
}

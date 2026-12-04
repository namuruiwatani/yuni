"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WatchlistAddButton } from "@/components/watchlist-add-button";
import { DEFAULT_CHAIN, SUPPORTED_CHAINS, type ChainId } from "@/lib/chains";
import {
  DEFAULT_TOKEN_ANALYSIS_WINDOW,
  TOKEN_ANALYSIS_WINDOWS,
  type TokenAnalysisWindow,
} from "@/lib/discovery";
import type {
  CompletedWalletTrade,
  WalletFlag,
  TokenTradeEvent,
} from "@/types";

type AnalyzeType = "token" | "wallet";
export type DashboardInitialRequest = {
  address: string;
  type: AnalyzeType;
  chain: ChainId;
  window?: TokenAnalysisWindow;
};

type WalletResult = {
  walletAddress: string;
  history: TokenTradeEvent[];
  flag: WalletFlag;
  reason: string;
  lowActivity: boolean;
  completedTrades90d: number;
  trades: CompletedWalletTrade[];
  historySource: string;
  historyType: "dex-swaps" | "transfer-fallback";
};

type TokenResponse = {
  type: "token";
  chain: ChainId;
  tokenAddress: string;
  window: TokenAnalysisWindow;
  hours: number;
  buyers: WalletResult[];
  nextCursor: string | null;
  totalBuyersFound: number;
  limitReached: boolean;
  discoveryCapped: boolean;
  scannedTradeRows: number;
};

type WalletResponse = WalletResult & { type: "wallet"; chain: ChainId };
type AnalyzeResponse = TokenResponse | WalletResponse;

const flagStyles: Record<WalletFlag, string> = {
  green: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  yellow: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  red: "border-rose-400/20 bg-rose-400/10 text-rose-300",
  unknown: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

const flagLabels: Record<WalletFlag, string> = {
  green: "Green",
  yellow: "Yellow",
  red: "Red",
  unknown: "Unrated",
};

function FlagBadge({ flag }: { flag: WalletFlag }) {
  return (
    <Badge className={`gap-1.5 ${flagStyles[flag]}`}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {flagLabels[flag]}
    </Badge>
  );
}

function shorten(value: string, start = 6, end = 4) {
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

function formatDate(timestamp: number | undefined) {
  if (timestamp === undefined || !Number.isFinite(timestamp))
    return "No activity";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp * 1000));
}

function formatHoldDuration(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatPnlPercent(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "P&L unavailable";
  const rounded = Math.round(value * 10) / 10;
  const formatted = Number.isInteger(rounded)
    ? rounded.toFixed(0)
    : rounded.toFixed(1);
  return `${rounded > 0 ? "+" : ""}${formatted}%`;
}

function walletMetrics(buyer: WalletResult) {
  const holding = buyer.trades.length
    ? buyer.trades.reduce((sum, trade) => sum + trade.durationSeconds, 0) /
      buyer.trades.length
    : null;
  const pricedTrades = buyer.trades.filter(
    (trade) => trade.pnlPercent !== null && Number.isFinite(trade.pnlPercent),
  );
  const pnl = pricedTrades.length
    ? pricedTrades.reduce((sum, trade) => sum + (trade.pnlPercent ?? 0), 0) /
      pricedTrades.length
    : null;
  return { holding, pnl };
}

function tokenRiskSummary(buyers: WalletResult[]): WalletFlag {
  if (buyers.some((buyer) => buyer.flag === "red")) return "red";
  if (buyers.some((buyer) => buyer.flag === "yellow")) return "yellow";
  if (buyers.some((buyer) => buyer.flag === "green")) return "green";
  return "unknown";
}

function resultAddress(result: AnalyzeResponse) {
  return result.type === "token" ? result.tokenAddress : result.walletAddress;
}

function csvEscape(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

function ResultActions({ result }: { result: AnalyzeResponse }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">(
    "idle",
  );
  const address = resultAddress(result);

  function download(filename: string, content: string, type: string) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    const wallets = result.type === "token" ? result.buyers : [result];
    const rows = [
      ["address", "flag", "reason", "holding", "pnl", "txCount"],
      ...wallets.map((wallet) => {
        const metrics = walletMetrics(wallet);
        return [
          wallet.walletAddress,
          wallet.flag,
          wallet.reason,
          metrics.holding === null ? "" : formatHoldDuration(metrics.holding),
          metrics.pnl === null ? "" : formatPnlPercent(metrics.pnl),
          String(wallet.completedTrades90d),
        ];
      }),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
    download(
      `${result.type}-${result.chain}-${address}.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
  }

  function exportJson() {
    download(
      `${result.type}-${result.chain}-${address}.json`,
      JSON.stringify(result, null, 2),
      "application/json;charset=utf-8",
    );
  }

  async function copyLink() {
    const shareUrl = new URL("/analyze", window.location.origin);
    shareUrl.searchParams.set("address", address);
    shareUrl.searchParams.set("type", result.type);
    shareUrl.searchParams.set("chain", result.chain);
    if (result.type === "token") {
      shareUrl.searchParams.set("window", result.window);
    }
    try {
      await navigator.clipboard.writeText(shareUrl.toString());
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    window.setTimeout(() => setCopyState("idle"), 2200);
  }

  return (
    <div className="mt-8 flex flex-wrap items-center justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={exportCsv}>
        Export CSV
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={exportJson}>
        Export JSON
      </Button>
      <Button type="button" size="sm" onClick={() => void copyLink()}>
        {copyState === "copied" ? "Link copied" : "Copy link"}
      </Button>
      {copyState === "error" && (
        <span role="status" className="w-full text-right text-xs text-rose-300">
          Could not copy the link. Check clipboard permissions.
        </span>
      )}
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground hover:text-foreground"
      aria-label={copied ? "Address copied" : "Copy address"}
      title={copied ? "Copied" : "Copy address"}
      onClick={(event) => {
        event.stopPropagation();
        void copy();
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function MiniTradeChart({ history }: { history: TokenTradeEvent[] }) {
  const hasPrices = history.some((event) => Number(event.priceUsd) > 0);
  const metric = hasPrices ? "priceUsd" : "amount";
  const data = useMemo(
    () =>
      [...history]
        .filter((event) => {
          const value = Number(event[metric]);
          return Number.isFinite(value) && value > 0;
        })
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-10)
        .map((event) => ({
          ...event,
          value: Number(event[metric]),
        })),
    [history, metric],
  );

  if (!data.length) {
    return (
      <div className="flex h-28 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
        No {hasPrices ? "priced" : "sized"} swap data available to chart
      </div>
    );
  }

  return (
    <div className="h-52 w-full rounded-lg border border-border bg-background/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-foreground">
            Recent token swaps
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            Y-axis: {hasPrices ? "price (USD)" : "token amount"}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <i className="size-1.5 rounded-full bg-emerald-400" />
            Buy
          </span>
          <span className="flex items-center gap-1.5">
            <i className="size-1.5 rounded-full bg-rose-400" />
            Sell
          </span>
        </div>
      </div>
      <ResponsiveContainer width="100%" height="76%">
        <ScatterChart margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="hsl(220 13% 18%)" strokeDasharray="3 3" />
          <XAxis
            dataKey="timestamp"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(value) =>
              new Intl.DateTimeFormat("en", {
                month: "short",
                day: "numeric",
              }).format(new Date(Number(value) * 1000))
            }
            tick={{ fill: "hsl(215 11% 62%)", fontSize: 10 }}
            axisLine={false}
            tickLine={false}
            name="Time"
          />
          <YAxis
            dataKey="value"
            type="number"
            domain={["auto", "auto"]}
            tickFormatter={(value) =>
              hasPrices
                ? `$${Number(value).toPrecision(2)}`
                : Number(value).toPrecision(2)
            }
            width={hasPrices ? 52 : 42}
            tick={{ fill: "hsl(215 11% 62%)", fontSize: 10 }}
            axisLine={false}
            tickLine={false}
            name={hasPrices ? "Price (USD)" : "Token amount"}
          />
          <Tooltip
            contentStyle={{
              background: "hsl(224 17% 9%)",
              border: "1px solid hsl(220 13% 18%)",
              borderRadius: 8,
              fontSize: 12,
            }}
            labelFormatter={(_, payload) =>
              payload?.[0] ? formatDate(payload[0].payload.timestamp) : "Swap"
            }
            formatter={(value, _name, item) => [
              `${hasPrices ? "$" : ""}${Number(value).toPrecision(5)}${hasPrices ? " USD" : ""}`,
              item.payload.side === "buy" ? "Buy" : "Sell",
            ]}
          />
          <Scatter
            name="Buy"
            data={data.filter((event) => event.side === "buy")}
            fill="hsl(157 68% 43%)"
            shape="circle"
          />
          <Scatter
            name="Sell"
            data={data.filter((event) => event.side === "sell")}
            fill="hsl(350 82% 63%)"
            shape="diamond"
          />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

function LoadingState({ type }: { type: AnalyzeType }) {
  return (
    <section className="mt-8 animate-pulse rounded-xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <div className="h-4 w-40 rounded bg-muted" />
        <div className="mt-2 h-3 w-64 rounded bg-muted" />
      </div>
      {type === "token" ? (
        <div className="space-y-4 p-5">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="grid grid-cols-4 gap-4">
              <div className="h-4 w-32 rounded bg-muted" />
              <div className="h-5 w-16 rounded-full bg-muted" />
              <div className="h-4 w-40 rounded bg-muted" />
              <div className="h-4 w-28 rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4 p-5">
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-5 w-full rounded bg-muted" />
          <div className="h-5 w-4/5 rounded bg-muted" />
        </div>
      )}
    </section>
  );
}

function TokenPagination({
  data,
  loading,
  error,
  onLoadMore,
}: {
  data: TokenResponse;
  loading: boolean;
  error: string;
  onLoadMore: () => void;
}) {
  return (
    <div className="space-y-3 border-t border-border px-5 py-4">
      {data.limitReached && (
        <p
          role="status"
          className="rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs leading-relaxed text-amber-100"
        >
          The 60-wallet analysis cap has been reached. Additional discovered
          buyers, if any, were not analyzed.
        </p>
      )}
      {data.discoveryCapped && (
        <p
          role="status"
          className="rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs leading-relaxed text-amber-100"
        >
          Discovery scanned {data.scannedTradeRows.toLocaleString()} trade rows
          and reached its safety cap. This result may omit additional buyers.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
      {data.nextCursor && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={onLoadMore}
          >
            {loading ? <SpinnerIcon /> : null}
            {loading ? "Loading wallets" : "Load more wallets"}
          </Button>
        </div>
      )}
    </div>
  );
}

function TokenResults({
  data,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: {
  data: TokenResponse;
  loadingMore: boolean;
  loadMoreError: string;
  onLoadMore: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<"flag" | "holding" | "pnl">("flag");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [redOnly, setRedOnly] = useState(false);
  const buyers = useMemo(() => {
    const flagOrder: Record<WalletFlag, number> = {
      red: 0,
      yellow: 1,
      green: 2,
      unknown: 3,
    };
    return data.buyers
      .filter((buyer) => !redOnly || buyer.flag === "red")
      .slice()
      .sort((left, right) => {
        let comparison = 0;
        if (sortKey === "flag") {
          comparison = flagOrder[left.flag] - flagOrder[right.flag];
        } else {
          const leftValue = walletMetrics(left)[sortKey];
          const rightValue = walletMetrics(right)[sortKey];
          if (leftValue === null || rightValue === null) {
            if (leftValue === null && rightValue !== null) return 1;
            if (leftValue !== null && rightValue === null) return -1;
          }
          comparison =
            leftValue === null
              ? rightValue === null
                ? 0
                : 1
              : rightValue === null
                ? -1
                : leftValue - rightValue;
        }
        return (
          (sortDirection === "asc" ? comparison : -comparison) ||
          latestActivity(right.history) - latestActivity(left.history)
        );
      });
  }, [data.buyers, redOnly, sortDirection, sortKey]);

  function toggleSort(key: "flag" | "holding" | "pnl") {
    if (sortKey === key) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection(key === "flag" ? "asc" : "desc");
    }
  }

  if (data.buyers.length === 0) {
    return (
      <div>
        <EmptyState
          title="No recent buyers found"
          detail={`No wallets bought this token in the last ${TOKEN_ANALYSIS_WINDOWS[data.window].label}.`}
        />
        <div className="mt-4 flex justify-center">
          <WatchlistAddButton
            type="token"
            address={data.tokenAddress}
            chain={data.chain}
            flag="unknown"
          />
        </div>
        <div className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <TokenPagination
            data={data}
            loading={loadingMore}
            error={loadMoreError}
            onLoadMore={onLoadMore}
          />
        </div>
      </div>
    );
  }

  if (buyers.length === 0) {
    return (
      <div className="mt-8 rounded-xl border border-dashed border-border bg-card/60 px-6 py-12 text-center">
        <h2 className="text-sm font-semibold">No red wallets in this result</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Turn off the red-only filter to see all {data.buyers.length} recent
          buyers.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => setRedOnly(false)}
        >
          Show all buyers
        </Button>
        <TokenPagination
          data={data}
          loading={loadingMore}
          error={loadMoreError}
          onLoadMore={onLoadMore}
        />
      </div>
    );
  }

  return (
    <section className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold">Recent buyers</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Showing {data.buyers.length} of {data.totalBuyersFound} discovered
            buyers from the last {TOKEN_ANALYSIS_WINDOWS[data.window].label}
            {redOnly ? ` · ${buyers.length} red` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <WatchlistAddButton
            type="token"
            address={data.tokenAddress}
            chain={data.chain}
            flag={tokenRiskSummary(data.buyers)}
          />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={redOnly}
              onChange={(event) => setRedOnly(event.target.checked)}
              className="size-3.5 accent-rose-400"
            />
            Red only
          </label>
          <Badge variant="outline" className="font-mono text-muted-foreground">
            {shorten(data.tokenAddress, 8, 6)}
          </Badge>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] border-collapse text-left">
          <thead>
            <tr className="border-b border-border text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="px-5 py-3 font-medium">Address</th>
              <th
                className="px-4 py-3 font-medium"
                aria-sort={
                  sortKey === "flag"
                    ? sortDirection === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button type="button" onClick={() => toggleSort("flag")}>
                  Flag
                  {sortKey === "flag"
                    ? sortDirection === "asc"
                      ? " ↑"
                      : " ↓"
                    : " ↕"}
                </button>
              </th>
              <th
                className="px-4 py-3 font-medium"
                aria-sort={
                  sortKey === "holding"
                    ? sortDirection === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button type="button" onClick={() => toggleSort("holding")}>
                  Avg. holding
                  {sortKey === "holding"
                    ? sortDirection === "asc"
                      ? " ↑"
                      : " ↓"
                    : " ↕"}
                </button>
              </th>
              <th
                className="px-4 py-3 font-medium"
                aria-sort={
                  sortKey === "pnl"
                    ? sortDirection === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button type="button" onClick={() => toggleSort("pnl")}>
                  Avg. P&amp;L
                  {sortKey === "pnl"
                    ? sortDirection === "asc"
                      ? " ↑"
                      : " ↓"
                    : " ↕"}
                </button>
              </th>
              <th className="px-4 py-3 font-medium">Reason</th>
              <th className="px-5 py-3 font-medium">Last activity</th>
            </tr>
          </thead>
          <tbody>
            {buyers.map((buyer) => {
              const isOpen = expanded === buyer.walletAddress;
              const activity = latestActivity(buyer.history);
              return (
                <FragmentRow
                  key={buyer.walletAddress}
                  buyer={buyer}
                  expanded={isOpen}
                  activity={activity}
                  metrics={walletMetrics(buyer)}
                  tokenAddress={data.tokenAddress}
                  onToggle={() =>
                    setExpanded(isOpen ? null : buyer.walletAddress)
                  }
                />
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="border-t border-border px-5 py-3 text-[11px] leading-relaxed text-muted-foreground">
        DEX swaps are matched from Bitquery data. Wallets without returned swaps
        use an explicitly marked ERC-20 transfer fallback.
      </div>
      <TokenPagination
        data={data}
        loading={loadingMore}
        error={loadMoreError}
        onLoadMore={onLoadMore}
      />
    </section>
  );
}

function FragmentRow({
  buyer,
  expanded,
  activity,
  metrics,
  tokenAddress,
  onToggle,
}: {
  buyer: WalletResult;
  expanded: boolean;
  activity: number;
  metrics: ReturnType<typeof walletMetrics>;
  tokenAddress: string;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        className="cursor-pointer border-b border-border/70 transition-colors hover:bg-accent/50"
        aria-expanded={expanded}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggle();
          }
        }}
        tabIndex={0}
        role="button"
        aria-label={`${buyer.walletAddress}, ${flagLabels[buyer.flag]} flag. Expand wallet details`}
      >
        <td className="px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-foreground">
              {shorten(buyer.walletAddress)}
            </span>
            <CopyButton value={buyer.walletAddress} />
          </div>
        </td>
        <td className="px-4 py-4">
          <div className="flex flex-col items-start gap-1.5">
            <FlagBadge flag={buyer.flag} />
            {buyer.lowActivity && (
              <Badge variant="outline" className="text-[10px] text-amber-200">
                Low activity · {buyer.completedTrades90d}/5
              </Badge>
            )}
          </div>
        </td>
        <td className="px-4 py-4 text-xs text-muted-foreground">
          {metrics.holding === null ? "—" : formatHoldDuration(metrics.holding)}
        </td>
        <td className="px-4 py-4 text-xs text-muted-foreground">
          {formatPnlPercent(metrics.pnl)}
        </td>
        <td
          className="max-w-[280px] truncate px-4 py-4 text-xs text-muted-foreground"
          title={buyer.reason}
        >
          {buyer.reason}
        </td>
        <td className="px-5 py-4 text-xs text-muted-foreground">
          {formatDate(activity || undefined)}
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-border bg-background/50">
          <td colSpan={6} className="space-y-4 px-5 py-4">
            <MiniTradeChart
              history={buyer.history.filter(
                (event) =>
                  event.tokenAddress.toLowerCase() ===
                  tokenAddress.toLowerCase(),
              )}
            />
            <details className="rounded-lg border border-border bg-card/70">
              <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium hover:bg-accent/40">
                Why this flag?
              </summary>
              <div className="grid gap-3 border-t border-border px-3 py-3 sm:grid-cols-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Flag rationale
                  </p>
                  <p className="mt-1 text-xs leading-relaxed">{buyer.reason}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Average completed holding
                  </p>
                  <p className="mt-1 text-xs">
                    {metrics.holding === null
                      ? "No completed trades"
                      : formatHoldDuration(metrics.holding)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    90-day activity / average P&amp;L
                  </p>
                  <p className="mt-1 text-xs">
                    {buyer.completedTrades90d} completed trades ·{" "}
                    {formatPnlPercent(metrics.pnl)}
                  </p>
                </div>
              </div>
            </details>
            {buyer.trades.length > 0 && (
              <div className="mt-3 divide-y divide-border rounded-lg border border-border">
                {buyer.trades
                  .slice()
                  .sort((left, right) => right.soldAt - left.soldAt)
                  .slice(0, 5)
                  .map((trade) => (
                    <div
                      key={`${trade.tokenAddress}:${trade.boughtAt}:${trade.soldAt}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                    >
                      <span className="text-muted-foreground">
                        {trade.symbol ?? shorten(trade.tokenAddress, 8, 6)} ·
                        held {formatHoldDuration(trade.durationSeconds)}
                      </span>
                      <span
                        className={
                          trade.pnlPercent === null
                            ? "text-muted-foreground"
                            : trade.pnlPercent >= 0
                              ? "text-emerald-300"
                              : "text-rose-300"
                        }
                      >
                        {formatPnlPercent(trade.pnlPercent)}
                        {trade.pnlCurrency ? ` ${trade.pnlCurrency}` : ""}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function WalletResults({ data }: { data: WalletResponse }) {
  const tokens = useMemo(() => {
    const latestByToken = new Map<string, TokenTradeEvent>();
    for (const event of data.history) {
      const key = event.tokenAddress.toLowerCase();
      const previous = latestByToken.get(key);
      if (!previous || event.timestamp > previous.timestamp)
        latestByToken.set(key, event);
    }
    return [...latestByToken.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 10);
  }, [data.history]);
  const recentTrades = useMemo(
    () =>
      [...data.trades]
        .sort((left, right) => right.soldAt - left.soldAt)
        .slice(0, 10),
    [data.trades],
  );

  return (
    <section className="mt-8 space-y-5">
      <div className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
              Wallet assessment
            </p>
            <div className="mt-3 flex items-center gap-3">
              <FlagBadge flag={data.flag} />
              <span className="font-mono text-xs text-muted-foreground">
                {shorten(data.walletAddress, 8, 6)}
              </span>
              <CopyButton value={data.walletAddress} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{data.completedTrades90d} completed trades in 90 days</span>
              {data.lowActivity && (
                <Badge variant="outline" className="text-amber-200">
                  Low activity · fewer than 5
                </Badge>
              )}
            </div>
          </div>
          <div className="flex flex-col items-start gap-3 sm:items-end">
            <p className="max-w-lg text-sm leading-relaxed text-foreground/85">
              {data.reason}
            </p>
            <WatchlistAddButton
              type="wallet"
              address={data.walletAddress}
              chain={data.chain}
              flag={data.flag}
            />
          </div>
        </div>
        <p className="mt-5 border-t border-border pt-4 text-[11px] leading-relaxed text-muted-foreground">
          {data.historySource}
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="text-sm font-semibold">
            Completed trades and P&amp;L
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            FIFO-matched buy and sell pairs, up to the latest 10
          </p>
        </div>
        {recentTrades.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-muted-foreground">
            No completed buy/sell pairs are available.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {recentTrades.map((trade) => (
              <li
                key={`${trade.tokenAddress}:${trade.boughtAt}:${trade.soldAt}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
              >
                <div>
                  <p className="text-xs font-medium">
                    {trade.symbol ?? shorten(trade.tokenAddress, 8, 6)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Held {formatHoldDuration(trade.durationSeconds)}
                  </p>
                </div>
                <div className="text-right">
                  <p
                    className={`text-xs font-medium ${trade.pnlPercent === null ? "text-muted-foreground" : trade.pnlPercent >= 0 ? "text-emerald-300" : "text-rose-300"}`}
                  >
                    {formatPnlPercent(trade.pnlPercent)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {trade.pnlCurrency ?? "no comparable price"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="text-sm font-semibold">Recent tokens</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Latest token swap activity grouped by token contract
          </p>
        </div>
        {tokens.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm font-medium">No token history found</p>
            <p className="mt-1 text-xs text-muted-foreground">
              No token swap or transfer history was returned by the selected
              data providers for this wallet.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {tokens.map((event) => (
              <li
                key={event.tokenAddress}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs">
                    {shorten(event.tokenAddress, 8, 6)}
                  </span>
                  <CopyButton value={event.tokenAddress} />
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <Badge
                    variant="outline"
                    className={
                      event.side === "buy"
                        ? "border-emerald-400/20 text-emerald-300"
                        : "border-rose-400/20 text-rose-300"
                    }
                  >
                    {event.side === "buy" ? "Buy" : "Sell"}
                  </Badge>
                  <time>{formatDate(event.timestamp)}</time>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-border px-5 py-3 text-[11px] leading-relaxed text-muted-foreground">
          {data.historyType === "transfer-fallback"
            ? "Fallback history is based on transfer direction and does not prove a buy or sell."
            : "Activity is based on indexed Bitquery DEX swaps; some protocols or events may be missing."}
        </div>
      </div>
    </section>
  );
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="mt-8 rounded-xl border border-dashed border-border bg-card/60 px-6 py-14 text-center">
      <div className="mx-auto flex size-10 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
        <SearchIcon />
      </div>
      <h2 className="mt-4 text-sm font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
        {detail}
      </p>
    </div>
  );
}

function latestActivity(history: TokenTradeEvent[]) {
  return history.reduce(
    (latest, event) => Math.max(latest, event.timestamp),
    0,
  );
}

export function Dashboard({
  initialRequest,
}: {
  initialRequest?: DashboardInitialRequest;
} = {}) {
  const [mode, setMode] = useState<AnalyzeType>("token");
  const [chain, setChain] = useState<ChainId>(DEFAULT_CHAIN);
  const [discoveryWindow, setDiscoveryWindow] = useState<TokenAnalysisWindow>(
    DEFAULT_TOKEN_ANALYSIS_WINDOW,
  );
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const autoStarted = useRef(false);

  const runAnalysis = useCallback(async (request: DashboardInitialRequest) => {
    const analysisRequest =
      request.type === "token"
        ? {
            ...request,
            window: request.window ?? DEFAULT_TOKEN_ANALYSIS_WINDOW,
          }
        : request;
    setMode(request.type);
    setChain(request.chain);
    if (analysisRequest.type === "token")
      setDiscoveryWindow(
        analysisRequest.window ?? DEFAULT_TOKEN_ANALYSIS_WINDOW,
      );
    setAddress(request.address);
    setLoading(true);
    setError("");
    setLoadMoreError("");
    setResult(null);
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(analysisRequest),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          payload.error || "The analysis request could not be completed.",
        );
      setResult(payload as AnalyzeResponse);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to reach the analysis service. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialRequest || autoStarted.current) return;
    autoStarted.current = true;
    void runAnalysis(initialRequest);
  }, [initialRequest, runAnalysis]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAnalysis({
      address: address.trim(),
      type: mode,
      chain,
      ...(mode === "token" ? { window: discoveryWindow } : {}),
    });
  }

  async function loadMoreWallets() {
    if (result?.type !== "token" || !result.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError("");
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: result.tokenAddress,
          type: "token",
          chain: result.chain,
          window: result.window,
          cursor: result.nextCursor,
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Could not load more wallets.");
      const page = payload as TokenResponse;
      setResult((current) => {
        if (
          current?.type !== "token" ||
          current.tokenAddress !== page.tokenAddress ||
          current.window !== page.window
        ) {
          return current;
        }
        const knownAddresses = new Set(
          current.buyers.map((buyer) => buyer.walletAddress.toLowerCase()),
        );
        return {
          ...current,
          buyers: [
            ...current.buyers,
            ...page.buyers.filter(
              (buyer) => !knownAddresses.has(buyer.walletAddress.toLowerCase()),
            ),
          ],
          nextCursor: page.nextCursor,
          totalBuyersFound: page.totalBuyersFound,
          limitReached: page.limitReached,
          discoveryCapped: page.discoveryCapped,
          scannedTradeRows: page.scannedTradeRows,
        };
      });
    } catch (caught) {
      setLoadMoreError(
        caught instanceof Error
          ? caught.message
          : "Unable to load more wallets. Please try again.",
      );
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <main className="min-h-screen px-4 pb-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <header className="flex h-16 items-center justify-between border-b border-border/80">
          <Link
            href="#top"
            className="flex items-center gap-2.5"
            aria-label="YUNI home"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
              Y
            </span>
            <span className="text-sm font-semibold tracking-wide">YUNI</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/watchlist"
              className="text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Watchlist
            </Link>
            <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              {SUPPORTED_CHAINS[chain].label}
            </div>
          </div>
        </header>

        <section
          id="top"
          className="mx-auto max-w-3xl pb-5 pt-14 text-center sm:pt-20"
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary">
            On-chain wallet analytics
          </p>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
            Follow the wallets behind a token
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Review recent token buyers and see how their past DEX swap activity
            measures up.
          </p>
        </section>

        <section className="mx-auto max-w-3xl rounded-xl border border-border bg-card p-4 shadow-2xl shadow-black/10 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex w-fit rounded-lg border border-border bg-background p-1"
              role="tablist"
              aria-label="Analysis type"
            >
              {(["token", "wallet"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => setMode(item)}
                  className={`rounded-md px-4 py-2 text-xs font-medium capitalize transition-colors ${mode === item ? "bg-accent text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {item}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Network
              <select
                value={chain}
                onChange={(event) => setChain(event.target.value as ChainId)}
                className="h-9 rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
              >
                {Object.entries(SUPPORTED_CHAINS).map(([id, config]) => (
                  <option key={id} value={id}>
                    {config.label}
                  </option>
                ))}
              </select>
            </label>
            {mode === "token" && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Buyer window
                <select
                  value={discoveryWindow}
                  onChange={(event) =>
                    setDiscoveryWindow(
                      event.target.value as TokenAnalysisWindow,
                    )
                  }
                  className="h-9 rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                >
                  {Object.entries(TOKEN_ANALYSIS_WINDOWS).map(
                    ([windowKey, config]) => (
                      <option key={windowKey} value={windowKey}>
                        {config.label}
                      </option>
                    ),
                  )}
                </select>
              </label>
            )}
          </div>
          <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
            <label htmlFor="address" className="sr-only">
              {mode === "token" ? "Token contract address" : "Wallet address"}
            </label>
            <Input
              id="address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={
                mode === "token"
                  ? "Token contract · 0x…"
                  : "Wallet address · 0x…"
              }
              autoComplete="off"
              spellCheck={false}
              aria-invalid={Boolean(error)}
              className="h-11 flex-1 border-border bg-background font-mono text-xs placeholder:font-sans placeholder:text-muted-foreground/70"
            />
            <Button
              type="submit"
              disabled={loading || !address.trim()}
              className="h-11 min-w-32"
            >
              {loading ? <SpinnerIcon /> : <SearchIcon />}
              {loading ? "Analyzing" : "Analyze"}
            </Button>
          </form>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Paste a {SUPPORTED_CHAINS[chain].label}{" "}
            {mode === "token" ? "token contract" : "wallet"} address. Analysis
            may take a few seconds.
          </p>
        </section>

        {loading && <LoadingState type={mode} />}
        {!loading && error && (
          <div
            role="alert"
            className="mt-8 flex items-start gap-3 rounded-xl border border-rose-400/20 bg-rose-400/5 p-4"
          >
            <span className="mt-0.5 text-rose-300">
              <AlertIcon />
            </span>
            <div>
              <h2 className="text-sm font-medium text-rose-200">
                Couldn’t complete the analysis
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-rose-100/70">
                {error}
              </p>
            </div>
          </div>
        )}
        {!loading && result && <ResultActions result={result} />}
        {!loading && result?.type === "token" && (
          <TokenResults
            data={result}
            loadingMore={loadingMore}
            loadMoreError={loadMoreError}
            onLoadMore={() => void loadMoreWallets()}
          />
        )}
        {!loading && result?.type === "wallet" && (
          <WalletResults data={result} />
        )}

        <footer className="mx-auto mt-14 max-w-3xl border-t border-border/70 pt-5 text-center text-[11px] leading-relaxed text-muted-foreground">
          Wallet flags are heuristic signals based on indexed DEX swaps where
          available, with an ERC-20 transfer fallback, not financial advice.
        </footer>
      </div>
    </main>
  );
}

function CopyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="m5 12 4 4L19 6" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg
      className="animate-spin"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeOpacity=".25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5m0 3h.01" />
    </svg>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWatchlist, type WatchlistItem } from "@/hooks/use-watchlist";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import type { WalletFlag } from "@/types";

type SortMode = "newest" | "oldest" | "flag";
type CurrentActivity =
  | { kind: "wallet"; completedTrades90d: number }
  | {
      kind: "token";
      analyzedBuyers: number;
      flags: Record<WalletFlag, number>;
    };

interface CurrentAnalysis {
  flag: WalletFlag;
  activity: CurrentActivity;
}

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

function itemKey(item: WatchlistItem) {
  return `${item.type}:${item.chain}:${item.address.toLowerCase()}`;
}

function summarizeTokenFlag(buyers: unknown): WalletFlag {
  if (!Array.isArray(buyers) || buyers.length === 0) return "unknown";
  const flags = buyers
    .map((buyer) => (buyer as { flag?: WalletFlag }).flag)
    .filter((flag): flag is WalletFlag => Boolean(flag));
  if (flags.includes("red")) return "red";
  if (flags.includes("yellow")) return "yellow";
  if (flags.includes("green")) return "green";
  return "unknown";
}

async function fetchCurrentAnalysis(
  item: WatchlistItem,
): Promise<CurrentAnalysis> {
  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      address: item.address,
      type: item.type,
      chain: item.chain,
    }),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The analysis service returned an unreadable response.");
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String(payload.error)
        : "The analysis request could not be completed.";
    throw new Error(message);
  }

  if (!payload || typeof payload !== "object") {
    throw new Error("The analysis service returned an invalid response.");
  }
  const result = payload as {
    type?: string;
    flag?: WalletFlag;
    completedTrades90d?: number;
    buyers?: unknown;
  };
  if (item.type === "wallet") {
    if (!result.flag) throw new Error("No wallet flag was returned.");
    return {
      flag: result.flag,
      activity: {
        kind: "wallet",
        completedTrades90d:
          typeof result.completedTrades90d === "number"
            ? result.completedTrades90d
            : 0,
      },
    };
  }
  const buyerRows = Array.isArray(result.buyers) ? result.buyers : [];
  const flags: Record<WalletFlag, number> = {
    red: 0,
    yellow: 0,
    green: 0,
    unknown: 0,
  };
  for (const buyer of buyerRows) {
    const flag = (buyer as { flag?: WalletFlag }).flag;
    if (flag && flag in flags) flags[flag] += 1;
  }
  return {
    flag: summarizeTokenFlag(buyerRows),
    activity: { kind: "token", analyzedBuyers: buyerRows.length, flags },
  };
}

function FlagBadge({ flag }: { flag: WalletFlag }) {
  return <Badge className={flagStyles[flag]}>{flagLabels[flag]}</Badge>;
}

function formatDate(timestamp: number | undefined) {
  if (!timestamp) return "Not checked yet";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function shorten(address: string) {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

export function WatchlistPage() {
  const { items, ready, removeItem, updateItem } = useWatchlist();
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [refreshing, setRefreshing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [currentFlags, setCurrentFlags] = useState<Record<string, WalletFlag>>(
    {},
  );
  const [currentActivity, setCurrentActivity] = useState<
    Record<string, CurrentActivity>
  >({});
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const initialRefreshStarted = useRef(false);
  const refreshLock = useRef(false);

  const refreshItems = useCallback(
    async (targets: WatchlistItem[]) => {
      if (refreshLock.current || targets.length === 0) return;
      refreshLock.current = true;
      setRefreshing(true);
      setProgress({ done: 0, total: targets.length });
      setErrors({});

      let completed = 0;
      try {
        for (let index = 0; index < targets.length; index += 10) {
          const batch = targets.slice(index, index + 10);
          await Promise.all(
            batch.map(async (item) => {
              const key = itemKey(item);
              try {
                const analysis = await fetchCurrentAnalysis(item);
                setCurrentFlags((current) => ({
                  ...current,
                  [key]: analysis.flag,
                }));
                setCurrentActivity((current) => ({
                  ...current,
                  [key]: analysis.activity,
                }));
                setChanged((current) => ({
                  ...current,
                  [key]:
                    item.lastFlag !== undefined &&
                    item.lastFlag !== analysis.flag,
                }));
                updateItem(item, {
                  lastFlag: analysis.flag,
                  lastCheckedAt: Date.now(),
                });
                setErrors((current) => {
                  const next = { ...current };
                  delete next[key];
                  return next;
                });
              } catch (error) {
                setErrors((current) => ({
                  ...current,
                  [key]:
                    error instanceof Error
                      ? error.message
                      : "Could not refresh this address.",
                }));
              } finally {
                completed += 1;
                setProgress({ done: completed, total: targets.length });
              }
            }),
          );
        }
      } finally {
        refreshLock.current = false;
        setRefreshing(false);
      }
    },
    [updateItem],
  );

  useEffect(() => {
    if (!ready || initialRefreshStarted.current) return;
    initialRefreshStarted.current = true;
    if (items.length > 0) void refreshItems(items);
  }, [items, ready, refreshItems]);

  const sortedItems = useMemo(() => {
    const flagOrder: Record<WalletFlag, number> = {
      red: 0,
      yellow: 1,
      green: 2,
      unknown: 3,
    };
    return [...items].sort((left, right) => {
      if (sortMode === "oldest") return left.addedAt - right.addedAt;
      if (sortMode === "flag") {
        const leftFlag =
          currentFlags[itemKey(left)] ?? left.lastFlag ?? "unknown";
        const rightFlag =
          currentFlags[itemKey(right)] ?? right.lastFlag ?? "unknown";
        return (
          flagOrder[leftFlag] - flagOrder[rightFlag] ||
          right.addedAt - left.addedAt
        );
      }
      return right.addedAt - left.addedAt;
    });
  }, [currentFlags, items, sortMode]);

  const activitySummary = useMemo(() => {
    const summary = {
      checkedWallets: 0,
      walletCompletedTrades90d: 0,
      checkedTokens: 0,
      tokenAnalyzedBuyers: 0,
      tokenFlags: { red: 0, yellow: 0, green: 0, unknown: 0 },
    };
    for (const item of items) {
      const activity = currentActivity[itemKey(item)];
      if (!activity) continue;
      if (activity.kind === "wallet") {
        summary.checkedWallets += 1;
        summary.walletCompletedTrades90d += activity.completedTrades90d;
      } else {
        summary.checkedTokens += 1;
        summary.tokenAnalyzedBuyers += activity.analyzedBuyers;
        for (const flag of ["red", "yellow", "green", "unknown"] as const) {
          summary.tokenFlags[flag] += activity.flags[flag];
        }
      }
    }
    return summary;
  }, [currentActivity, items]);

  return (
    <main className="min-h-screen px-4 pb-16 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <header className="flex h-16 items-center justify-between border-b border-border/80">
          <Link
            href="/"
            className="flex items-center gap-2.5"
            aria-label="YUNI home"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">
              Y
            </span>
            <span className="text-sm font-semibold tracking-wide">YUNI</span>
          </Link>
          <Link
            href="/"
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Back to analysis
          </Link>
        </header>

        <section className="mx-auto max-w-3xl pb-8 pt-12">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary">
            Saved addresses
          </p>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">
                Watchlist
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Keep track of wallets and tokens across supported chains.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Sort
                <select
                  value={sortMode}
                  onChange={(event) =>
                    setSortMode(event.target.value as SortMode)
                  }
                  className="h-9 rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="newest">Date added · newest</option>
                  <option value="oldest">Date added · oldest</option>
                  <option value="flag">Flag · highest risk first</option>
                </select>
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!ready || refreshing || items.length === 0}
                onClick={() => void refreshItems(items)}
              >
                {refreshing
                  ? `Refreshing ${progress.done}/${progress.total}`
                  : "Refresh all"}
              </Button>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">
            {refreshing
              ? `Checking saved addresses in batches of up to 10 (${progress.done}/${progress.total}).`
              : `${items.length} saved ${items.length === 1 ? "address" : "addresses"}. Refresh checks at most 10 addresses concurrently.`}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <article className="rounded-lg border border-border bg-card px-4 py-3">
              <h2 className="text-xs font-medium">Wallet activity · 90 days</h2>
              <p className="mt-1 text-lg font-semibold tabular-nums">
                {activitySummary.walletCompletedTrades90d} completed trades
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                From {activitySummary.checkedWallets} checked wallet entries;
                this is activity, not portfolio value or return.
              </p>
            </article>
            <article className="rounded-lg border border-border bg-card px-4 py-3">
              <h2 className="text-xs font-medium">Token buyer signals</h2>
              <p className="mt-1 text-lg font-semibold tabular-nums">
                {activitySummary.tokenAnalyzedBuyers} analyzed buyers
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {activitySummary.tokenFlags.red} red ·{" "}
                {activitySummary.tokenFlags.yellow} yellow ·{" "}
                {activitySummary.tokenFlags.green} green ·{" "}
                {activitySummary.tokenFlags.unknown} unrated across{" "}
                {activitySummary.checkedTokens} checked tokens. Buyers are not
                attributed portfolio positions.
              </p>
            </article>
          </div>
        </section>

        {!ready ? (
          <section
            aria-label="Loading watchlist"
            className="animate-pulse space-y-3"
          >
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="h-24 rounded-xl border border-border bg-card"
              />
            ))}
          </section>
        ) : items.length === 0 ? (
          <section className="rounded-xl border border-dashed border-border bg-card/60 px-6 py-14 text-center">
            <h2 className="text-sm font-semibold">Your watchlist is empty</h2>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
              Analyze a wallet or token, then choose “Add to watchlist” to keep
              it here.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Analyze an address
            </Link>
          </section>
        ) : (
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <ul className="divide-y divide-border">
              {sortedItems.map((item) => {
                const key = itemKey(item);
                const flag = currentFlags[key] ?? item.lastFlag;
                return (
                  <li
                    key={key}
                    className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="capitalize">
                          {item.type}
                        </Badge>
                        <Badge variant="outline">
                          {SUPPORTED_CHAINS[item.chain].label}
                        </Badge>
                        {flag ? (
                          <FlagBadge flag={flag} />
                        ) : (
                          <Badge variant="outline">Not checked</Badge>
                        )}
                        {changed[key] && (
                          <Badge className="border-sky-400/20 bg-sky-400/10 text-sky-200">
                            Changed
                          </Badge>
                        )}
                      </div>
                      <p
                        className="mt-2 truncate font-mono text-xs"
                        title={item.address}
                      >
                        {shorten(item.address)}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Added {formatDate(item.addedAt)} · Last checked{" "}
                        {formatDate(item.lastCheckedAt)}
                      </p>
                      {errors[key] && (
                        <p role="alert" className="mt-2 text-xs text-rose-300">
                          {errors[key]}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={refreshing}
                        onClick={() => void refreshItems([item])}
                      >
                        Check
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => removeItem(item)}
                        aria-label={`Remove ${item.type} ${shorten(item.address)} from watchlist`}
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <p className="mt-5 text-[11px] leading-relaxed text-muted-foreground">
          Token status summarizes buyer flags from the current token analysis:
          red takes precedence, then yellow, green, and unrated. This local
          watchlist is stored only in this browser.
        </p>
      </div>
    </main>
  );
}

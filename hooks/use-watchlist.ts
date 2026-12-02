"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { ChainId } from "@/lib/chains";
import type { WalletFlag } from "@/types";

export interface WatchlistItem {
  type: "wallet" | "token";
  address: string;
  chain: ChainId;
  addedAt: number;
  lastFlag?: WalletFlag;
  lastCheckedAt?: number;
}

interface WatchlistState {
  items: WatchlistItem[];
  ready: boolean;
}

const STORAGE_KEY = "yuni:watchlist:v1";
const VALID_FLAGS = new Set<WalletFlag>(["green", "yellow", "red", "unknown"]);
const VALID_CHAINS = new Set<ChainId>(["ethereum", "base", "arbitrum", "bsc"]);
const SERVER_STATE: WatchlistState = { items: [], ready: false };
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedState: WatchlistState = SERVER_STATE;

function itemKey(item: Pick<WatchlistItem, "type" | "address" | "chain">) {
  return `${item.type}:${item.chain}:${item.address.toLowerCase()}`;
}

function parseWatchlist(raw: string | null): WatchlistItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is WatchlistItem => {
      if (!value || typeof value !== "object") return false;
      const item = value as Partial<WatchlistItem>;
      return (
        (item.type === "wallet" || item.type === "token") &&
        typeof item.address === "string" &&
        /^0x[0-9a-fA-F]{40}$/.test(item.address) &&
        typeof item.chain === "string" &&
        VALID_CHAINS.has(item.chain) &&
        typeof item.addedAt === "number" &&
        Number.isFinite(item.addedAt) &&
        (item.lastFlag === undefined || VALID_FLAGS.has(item.lastFlag)) &&
        (item.lastCheckedAt === undefined ||
          (typeof item.lastCheckedAt === "number" &&
            Number.isFinite(item.lastCheckedAt)))
      );
    });
  } catch {
    return [];
  }
}

function getSnapshot(): WatchlistState {
  if (typeof window === "undefined") return SERVER_STATE;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw && cachedState.ready) return cachedState;
  cachedRaw = raw;
  cachedState = { items: parseWatchlist(raw), ready: true };
  return cachedState;
}

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      cachedRaw = undefined;
      notify();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function save(items: WatchlistItem[]) {
  cachedRaw = JSON.stringify(items);
  cachedState = { items, ready: true };
  try {
    window.localStorage.setItem(STORAGE_KEY, cachedRaw);
  } catch {
    cachedRaw = null;
  }
  notify();
}

export function useWatchlist() {
  const state = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => SERVER_STATE,
  );

  const addItem = useCallback((item: WatchlistItem) => {
    const current = getSnapshot().items;
    const key = itemKey(item);
    const existing = current.find((saved) => itemKey(saved) === key);
    if (existing) {
      save(
        current.map((saved) =>
          itemKey(saved) === key
            ? {
                ...saved,
                lastFlag: item.lastFlag,
                lastCheckedAt: item.lastCheckedAt,
              }
            : saved,
        ),
      );
      return;
    }
    save([item, ...current]);
  }, []);

  const removeItem = useCallback(
    (item: Pick<WatchlistItem, "type" | "address" | "chain">) => {
      const key = itemKey(item);
      save(getSnapshot().items.filter((saved) => itemKey(saved) !== key));
    },
    [],
  );

  const updateItem = useCallback(
    (
      item: Pick<WatchlistItem, "type" | "address" | "chain">,
      update: Pick<WatchlistItem, "lastFlag" | "lastCheckedAt">,
    ) => {
      const key = itemKey(item);
      save(
        getSnapshot().items.map((saved) =>
          itemKey(saved) === key ? { ...saved, ...update } : saved,
        ),
      );
    },
    [],
  );

  return {
    items: state.items,
    ready: state.ready,
    addItem,
    removeItem,
    updateItem,
  };
}

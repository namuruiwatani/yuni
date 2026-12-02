"use client";

import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWatchlist } from "@/hooks/use-watchlist";
import type { ChainId } from "@/lib/chains";
import type { WalletFlag } from "@/types";

interface WatchlistAddButtonProps {
  type: "wallet" | "token";
  address: string;
  chain: ChainId;
  flag: WalletFlag;
}

export function WatchlistAddButton({
  type,
  address,
  chain,
  flag,
}: WatchlistAddButtonProps) {
  const { items, ready, addItem } = useWatchlist();
  const saved = useMemo(
    () =>
      items.some(
        (item) =>
          item.type === type &&
          item.chain === chain &&
          item.address.toLowerCase() === address.toLowerCase(),
      ),
    [address, chain, items, type],
  );

  return (
    <div className="flex items-center gap-2">
      {saved && (
        <Badge variant="outline" className="text-primary">
          In watchlist
        </Badge>
      )}
      <Button
        type="button"
        variant={saved ? "outline" : "default"}
        size="sm"
        disabled={!ready || saved}
        onClick={() =>
          addItem({
            type,
            address: address.toLowerCase(),
            chain,
            addedAt: Date.now(),
            lastFlag: flag,
            lastCheckedAt: Date.now(),
          })
        }
      >
        {saved ? "Added to watchlist" : "Add to watchlist"}
      </Button>
    </div>
  );
}

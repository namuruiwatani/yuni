import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRecentBuyers, parseWalletHistory } from "@/lib/bitquery";
import { ApiError, fetchJson } from "@/lib/api/http";
import { parseEtherscanList } from "@/lib/etherscan";
import type { BitqueryResponse, EtherscanResult } from "@/types/api";

const sample = <T>(name: string): T =>
  JSON.parse(
    readFileSync(join(process.cwd(), "docs/samples", name), "utf8"),
  ) as T;

describe("Bitquery parsers", () => {
  const payload = sample<BitqueryResponse>("bitquery-trades.json");
  it("returns unique buyers from transaction senders", () => {
    expect(parseRecentBuyers(payload)).toEqual([
      "0x1111111111111111111111111111111111111111",
    ]);
  });
  it("maps token swaps to chronological buy and sell events", () => {
    const history = parseWalletHistory(
      payload,
      "0x1111111111111111111111111111111111111111",
      "0x4444444444444444444444444444444444444444",
    );
    expect(history.map(({ side }) => side)).toEqual(["buy", "sell"]);
    expect(history[0].timestamp).toBe(1795989600);
  });
  it("returns an empty list for an empty GraphQL result", () => {
    expect(parseRecentBuyers({ data: { EVM: { DEXTrades: [] } } })).toEqual([]);
  });
  it("surfaces GraphQL errors", () => {
    expect(() =>
      parseRecentBuyers({ errors: [{ message: "quota exceeded" }] }),
    ).toThrow(ApiError);
  });
});

describe("Etherscan parser", () => {
  it("parses token transfer fixture", () => {
    const result = parseEtherscanList(
      sample<EtherscanResult<unknown[]>>("etherscan-token-transfers.json"),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ tokenSymbol: "TEST", value: "1250000" });
  });
  it("parses normal transaction fixture", () => {
    const result = parseEtherscanList(
      sample<EtherscanResult<unknown[]>>("etherscan-txlist.json"),
    );
    expect(result[0]).toMatchObject({ isError: "0", value: "0" });
  });
  it("treats status zero with no-record text as an empty response", () => {
    expect(
      parseEtherscanList({
        status: "0",
        message: "No transactions found",
        result: "No transactions found",
      }),
    ).toEqual([]);
  });
  it("throws normalized rate-limit errors", () => {
    expect(() =>
      parseEtherscanList({
        status: "0",
        message: "NOTOK",
        result: "Max rate limit reached",
      }),
    ).toThrow(/rate limit/i);
  });
});

describe("HTTP client errors", () => {
  it("normalizes HTTP 429", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("{}", { status: 429 })) as typeof fetch;
    try {
      await expect(fetchJson("https://example.test")).rejects.toMatchObject({
        code: "rate_limit",
        status: 429,
      });
    } finally {
      globalThis.fetch = original;
    }
  });
  it("aborts and reports timeout", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      })) as typeof fetch;
    try {
      await expect(
        fetchJson("https://example.test", {}, 1),
      ).rejects.toMatchObject({ code: "timeout" });
    } finally {
      globalThis.fetch = original;
    }
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_CHAIN, parseChain, SUPPORTED_CHAINS } from "@/lib/chains";

describe("supported chains", () => {
  it("maps all supported names to Etherscan and Bitquery identifiers", () => {
    expect(SUPPORTED_CHAINS).toEqual({
      ethereum: { label: "Ethereum", chainId: 1, bitqueryNetwork: "eth" },
      base: { label: "Base", chainId: 8453, bitqueryNetwork: "base" },
      arbitrum: {
        label: "Arbitrum",
        chainId: 42161,
        bitqueryNetwork: "arbitrum",
      },
      bsc: { label: "BNB Smart Chain", chainId: 56, bitqueryNetwork: "bsc" },
    });
  });

  it("defaults to Ethereum and rejects unsupported or inherited keys", () => {
    expect(DEFAULT_CHAIN).toBe("ethereum");
    expect(parseChain("base")).toBe("base");
    expect(parseChain("polygon")).toBeNull();
    expect(parseChain("toString")).toBeNull();
    expect(parseChain(undefined)).toBeNull();
  });
});

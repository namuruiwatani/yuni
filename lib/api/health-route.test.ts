import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("GET /api/health", () => {
  it("returns ok when both providers answer their lightweight probes", async () => {
    vi.stubEnv("BITQUERY_API_KEY", "bitquery-test-key");
    vi.stubEnv("ETHERSCAN_API_KEY", "etherscan-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("graphql")) {
          return Response.json({ data: { __typename: "Query" } });
        }
        return Response.json({ status: "1", result: "0" });
      }),
    );

    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      providers: { bitquery: "up", etherscan: "up" },
    });
  });

  it("returns degraded when either provider probe fails", async () => {
    vi.stubEnv("BITQUERY_API_KEY", "bitquery-test-key");
    vi.stubEnv("ETHERSCAN_API_KEY", "etherscan-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("graphql")) {
          return Response.json({ errors: [{ message: "Unavailable" }] });
        }
        return Response.json({ status: "1", result: "0" });
      }),
    );

    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "degraded",
      providers: { bitquery: "down", etherscan: "up" },
    });
  });

  it("reports missing credentials as providers down without throwing", async () => {
    vi.stubEnv("BITQUERY_API_KEY", "");
    vi.stubEnv("ETHERSCAN_API_KEY", "");

    const response = await GET();
    await expect(response.json()).resolves.toEqual({
      status: "degraded",
      providers: { bitquery: "down", etherscan: "down" },
    });
  });
});

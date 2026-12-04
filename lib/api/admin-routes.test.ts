import { beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
  invalidateCache: vi.fn(),
  getProviderCoverage: vi.fn(),
}));

vi.mock("@/lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cache")>();
  return {
    ...actual,
    invalidateCache: cacheMocks.invalidateCache,
    getProviderCoverage: cacheMocks.getProviderCoverage,
  };
});

import { POST as invalidatePost } from "@/app/api/admin/cache/invalidate/route";
import { GET as coverageGet } from "@/app/api/admin/providers/coverage/route";

const adminRequest = (path: string, init?: RequestInit) =>
  new Request(`http://localhost${path}`, {
    ...init,
    headers: {
      Authorization: "Bearer test-admin-token",
      ...(init?.headers ?? {}),
    },
  });

beforeEach(() => {
  vi.stubEnv("YUNI_ADMIN_TOKEN", "test-admin-token");
  cacheMocks.invalidateCache.mockReset().mockResolvedValue(3);
  cacheMocks.getProviderCoverage.mockReset().mockResolvedValue([
    {
      provider: "bitquery",
      operation: "buyer_discovery",
      chain: "ethereum",
      outcome: "success",
      requests: 2,
      rows: 40,
    },
  ]);
});

describe("admin routes", () => {
  it("rejects cache invalidation without authorization", async () => {
    const response = await invalidatePost(
      new Request("http://localhost/api/admin/cache/invalidate", {
        method: "POST",
        body: JSON.stringify({ scope: "all" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(cacheMocks.invalidateCache).not.toHaveBeenCalled();
  });

  it("rejects a missing admin configuration and invalidation scopes", async () => {
    vi.stubEnv("YUNI_ADMIN_TOKEN", "");
    const unavailable = await coverageGet(
      new Request("http://localhost/api/admin/providers/coverage"),
    );
    expect(unavailable.status).toBe(503);

    vi.stubEnv("YUNI_ADMIN_TOKEN", "test-admin-token");
    const invalidScope = await invalidatePost(
      adminRequest("/api/admin/cache/invalidate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "arbitrary:*" }),
      }),
    );
    expect(invalidScope.status).toBe(400);
    expect(cacheMocks.invalidateCache).not.toHaveBeenCalled();
  });

  it("runs an allowlisted cache invalidation scope", async () => {
    const response = await invalidatePost(
      adminRequest("/api/admin/cache/invalidate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "analysis" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(cacheMocks.invalidateCache).toHaveBeenCalledWith("analysis");
    await expect(response.json()).resolves.toEqual({
      scope: "analysis",
      deleted: 3,
    });
  });

  it("returns provider coverage without caching the authenticated response", async () => {
    const response = await coverageGet(
      adminRequest("/api/admin/providers/coverage"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      metrics: [{ provider: "bitquery", operation: "buyer_discovery" }],
    });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkAdminAuthorization } from "@/lib/admin-auth";

beforeEach(() => {
  vi.stubEnv("YUNI_ADMIN_TOKEN", "test-admin-token");
});

describe("checkAdminAuthorization", () => {
  it("distinguishes an unconfigured admin token", () => {
    vi.stubEnv("YUNI_ADMIN_TOKEN", "");
    expect(checkAdminAuthorization(new Request("http://localhost"))).toBe(
      "not_configured",
    );
  });

  it("requires a valid Bearer token", () => {
    expect(checkAdminAuthorization(new Request("http://localhost"))).toBe(
      "unauthorized",
    );
    expect(
      checkAdminAuthorization(
        new Request("http://localhost", {
          headers: { Authorization: "Bearer incorrect" },
        }),
      ),
    ).toBe("unauthorized");
  });

  it("authorizes a matching Bearer token", () => {
    expect(
      checkAdminAuthorization(
        new Request("http://localhost", {
          headers: { Authorization: "Bearer test-admin-token" },
        }),
      ),
    ).toBe("authorized");
  });
});

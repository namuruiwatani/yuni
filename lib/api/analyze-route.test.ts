import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/analyze/route";

function post(body: string): Request {
  return new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

describe("POST /api/analyze validation", () => {
  it("returns 400 for an address that is not a 0x-prefixed 40-character hex string", async () => {
    const response = await POST(
      post(JSON.stringify({ address: "not-an-address", type: "wallet" })),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Invalid address"),
    });
  });

  it("returns 400 for an unsupported analysis type", async () => {
    const response = await POST(
      post(
        JSON.stringify({
          address: "0x1111111111111111111111111111111111111111",
          type: "other",
        }),
      ),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Invalid type"),
    });
  });

  it("returns 400 for an unsupported chain", async () => {
    const response = await POST(
      post(
        JSON.stringify({
          address: "0x1111111111111111111111111111111111111111",
          type: "wallet",
          chain: "polygon",
        }),
      ),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Invalid chain"),
    });
  });

  it("returns 400 for an unsupported token discovery window", async () => {
    const response = await POST(
      post(
        JSON.stringify({
          address: "0x1111111111111111111111111111111111111111",
          type: "token",
          window: "2h",
        }),
      ),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Invalid window"),
    });
  });

  it("returns 400 for a cursor outside the supported page offsets", async () => {
    const response = await POST(
      post(
        JSON.stringify({
          address: "0x1111111111111111111111111111111111111111",
          type: "token",
          cursor: "60",
        }),
      ),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Invalid cursor"),
    });
  });

  it("returns 400 for malformed JSON rather than 500", async () => {
    const response = await POST(post("{"));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Request body must be valid JSON.",
    });
  });
});

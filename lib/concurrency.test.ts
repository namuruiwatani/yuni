import { describe, expect, it } from "vitest";
import { createConcurrencyLimiter } from "@/lib/concurrency";

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("createConcurrencyLimiter", () => {
  it("keeps at most five operations active and releases queued work", async () => {
    const limit = createConcurrencyLimiter(5);
    let active = 0;
    let maximumActive = 0;
    const started: number[] = [];

    const results = await Promise.all(
      Array.from({ length: 15 }, (_, index) =>
        limit(async () => {
          started.push(index);
          active += 1;
          maximumActive = Math.max(maximumActive, active);
          await wait(3);
          active -= 1;
          return index;
        }),
      ),
    );

    expect(maximumActive).toBe(5);
    expect(started).toEqual(Array.from({ length: 15 }, (_, index) => index));
    expect(results).toEqual(Array.from({ length: 15 }, (_, index) => index));
  });

  it("rejects invalid concurrency limits", () => {
    expect(() => createConcurrencyLimiter(0)).toThrow(RangeError);
    expect(() => createConcurrencyLimiter(1.5)).toThrow(RangeError);
  });
});

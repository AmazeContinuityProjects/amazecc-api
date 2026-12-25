import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedCache } from "./sharedCache";

describe("sharedCache", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const options = { freshMs: 1000, staleMs: 5000 };

  it("loads once for callers that arrive together, then again when no longer fresh", async () => {
    const load = vi.fn(async () => load.mock.calls.length);
    const get = sharedCache(load, options);
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
    vi.advanceTimersByTime(999);
    expect(await get()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(await get()).toBe(2);
  });

  it("hands out the last answer when a load fails, but not once it is too old", async () => {
    let fail = false;
    const get = sharedCache(async () => {
      if (fail) throw new Error("down");
      return "events";
    }, options);
    await get();
    fail = true;
    vi.advanceTimersByTime(4999);
    expect(await get()).toBe("events");
    vi.advanceTimersByTime(1);
    await expect(get()).rejects.toThrow("down");
    fail = false;
    expect(await get()).toBe("events");
  });

  it("does not remember an answer it was told not to keep", async () => {
    const load = vi.fn(async () => [] as string[]);
    const get = sharedCache(load, { ...options, keep: (list) => list.length > 0 });
    await get();
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

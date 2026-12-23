import { afterEach, describe, expect, it, vi } from "vitest";
import { createLanes, LaneBusyError } from "./lanes";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Jobs that finish only when told to, recording the order they start in. */
function controlled() {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const job = (name: string) => () => {
    started.push(name);
    return new Promise<void>((resolve) => finish.set(name, resolve));
  };
  return { started, finish, job };
}

afterEach(() => vi.useRealTimers());

describe("createLanes", () => {
  it("never runs more than its size at once and finishes everything", async () => {
    const lanes = createLanes({ size: 5, maxWaitMs: 10_000 });
    let now = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        lanes.run(i % 7, async () => {
          peak = Math.max(peak, ++now);
          await tick();
          now--;
        })
      )
    );
    expect(peak).toBe(5);
    expect(lanes.stats()).toEqual({ size: 5, active: 0, waiting: 0 });
  });

  it("takes turns between students", async () => {
    const lanes = createLanes({ size: 1, maxWaitMs: 10_000 });
    const { started, finish, job } = controlled();
    const names = ["a1", "a2", "a3", "a4", "b1", "c1"];
    const all = names.map((name) => lanes.run(name[0], job(name)));
    await tick();
    for (let i = 0; i < names.length; i++) {
      finish.get(started[i])!();
      await tick();
    }
    await Promise.all(all);
    expect(started).toEqual(["a1", "a2", "b1", "c1", "a3", "a4"]);
  });

  it("frees the lane when the work fails", async () => {
    const lanes = createLanes({ size: 1, maxWaitMs: 10_000 });
    const failing = lanes.run("a", async () => {
      throw new Error("boom");
    });
    const next = lanes.run("b", async () => "ok");
    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ok");
    expect(lanes.stats().active).toBe(0);
  });

  it("gives up after the wait limit without losing a lane", async () => {
    vi.useFakeTimers();
    const lanes = createLanes({ size: 1, maxWaitMs: 1000 });
    const { finish, job, started } = controlled();
    const first = lanes.run("a", job("first"));
    await vi.advanceTimersByTimeAsync(0);
    const late = expect(lanes.run("b", job("late"))).rejects.toBeInstanceOf(LaneBusyError);
    await vi.advanceTimersByTimeAsync(1000);
    await late;
    finish.get("first")!();
    await first;
    expect(started).toEqual(["first"]);
    expect(lanes.stats()).toEqual({ size: 1, active: 0, waiting: 0 });
  });

  it("reports a rush once, not once per request", async () => {
    const onBusy = vi.fn();
    const lanes = createLanes({ size: 1, maxWaitMs: 10_000, onBusy });
    await Promise.all(Array.from({ length: 10 }, (_, i) => lanes.run(i, tick)));
    expect(onBusy).toHaveBeenCalledTimes(1);
  });
});

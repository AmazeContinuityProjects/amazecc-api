import { beforeEach, describe, expect, it, vi } from "vitest";

const START = new Date("2026-12-29T10:50:00Z").getTime();
let lastAnswer: number | null;
let vtopRuns: boolean;
const get = vi.fn(async () => {
  if (!vtopRuns) throw new Error("other side closed");
  lastAnswer = Date.now();
});
vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({ get }),
  vtopLastAnswerAt: () => lastAnswer,
}));

let ask: () => Promise<{ vtop: string; lastAnswer: string | null }>;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(START);
  get.mockClear();
  lastAnswer = null;
  vtopRuns = true;
  const { GET } = await import("./route");
  ask = async () => (await GET()).json();
});

describe("/api/status/vtop", () => {
  it("does not bother VTOP while students' own syncs get answers", async () => {
    lastAnswer = START - 10_000;
    expect((await ask()).vtop).toBe("up");
    expect(get).not.toHaveBeenCalled();
  });

  it("asks once for everyone, then again after 30 seconds", async () => {
    await Promise.all([ask(), ask(), ask()]);
    expect(get).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    expect((await ask()).vtop).toBe("up");
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("says down after two tries, and when VTOP last answered", async () => {
    lastAnswer = START - 600_000;
    vtopRuns = false;
    expect(await ask()).toEqual({ vtop: "down", lastAnswer: "2026-12-29T10:40:00.000Z" });
    await ask();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("notices at once when a sync gets through again", async () => {
    vtopRuns = false;
    expect(await ask()).toEqual({ vtop: "down", lastAnswer: null });
    lastAnswer = Date.now();
    expect((await ask()).vtop).toBe("up");
  });
});

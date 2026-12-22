import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryOnConnectionError } from "./retryOnConnectionError";

const timeout = () => new Error("timeout exceeded when trying to connect");

describe("retryOnConnectionError", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("retries a connection failure until it succeeds", async () => {
    const task = vi.fn().mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValue("ok");
    await expect(retryOnConnectionError("save", task, [0, 0, 0])).resolves.toBe("ok");
    expect(task).toHaveBeenCalledTimes(3);
  });

  it("gives up after the last delay", async () => {
    const task = vi.fn().mockRejectedValue(timeout());
    await expect(retryOnConnectionError("save", task, [0, 0])).rejects.toThrow("timeout exceeded");
    expect(task).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    const task = vi.fn().mockRejectedValue(new Error('relation "x" does not exist'));
    await expect(retryOnConnectionError("save", task, [0])).rejects.toThrow("does not exist");
    expect(task).toHaveBeenCalledTimes(1);
  });
});

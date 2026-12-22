import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], query: vi.fn() }));
vi.mock("pg", () => ({
  Pool: class {
    query = mocks.query;
    on = vi.fn();
    constructor(options: Record<string, unknown>) {
      mocks.options.push(options);
    }
  },
}));

describe("database pool", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.options.length = 0;
    mocks.query.mockReset().mockResolvedValue({ rows: [] });
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/test");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("keeps nothing warm by default", async () => {
    vi.stubEnv("PG_POOL_MIN", "");
    const { warmDbPool, getDbPool } = await import("./db");
    await warmDbPool();
    expect(mocks.query).not.toHaveBeenCalled();
    getDbPool();
    expect(mocks.options[0]).toMatchObject({ min: 0, keepAlive: true });
  });

  it("opens PG_POOL_MIN connections at startup", async () => {
    vi.stubEnv("PG_POOL_MIN", "2");
    const { warmDbPool } = await import("./db");
    await warmDbPool();
    expect(mocks.options[0]).toMatchObject({ min: 2 });
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });

  it("does not throw when the database is unreachable", async () => {
    vi.stubEnv("PG_POOL_MIN", "2");
    mocks.query.mockRejectedValue(new Error("down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { warmDbPool } = await import("./db");
    await expect(warmDbPool()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

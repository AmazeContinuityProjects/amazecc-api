import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyticsId } from "./analyticsId";
import { maskUserID } from "./mask";

describe("analyticsId", () => {
  beforeEach(() => vi.stubEnv("GENERATOR_KEY", "test-key"));
  afterEach(() => vi.unstubAllEnvs());

  it("is the same code every time, and hides the ID", () => {
    const code = analyticsId("24TST0001");
    expect(code).toMatch(/^[0-9a-f]{16}$/);
    expect(analyticsId(" 24tst0001 ")).toBe(code);
    expect(analyticsId("24TST0002")).not.toBe(code);
  });

  it("cannot be joined with other codes, or remade without the key", () => {
    const code = analyticsId("24TST0001");
    expect(code).not.toBe(maskUserID("24TST0001"));
    vi.stubEnv("GENERATOR_KEY", "another-key");
    expect(analyticsId("24TST0001")).not.toBe(code);
  });

  it("is left out when the server has no key", () => {
    vi.stubEnv("GENERATOR_KEY", "");
    expect(analyticsId("24TST0001")).toBeUndefined();
  });
});

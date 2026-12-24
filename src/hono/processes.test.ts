import { expect, it } from "vitest";
import { sharedLimits } from "./processes";
import { checkRateLimit, recordRemoteHit } from "../lib/rateLimit";

it("divides the server's limits between its copies", () => {
  expect(sharedLimits(2, { VTOP_MAX_LANES: "200", PG_POOL_MAX: "16" })).toEqual({ VTOP_MAX_LANES: "100", PG_POOL_MAX: "8", VIT_RELAY_MAX: "50" });
  expect(sharedLimits(2, {})).toEqual({ VTOP_MAX_LANES: "50", PG_POOL_MAX: "2", VIT_RELAY_MAX: "50" });
  expect(sharedLimits(4, { VTOP_MAX_LANES: "2" }).VTOP_MAX_LANES).toBe("1");
});

it("counts rate-limit hits seen by another copy, and ignores other messages", () => {
  for (let i = 0; i < 3; i++) recordRemoteHit({ type: "rate-limit-hit", key: "k", at: Date.now() });
  for (const other of [null, "x", {}, { type: "rate-limit-hit", key: "k" }]) recordRemoteHit(other);
  expect(checkRateLimit("k", 5, 60_000).allowed).toBe(true);
  expect(checkRateLimit("k", 5, 60_000).allowed).toBe(true);
  expect(checkRateLimit("k", 5, 60_000).allowed).toBe(false);
});

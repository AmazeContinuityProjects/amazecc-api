import { expect, it, vi } from "vitest";
import { LaneBusyError } from "@/lib/lanes";
import type { HttpClient } from "@/lib/clients/httpClient";
import { fetchAllGradesHistory } from "./fetchAllGradesHistory";

const history = (error: Error) =>
  fetchAllGradesHistory({
    cookieHeader: "x",
    authorizedID: "25XXX0001",
    csrf: "x",
    client: { post: vi.fn().mockRejectedValue(error) } as unknown as HttpClient,
  });

it("fails when the server is too busy, so no semester goes missing silently", async () => {
  await expect(history(new LaneBusyError())).rejects.toBeInstanceOf(LaneBusyError);
});

it("still leaves out a semester VTOP could not return", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(Object.values(await history(new Error("no such semester"))).every((s) => s === null)).toBe(true);
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  fetchTimetable: vi.fn(),
  getMarks: vi.fn(),
  ingestAtAttendance: vi.fn(),
}));

vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({ post: mocks.post }),
}));
vi.mock("@/lib/fetchTimeTable", () => ({ default: mocks.fetchTimetable }));
vi.mock("@/lib/marks", () => ({ getMarks: mocks.getMarks }));
vi.mock("@/lib/attendanceIngest", () => ({
  ingestAtAttendance: mocks.ingestAtAttendance,
}));
vi.mock("@/lib/parseAttendance", () => ({
  parseAttendanceHtml: () => [],
  parseAttendanceDetailHtml: () => ({ entries: [] }),
  extractDetailKey: () => null,
  extractLegacyDetailKey: () => null,
}));

import { POST } from "./route";

describe("POST /api/attendance", () => {
  const marks = { courses: [], cgpa: { currentCgpa: "9.0" } };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.post.mockResolvedValue({ data: '<div><label for="regno">REGISTER NUMBER:</label><label for="no">25BLC1234</label></div>' });
    mocks.fetchTimetable.mockResolvedValue([]);
    mocks.getMarks.mockResolvedValue(marks);
    mocks.ingestAtAttendance.mockResolvedValue(undefined);
  });

  it("starts the independent attendance and timetable requests together", async () => {
    let resolveAttendance!: (value: { data: string }) => void;
    mocks.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAttendance = resolve;
        }),
    );

    const responsePromise = POST(
      new Request("http://localhost/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cookies: "session=123",
          authorizedID: "25BLC1234",
          csrf: "csrf-token",
          semesterId: "CH2026271",
        }),
      }),
    );

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(mocks.fetchTimetable).toHaveBeenCalledWith(
      "session=123",
      "25BLC1234",
      "csrf-token",
      "CH2026271",
    );
    expect(mocks.getMarks).not.toHaveBeenCalled();

    resolveAttendance({ data: "" });
    const response = await responsePromise;

    // Ingestion is scheduled after the response via after(); let the
    // macrotask queue run before asserting it.
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      attRes: { semester: "CH2026271", attendance: [] },
      marksRes: marks,
    });
    expect(mocks.ingestAtAttendance).toHaveBeenCalledWith(
      "25BLC1234",
      [],
      "25BLC1234",
    );
  });
  it("skips ingestion when the profile has only an application number", async () => {
    mocks.post.mockResolvedValue({ data: '<table><tr><td>APPLICATION NUMBER</td><td>25BLC1234</td></tr></table>' });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await POST(new Request("http://localhost/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookies: "session=123", authorizedID: "25BLC1234", csrf: "csrf-token", semesterId: "CH2026271" }),
      }));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(response.status).toBe(200);
      expect(mocks.ingestAtAttendance).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

});

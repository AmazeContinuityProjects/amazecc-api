import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/clients/LMSClient", () => ({ default: { get, post } }));

import { POST } from "./route";

const ask = (body: object) => POST(new Request("http://x/api/lms-data", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe("Moodle with a session from the browser", () => {
  it("reads the dashboard without signing in", async () => {
    get.mockResolvedValue({ data: '<script>{"sesskey":"abc"}</script>' });
    const res = await ask({ moodleSession: "MoodleSession=s1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(get).toHaveBeenCalledWith("/my/", { headers: { Cookie: "MoodleSession=s1" } });
    expect(post).not.toHaveBeenCalled();
  });

  it("says so when the session has expired", async () => {
    get.mockResolvedValue({ data: '<form id="login"></form>{"sesskey":"abc"}' });
    const res = await ask({ moodleSession: "MoodleSession=old" });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("moodle_session_expired");
  });

  it("still needs a username and password otherwise", async () => {
    expect((await ask({})).status).toBe(400);
  });
});

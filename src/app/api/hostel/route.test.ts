import { describe, expect, it, vi } from "vitest";

// A plain function, because vi.fn() handles rejections itself and would hide
// an unhandled one.
type Post = (url: string) => Promise<{ data: string }>;
const vtop = vi.hoisted(() => ({ post: (async () => ({ data: "" })) as Post }));
vi.mock("@/lib/clients/VTOPClient", () => ({ default: () => ({ post: (url: string) => vtop.post(url) }) }));
import { POST } from "./route";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const call = () =>
  POST(
    new Request("https://api.amazecc.com/api/hostel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cookies: ["a=b"], csrf: "c", authorizedID: "id" }),
    })
  );

describe("POST /api/hostel", () => {
  it("never loads two leave pages at the same time", async () => {
    let active = 0;
    let most = 0;
    const order: string[] = [];
    vtop.post = async (url) => {
      if (url.includes("/leave/")) {
        order.push(url);
        most = Math.max(most, ++active);
        await wait(10);
        active--;
      }
      return { data: "<html></html>" };
    };
    expect((await call()).status).toBe(200);
    expect(most).toBe(1);
    expect(order.map((url) => url.split("/leave/")[1])).toEqual(["1", "6", "4"]);
  });

  it("answers 500 when the profile fails first, without an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vtop.post = async (url) => {
      if (!url.includes("/leave/")) throw new Error("connection dropped");
      await wait(20);
      return { data: "<html></html>" };
    };
    expect((await call()).status).toBe(500);
    await wait(60);
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

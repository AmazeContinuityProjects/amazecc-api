import { beforeEach, describe, expect, it, vi } from "vitest";

const vitFetch = vi.hoisted(() => vi.fn());
vi.mock("./vitFetch", () => ({ vitFetch }));

import { bookDetail, libraryAccount, parseSearch, readLogin, searchBooks } from "./koha";
import { kohaRoute } from "./kohaRoute";

const LOGIN_PAGE = '<html><form action="/cgi-bin/koha/opac-user.pl" name="auth" id="auth" method="post"></form></html>';
const ACCOUNT = `<html><h1>Your summary</h1><span class="userlabel">Welcome, Test Student</span>
<table><caption>Checked out</caption><thead><tr><th>Title</th><th>Due</th></tr></thead>
<tbody><tr><td> A  book </td><td>01/01/2027</td></tr></tbody></table></html>`;
const RSS = `<rss xmlns:opensearch="x" xmlns:dc="y"><channel><opensearch:totalResults>41</opensearch:totalResults>
<item><title>Algorithms</title><link>https://x/opac-detail.pl?biblionumber=77</link>
<description><![CDATA[<img src="https://covers/x.jpg" /> By Cormen, T. MIT Press 2009]]></description>
<dc:identifier>ISBN:9780262033848</dc:identifier></item></channel></rss>`;

const answer = (body: string, headers: Record<string, string> = {}, status = 200) =>
  new Response(status === 302 ? null : body, { status, headers });
let n = 0;
const login = () => ({ card: `CARD${n++}`, password: "pw" });

beforeEach(() => {
  vitFetch.mockReset();
});

describe("library login", () => {
  it("says so when the library sends its login page back", async () => {
    vitFetch.mockImplementation(async () => answer(LOGIN_PAGE));
    await expect(libraryAccount(login())).rejects.toMatchObject({ status: 401 });
  });

  it("reads the account with the signed-in cookie", async () => {
    vitFetch
      .mockImplementationOnce(async () => answer(LOGIN_PAGE, { "set-cookie": "CGISESSID=one; path=/" }))
      .mockImplementation(async () => answer(ACCOUNT, { "set-cookie": "CGISESSID=two; path=/" }));
    const { info, pages } = await libraryAccount(login());
    expect(info.name).toBe("Test Student");
    expect(pages.summary.tables[0]).toEqual({
      caption: "Checked out",
      headers: ["Title", "Due"],
      rows: [["A book", "01/01/2027"]],
    });
    expect(vitFetch.mock.calls[1][1].headers.Cookie).toBe("CGISESSID=one");
    expect(vitFetch.mock.calls.at(-1)?.[1].headers.Cookie).toBe("CGISESSID=two");
  });

  it("never follows a redirect off the library site", async () => {
    vitFetch.mockImplementation(async () => answer("", { location: "https://evil.example/" }, 302));
    await expect(libraryAccount(login())).rejects.toMatchObject({ status: 502 });
    expect(vitFetch).toHaveBeenCalledTimes(1);
  });

  it("asks for both fields", () => {
    expect(() => readLogin(null)).toThrow(/Enter your library/);
    expect(() => readLogin({ card: "x" })).toThrow(/Enter your library/);
  });
});

describe("search", () => {
  it("signs in once for several searches, and again when the session ends", async () => {
    let signedIn = false;
    let logins = 0;
    vitFetch.mockImplementation(async (url: string, init: { method: string }) => {
      if (init.method === "POST") {
        logins++;
        signedIn = true;
        return answer(ACCOUNT);
      }
      return answer(url.includes("opac-search") && signedIn ? RSS : LOGIN_PAGE);
    });
    const me = login();
    expect(await searchBooks(me, { q: "algo", idx: "bad&x=1", count: 9999 })).toEqual({
      total: 41,
      books: [
        {
          biblionumber: "77",
          title: "Algorithms",
          author: "Cormen, T",
          publisher: "MIT Press 2009",
          isbn: "9780262033848",
          coverUrl: "https://covers/x.jpg",
        },
      ],
    });
    const url = new URL(vitFetch.mock.calls.at(-1)?.[0]);
    expect([url.searchParams.get("idx"), url.searchParams.get("count")]).toEqual(["kw", "50"]);
    await searchBooks(me, { q: "algo" });
    expect(logins).toBe(1);
    signedIn = false;
    await searchBooks(me, { q: "algo" });
    expect(logins).toBe(2);
  });

  it("refuses an answer that is not a result list", () => {
    expect(() => parseSearch("<html></html>")).toThrow(/could not read/);
  });
});

describe("book detail", () => {
  it("reads the record and its copies", async () => {
    vitFetch.mockImplementation(async (url: string) =>
      Response.json(
        url.endsWith("/items")
          ? [{ item_id: 5, external_id: "55", holding_library_id: "VITCH", checked_out_date: "2026-12-01" }]
          : { fields: [{ "008": "x" }, { "245": { subfields: [{ a: "Title" }, { b: "sub" }] } }] },
      ),
    );
    const book = await bookDetail("7");
    expect(book.title).toBe("Title sub");
    expect(book.holdings[0]).toMatchObject({ currentLibrary: "VITCH", status: "Checked out" });
    await expect(bookDetail("7/../x")).rejects.toMatchObject({ status: 400 });
  });
});

describe("the routes", () => {
  it("stop after many wrong logins, and never log the password", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vitFetch.mockImplementation(async () => answer(LOGIN_PAGE));
    const call = () =>
      kohaRoute(new Request("https://a/", { headers: { "x-forwarded-for": "9.9.9.9" } }), "account", 100, () =>
        libraryAccount({ card: "C", password: "hunter2" }),
      );
    for (let i = 0; i < 20; i++) expect((await call()).status).toBe(401);
    expect((await call()).status).toBe(429);
    vitFetch.mockRejectedValue(new Error("hunter2 leaked"));
    const down = await kohaRoute(new Request("https://b/"), "account", 100, () =>
      libraryAccount({ card: "C", password: "hunter2" }),
    );
    expect(down.status).toBe(502);
    expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
    log.mockRestore();
  });
});

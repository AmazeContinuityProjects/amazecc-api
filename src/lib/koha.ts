/**
 * VIT's library site (Koha OPAC). Since 2026 it shows the catalogue search only
 * to signed-in students, so searching needs the student's library login too.
 * Book details and copies are still public.
 */
import { randomBytes, scrypt } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { attr, collapse, loadHtml, select, selectFirst, selectText, type Container } from "./html/parsec";
import { vitFetch } from "./vitFetch";

const ORIGIN = "https://webopaccc.vit.ac.in";
const OPAC = `${ORIGIN}/cgi-bin/koha`;
const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; AmazeCC/1.0)" };
const TIMEOUT_MS = 20_000;

/** An answer the student can act on, with the status to send. */
export class KohaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface KohaLogin {
  card: string;
  password: string;
}

export function readLogin(body: unknown): KohaLogin {
  const { card, password } = (body ?? {}) as Record<string, unknown>;
  if (typeof card !== "string" || typeof password !== "string" || !card.trim() || !password) {
    throw new KohaError("Enter your library card number and password.", 400);
  }
  if (card.length > 64 || password.length > 256) throw new KohaError("Wrong card number or password.", 401);
  return { card: card.trim(), password };
}

// ── session ──────────────────────────────────────────────────────────

/** Koha sends its login page with status 200 whenever the session is not signed in. */
export function isLoginPage(html: string): boolean {
  return /<form\b[^>]*\bid="auth"/.test(html);
}

function addCookies(jar: Map<string, string>, setCookies: string[]): void {
  for (const line of setCookies) {
    const pair = line.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

async function opac(jar: Map<string, string>, path: string, form?: Record<string, string>): Promise<string> {
  let url = `${OPAC}/${path}`;
  let body = form ? new URLSearchParams(form).toString() : undefined;
  for (let hop = 0; hop < 5; hop++) {
    const res = await vitFetch(url, {
      method: body ? "POST" : "GET",
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        ...HEADERS,
        ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
    });
    addCookies(jar, res.headers.getSetCookie());
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    const text = await res.text();
    if (!next) {
      if (!res.ok) throw new KohaError("VIT's library site is not answering. Try again later.", 502);
      return text;
    }
    const target = new URL(next, url);
    // The session must never leave the library site.
    if (target.origin !== ORIGIN) throw new KohaError("VIT's library site is not answering. Try again later.", 502);
    url = target.toString();
    body = undefined;
  }
  throw new KohaError("VIT's library site is not answering. Try again later.", 502);
}

const SESSION_MS = 10 * 60_000;
const MAX_SESSIONS = 500;
/** Signed-in cookies, kept in memory only, so a search does not sign in each time. */
const sessions = new Map<string, { jar: Map<string, string>; until: number }>();

// Slow and salted for this process, so a memory dump does not give passwords away.
const SALT = randomBytes(16);
const sessionKey = ({ card, password }: KohaLogin) =>
  new Promise<string>((resolve, reject) =>
    scrypt(`${card}\0${password}`, SALT, 32, (err, key) => (err ? reject(err) : resolve(key.toString("base64")))),
  );

async function signIn(login: KohaLogin, id: string): Promise<Map<string, string>> {
  const jar = new Map<string, string>();
  await opac(jar, "opac-user.pl");
  const html = await opac(jar, "opac-user.pl", {
    koha_login_context: "opac",
    userid: login.card,
    password: login.password,
  });
  if (isLoginPage(html)) throw new KohaError("Wrong card number or password.", 401);
  const now = Date.now();
  for (const [key, s] of sessions) if (s.until < now || sessions.size >= MAX_SESSIONS) sessions.delete(key);
  sessions.set(id, { jar, until: now + SESSION_MS });
  return jar;
}

/** Reads a page as the student, signing in again if the saved session ended. */
async function page(login: KohaLogin, path: string): Promise<string> {
  const id = await sessionKey(login);
  const saved = sessions.get(id);
  if (saved && saved.until > Date.now()) {
    const html = await opac(saved.jar, path);
    if (!isLoginPage(html)) return html;
    sessions.delete(id);
  }
  const html = await opac(await signIn(login, id), path);
  if (isLoginPage(html)) throw new KohaError("VIT's library did not keep you signed in. Try again.", 502);
  return html;
}

// ── account ──────────────────────────────────────────────────────────

export interface KohaPage {
  title: string;
  tables: { caption: string; headers: string[]; rows: string[][] }[];
  alerts: string[];
}

export function parsePage(root: Container): KohaPage {
  const tables = select(root, "table")
    .map((table) => ({
      caption: collapse(selectFirst(table, "caption")),
      headers: select(table, "thead th").map(collapse),
      rows: select(table, "tbody tr")
        .map((tr) => select(tr, "td").map(collapse))
        .filter((cells) => cells.length > 0),
    }))
    .filter((t) => t.headers.length > 0 || t.rows.length > 0);
  return {
    title: selectText(root, "h1") || selectText(root, "title"),
    tables,
    alerts: select(root, ".alert")
      .map(collapse)
      .filter(Boolean),
  };
}

export interface KohaLoan {
  title: string;
  author: string;
  /** "2027-01-05", or "" when the page's date could not be read. */
  due: string;
  /** The date as the library shows it. */
  dueText: string;
}

/** "2027-01-05 23:59", "05/01/2027" and "05.01.2027" all give "2027-01-05". VIT writes the day first. */
export function readDate(value: string): string {
  const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const m = value.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (!m) return "";
  const [day, month] = Number(m[2]) > 12 ? [m[2], m[1]] : [m[1], m[2]];
  if (Number(month) > 12 || Number(day) > 31) return "";
  return `${m[3]}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** The books the student has now. Overdue ones are listed twice on the page, so repeats are dropped. */
export function parseLoans(root: Container): KohaLoan[] {
  const loans = new Map<string, KohaLoan>();
  for (const table of select(root, "table")) {
    const headers = select(table, "thead th").map((th) => collapse(th).toLowerCase());
    const dueAt = headers.findIndex((h) => /^(due|date due|due date)\b/.test(h));
    if (dueAt < 0) continue;
    const titleAt = headers.indexOf("title");
    const authorAt = headers.indexOf("author");
    for (const tr of select(table, "tbody tr")) {
      const cells = select(tr, "td");
      const dueCell = selectFirst(tr, "td.date_due") ?? cells[dueAt];
      const titleCell = selectFirst(tr, "td.title") ?? cells[titleAt];
      if (!dueCell || !titleCell) continue;
      const title = collapse(selectFirst(titleCell, "a") ?? titleCell);
      const dueText = collapse(dueCell).replace(/^(date )?due:?\s*/i, "");
      if (!title || !dueText) continue;
      const hidden = attr(dueCell, "data-order") ?? attr(selectFirst(dueCell, "[title]"), "title") ?? "";
      const link = attr(selectFirst(titleCell, "a"), "href")?.match(/biblionumber=(\d+)/)?.[1] ?? title;
      loans.set(`${link} ${dueText}`, {
        title,
        author: collapse(selectFirst(tr, "td.author") ?? cells[authorAt]),
        due: readDate(hidden) || readDate(dueText),
        dueText,
      });
    }
  }
  return [...loans.values()].sort((a, b) => (a.due || "9").localeCompare(b.due || "9"));
}

const ACCOUNT_PAGES = {
  summary: "opac-user.pl",
  charges: "opac-account.pl",
  checkouts: "opac-readingrecord.pl",
  history: "opac-search-history.pl",
};

export async function libraryAccount(login: KohaLogin) {
  // Always a fresh sign-in, so a changed password is noticed.
  sessions.delete(await sessionKey(login));
  const summary = loadHtml(await page(login, ACCOUNT_PAGES.summary));
  const pages: Record<string, KohaPage> = { summary: parsePage(summary) };
  for (const key of ["charges", "checkouts", "history"] as const) {
    pages[key] = parsePage(loadHtml(await page(login, ACCOUNT_PAGES[key])));
  }
  const name = collapse(selectFirst(summary, ".userlabel") ?? selectFirst(summary, ".loggedinusername"))
    .replace(/^Welcome,?\s*/i, "")
    .trim();
  return { info: { name, cardnumber: login.card }, loans: parseLoans(summary), pages };
}

// ── catalogue ────────────────────────────────────────────────────────

const INDEXES = new Set(["kw", "ti", "au", "su", "nb"]);

export interface KohaBook {
  biblionumber: string;
  title: string;
  author: string;
  publisher: string;
  isbn: string;
  coverUrl: string;
}

const str = (v: unknown): string => {
  if (typeof v === "string" || typeof v === "number") return String(v).trim();
  if (Array.isArray(v)) return str(v[0]);
  if (v && typeof v === "object" && "#text" in v) return str((v as Record<string, unknown>)["#text"]);
  return "";
};

export function parseSearch(xml: string): { books: KohaBook[]; total: number } {
  if (!/<rss\b/.test(xml)) throw new KohaError("VIT's library sent an answer we could not read.", 502);
  const parsed = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    isArray: (tag) => ["item", "channel"].includes(tag),
  }).parse(xml);
  const channel = parsed?.rss?.channel?.[0] ?? {};
  const items = (channel.item ?? []) as Record<string, unknown>[];
  const books = items.map((item) => {
    const about = str(item.description);
    const by = about.match(/By\s+(.+?)\.\s+([\s\S]+?)\s+(\d{4})\b/i);
    const cover = about.match(/<img\s[^>]*src="(https:\/\/[^"]+)"/i);
    return {
      biblionumber: str(item.link).match(/biblionumber=(\d+)/)?.[1] ?? "",
      title: str(item.title),
      author: by?.[1].trim() ?? "",
      publisher: by ? `${by[2].trim()} ${by[3]}`.replace(/\s+/g, " ") : "",
      isbn: str(item["dc:identifier"]).replace(/^ISBN:?\s*/i, ""),
      coverUrl: cover?.[1] ?? "",
    };
  });
  return { books, total: Number.parseInt(str(channel["opensearch:totalResults"]), 10) || books.length };
}

export async function searchBooks(login: KohaLogin, body: Record<string, unknown>) {
  const q = typeof body.q === "string" ? body.q.trim().slice(0, 200) : "";
  if (!q) return { books: [], total: 0 };
  const whole = (v: unknown, max: number, fallback: number) =>
    Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, max) : fallback;
  const params = new URLSearchParams({
    idx: INDEXES.has(String(body.idx)) ? String(body.idx) : "kw",
    q,
    count: String(whole(body.count, 50, 20) || 20),
    offset: String(whole(body.offset, 100_000, 0)),
    sort_by: "relevance",
    format: "rss",
  });
  return parseSearch(await page(login, `opac-search.pl?${params}`));
}

type Marc = Record<string, string | { subfields?: Record<string, string>[] }>[];

export function marcValues(fields: Marc, tag: string, code: string): string[] {
  return fields.flatMap((field) => {
    const value = field[tag];
    if (!value || typeof value === "string") return [];
    return (value.subfields ?? []).flatMap((s) => (typeof s[code] === "string" ? [s[code].trim()] : []));
  });
}

export function copyStatus(item: Record<string, unknown>): string {
  if (item.not_for_loan_status || item.effective_not_for_loan_status) return "Not for loan";
  if (item.damaged_status) return "Damaged";
  if (item.lost_status) return "Lost";
  return item.checked_out_date ? "Checked out" : "Available";
}

async function publicJson(path: string, accept: string): Promise<unknown> {
  const res = await vitFetch(`${ORIGIN}/api/v1/public/biblios/${path}`, {
    headers: { ...HEADERS, Accept: accept },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) throw new KohaError("The library does not list this book any more.", 404);
  if (!res.ok) throw new KohaError("VIT's library site is not answering. Try again later.", 502);
  return res.json();
}

export async function bookDetail(id: string) {
  if (!/^\d{1,9}$/.test(id)) throw new KohaError("Unknown book.", 400);
  const [marc, items] = await Promise.all([
    publicJson(id, "application/marc-in-json"),
    publicJson(`${id}/items`, "application/json").catch(() => []),
  ]);
  const fields = ((marc as { fields?: Marc }).fields ?? []) as Marc;
  const get = (tag: string, code: string, join = " ") => marcValues(fields, tag, code).join(join);
  return {
    biblionumber: id,
    title: [get("245", "a"), get("245", "b")].filter(Boolean).join(" "),
    author: get("100", "a") || get("700", "a", "; "),
    publisher: [get("260", "b"), get("260", "c")].filter(Boolean).join(" "),
    edition: get("250", "a"),
    description: get("300", "a"),
    isbn: get("020", "a", ", "),
    subjects: marcValues(fields, "650", "a"),
    ddc: get("082", "a"),
    summary: get("520", "a"),
    holdings: (Array.isArray(items) ? (items as Record<string, unknown>[]) : []).map((it) => ({
      itemId: str(it.item_id),
      barcode: str(it.external_id),
      currentLibrary: str(it.holding_library_id),
      homeLibrary: str(it.home_library_id),
      shelvingLocation: str(it.location),
      callNumber: str(it.callnumber),
      status: copyStatus(it),
    })),
  };
}

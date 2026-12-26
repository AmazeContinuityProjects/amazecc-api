import { publicErrorMessage } from "@/lib/publicError";
import { NextResponse } from "@/hono/next-compat";
import { URLSearchParams } from "url";
import { attr, closest, collapse, loadHtml, nextElement, select, selectFirst, selectValue, text } from "@/lib/html/parsec";
import VTOPClient from "@/lib/clients/VTOPClient";
import { parseVtopHtml } from "@/lib/parsers/auto-parse";
import { describeVtopFailure, requireVtopPage, VtopPageError } from "@/lib/vtopFailure";

const REFERER = "https://vtopcc.vit.ac.in/vtop/open/page";

type Section = "all" | "dues" | "receipts" | "receipt" | "wallet" | "bank" | "library";

function cookieHeader(cookies: unknown): string {
  return Array.isArray(cookies) ? cookies.join("; ") : String(cookies ?? "");
}

function clean(value: string | undefined | null): string | undefined {
  const v = String(value ?? "")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/&#8377;|₹/g, "₹")
    .replace(/\s+/g, " ")
    .trim();
  return v || undefined;
}

async function postPage(
  client: ReturnType<typeof VTOPClient>,
  url: string,
  creds: { cookies: unknown; authorizedID: string; csrf: string },
  extra: Record<string, string> = {}
) {
  const resp = await client.post(
    url,
    new URLSearchParams({
      verifyMenu: "true",
      authorizedID: creds.authorizedID,
      _csrf: creds.csrf,
      nocache: Date.now().toString(),
      ...extra,
    }).toString(),
    {
      headers: {
        Cookie: cookieHeader(creds.cookies),
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: REFERER,
      },
    }
  );
  return requireVtopPage(resp.data);
}

function parseDues(html: string) {
  const doc = loadHtml(html);

  const pick = (label: string) => {
    let val = "";
    for (const el of select(doc, "b")) {
      if (val) break;
      const t = collapse(el);
      if (t.toUpperCase().startsWith(label)) {
        const col = closest(el, "div");
        const next = col ? nextElement(col) : undefined;
        const candidate = next ? next.textContent.replace(/^:\s*/, "").replace(/\s+/g, " ").trim() : "";
        if (candidate) val = candidate;
      }
    }
    return clean(val);
  };

  const infoCells = select(doc, "div.container .row .text-primary b");
  const regNo = pick("REGISTER NUMBER") || clean(infoCells[0]?.textContent.replace(/^:\s*/, ""));
  const name = pick("STUDENT NAME") || clean(infoCells[1]?.textContent.replace(/^:\s*/, ""));
  const programme = pick("PROGRAMME") || clean(infoCells[2]?.textContent.replace(/^:\s*/, ""));
  const campus = pick("CAMPUS") || clean(infoCells[3]?.textContent.replace(/^:\s*/, ""));

  const studentInfo =
    regNo || name || programme || campus
      ? {
          ...(regNo ? { registerNumber: regNo } : {}),
          ...(name ? { studentName: name } : {}),
          ...(programme ? { programme } : {}),
          ...(campus ? { campus } : {}),
        }
      : undefined;

  const msgEls = select(doc, "font[color='green'], font[color='Green']");
  let message: string | undefined;
  if (msgEls.length) {
    for (const el of msgEls) {
      for (const junk of select(el, "script, style")) junk.remove();
    }
    message = clean(msgEls.map((el) => el.textContent).join(""));
  }
  if (!message) {
    const bodyText = (doc.body?.textContent ?? "").replace(/\s+/g, " ").trim();
    const m = bodyText.match(/(There is no payment dues[^!.]*[!.]?)/i);
    if (m) message = clean(m[1]);
  }

  // Data tables for dues (ignore layout/modal tables with no meaningful headers/rows)
  const hasDuesTable = select(doc, "table").some((t) => {
    const headerText = (selectFirst(t, "tr")?.textContent ?? "").toLowerCase();
    return /invoice|amount|due|fee|balance/.test(headerText) && select(t, "tr").length > 1;
  });
  // Neither the student, a message nor a table: this is not the dues page, and
  // "no dues" would be a guess.
  if (!studentInfo && !message && !hasDuesTable) throw new VtopPageError("unreadable");
  const hasDues = message ? false : hasDuesTable;

  return {
    ...(studentInfo ? { studentInfo } : {}),
    hasDues,
    ...(message ? { message } : {}),
  };
}

function parseReceiptsList(html: string) {
  const doc = loadHtml(html);
  const table = selectFirst(doc, "table.table-bordered");
  const receipts: Array<Record<string, string>> = [];
  if (!table) return { receipts };

  for (const row of select(table, "tr").slice(1)) {
    const cells = select(row, "td");
    if (cells.length < 4) continue;
    const receiptNumber = clean(cells[0]?.textContent);
    if (!receiptNumber) continue;

    const actionCell = cells[4];
    const onclick = (actionCell && attr(selectFirst(actionCell, "button"), "onclick")) || "";
    const keyMatch = onclick.match(/doDuplicateReceipt\(['"]([^'"]+)['"]\)/);
    const receiptKey = keyMatch ? clean(keyMatch[1]) : undefined;
    const applicationNumber = clean(
      actionCell ? attr(selectFirst(actionCell, "input[name='applno']"), "value") : undefined
    );
    const campusCode = clean(cells[3]?.textContent);
    const amount = clean(cells[2]?.textContent);
    const date = clean(cells[1]?.textContent);

    const receipt: Record<string, string> = { receiptNumber };
    if (date) receipt.date = date;
    if (amount) receipt.amount = amount;
    if (campusCode) receipt.campusCode = campusCode;
    // Use the receipt key for detail lookups when available (matches VTOP action), else fall back.
    if (receiptKey || applicationNumber) receipt.applNo = receiptKey || applicationNumber!;
    receipts.push(receipt);
  }

  return { receipts };
}

function parseReceiptDetail(html: string) {
  const parsed = parseVtopHtml(html);
  const tables = (parsed.tables || [])
    .map((t) => {
      const rows = (t.rows || [])
        .map((row) => {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(row || {})) {
            const key = String(k).trim();
            const val = clean(v);
            if (key && val) out[key] = val;
          }
          return out;
        })
        .filter((r) => Object.keys(r).length > 0);
      if (!rows.length) return null;
      const headers = (t.headers || []).map((h) => String(h).trim()).filter(Boolean);
      return {
        ...(clean(t.caption) ? { caption: clean(t.caption) } : {}),
        ...(headers.length ? { headers } : {}),
        rows,
      };
    })
    .filter(Boolean);

  return { tables };
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function parseWallet(html: string) {
  const doc = loadHtml(html);
  const tables = select(doc, "table.table-bordered");
  const ledgers: Array<Record<string, string>[]> = [[], []];

  tables.forEach((table, idx) => {
    if (idx > 1) return;
    const headers: string[] = [];
    const headerRow = selectFirst(table, "tr");
    if (headerRow) {
      for (const cell of select(headerRow, "th, td")) {
        headers.push(normalizeHeader(text(cell)));
      }
    }

    const findCol = (...needles: string[]) =>
      headers.findIndex((h) => needles.every((n) => h.includes(n)));

    const col = {
      date: findCol("date"),
      receipt: findCol("receipt"),
      type: findCol("type"),
      amount: headers.findIndex((h) => h === "amount" || h.includes("amount")),
      refundAmount: findCol("refund", "amount"),
      balance: findCol("balance"),
      refundDate: findCol("refund", "date"),
      particulars: findCol("particular"),
    };
    const hasHeaderMap = col.date >= 0 || col.amount >= 0 || col.balance >= 0;

    for (const row of select(table, "tr").slice(1)) {
      const cells = select(row, "td");
      if (!cells.length) continue;
      const get = (i: number) => (i >= 0 ? clean(cells[i]?.textContent) : undefined);
      const entry: Record<string, string> = {};
      if (hasHeaderMap) {
        const date = get(col.date) ?? get(0);
        const receipt = get(col.receipt) ?? get(1);
        const type = get(col.type) ?? get(2);
        const amount = get(col.amount) ?? get(3);
        const refundAmount = get(col.refundAmount) ?? get(4);
        const balance = get(col.balance) ?? get(5);
        const refundDate = get(col.refundDate) ?? get(6);
        const particulars = get(col.particulars);
        if (date) entry.transactionDate = date;
        if (receipt) entry.receiptNumber = receipt;
        if (type) entry.transactionType = type;
        if (amount) entry.amount = amount;
        if (refundAmount) entry.refundAmount = refundAmount;
        if (balance) entry.bookBalanceAmount = balance;
        if (refundDate) entry.refundDate = refundDate;
        if (particulars) entry.particulars = particulars;
      } else if (cells.length >= 7) {
        const [date, receipt, type, amount, refundAmount, balance, refundDate] = [
          0, 1, 2, 3, 4, 5, 6,
        ].map((i) => clean(cells[i]?.textContent));
        if (date) entry.transactionDate = date;
        if (receipt) entry.receiptNumber = receipt;
        if (type) entry.transactionType = type;
        if (amount) entry.amount = amount;
        if (refundAmount) entry.refundAmount = refundAmount;
        if (balance) entry.bookBalanceAmount = balance;
        if (refundDate) entry.refundDate = refundDate;
      }
      if (Object.keys(entry).length) ledgers[idx].push(entry);
    }
  });

  return { ledgerINR: ledgers[0], ledgerUSD: ledgers[1] };
}

function parseBank(html: string) {
  const doc = loadHtml(html);
  const form = selectFirst(doc, "#bankInfoStudentForm");
  const values: Record<string, string> = {};

  if (form) {
    for (const el of select(form, "input, select")) {
      const name = (attr(el, "name") || "").trim();
      if (!name) continue;
      const tag = (el.localName || "").toLowerCase();
      let val = "";
      if (tag === "select") val = String(selectValue(el) || "");
      else val = String(attr(el, "value") || "");
      const c = clean(val);
      if (c) values[name] = c;
    }
  }

  const bankDetailsDiv = selectFirst(doc, "#ifscCodeBkFrag");
  const lines: string[] = [];
  if (bankDetailsDiv) {
    for (const el of select(bankDetailsDiv, "b")) {
      const t = clean(text(el));
      if (t) lines.push(t);
    }
  }

  const pick = (...keys: string[]) => keys.map((k) => values[k]).find(Boolean);
  const out: Record<string, unknown> = {};
  const accountNumber = pick("accountNumber", "accountNo");
  const confirmAccountNumber = pick("confirmAccountNumber", "confirmAccountNo");
  const ifscCode = pick("bankMasterIfscCode", "ifscCode");
  const beneficiaryName = pick("beneficiaryName");
  const relationship = pick("relationshipWithStudent");
  const accountType = pick("accountType");
  if (accountNumber) out.accountNumber = accountNumber;
  if (confirmAccountNumber) out.confirmAccountNumber = confirmAccountNumber;
  if (ifscCode) out.ifscCode = ifscCode;
  if (beneficiaryName) out.beneficiaryName = beneficiaryName;
  if (relationship) out.relationshipWithStudent = relationship;
  if (accountType) out.accountType = accountType;
  if (lines[0]) out.bankName = lines[0];
  if (lines[1]) out.branch = lines[1];
  if (lines[2]) out.address = lines[2];

  const known = new Set([
    "accountNumber",
    "accountNo",
    "confirmAccountNumber",
    "confirmAccountNo",
    "bankMasterIfscCode",
    "ifscCode",
    "beneficiaryName",
    "relationshipWithStudent",
    "accountType",
    "_csrf",
    "authorizedID",
    "formMand",
    "studentbaseApplicationNumber",
    "allow",
    "toUpload",
  ]);
  const other: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (known.has(k)) continue;
    if (!v || v === "null" || v === "undefined") continue;
    other[k] = v;
  }
  if (Object.keys(other).length) out.other = other;
  return out;
}

function parseLibraryDues(html: string) {
  const parsed = parseVtopHtml(html);
  const tables = (parsed.tables || [])
    .map((t) => {
      const rows = (t.rows || [])
        .map((r) => {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(r || {})) {
            const c = clean(v);
            if (c) out[String(k).trim()] = c;
          }
          return out;
        })
        .filter((r) => Object.keys(r).length > 0);
      if (!rows.length) return null;
      return {
        ...(clean(t.caption) ? { caption: clean(t.caption) } : {}),
        headers: (t.headers || []).map((h) => String(h).trim()).filter(Boolean),
        rows,
      };
    })
    .filter(Boolean) as Array<{ caption?: string; headers: string[]; rows: Record<string, string>[] }>;

  const books: Array<Record<string, string | number>> = [];
  for (const t of tables) {
    const lower = (h: string) => h.toLowerCase();
    const titleKey = t.headers.find((h) => lower(h).includes("title") || lower(h).includes("book")) || "";
    const amountKey =
      t.headers.find((h) => lower(h).includes("amount") || lower(h).includes("fine") || lower(h).includes("due")) || "";
    const daysKey = t.headers.find((h) => lower(h).includes("overdue") || lower(h).includes("day")) || "";
    const authorKey = t.headers.find((h) => lower(h).includes("author")) || "";
    const isbnKey = t.headers.find((h) => lower(h).includes("isbn")) || "";
    if (!titleKey && !amountKey) continue;
    for (const row of t.rows) {
      const book: Record<string, string | number> = {};
      if (titleKey && row[titleKey]) book.title = row[titleKey];
      if (authorKey && row[authorKey]) book.author = row[authorKey];
      if (isbnKey && row[isbnKey]) book.isbn = row[isbnKey];
      if (amountKey && row[amountKey]) book.dueAmount = row[amountKey];
      if (daysKey && row[daysKey]) {
        const n = parseInt(row[daysKey].replace(/[^0-9-]/g, ""), 10);
        if (!Number.isNaN(n)) book.daysOverdue = n;
        else book.daysOverdue = row[daysKey];
      }
      if (Object.keys(book).length) books.push(book);
    }
  }

  const out: Record<string, unknown> = {};
  if (books.length) out.books = books;
  if (tables.length) out.tables = tables;
  const kv: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.keyValuePairs || {})) {
    const c = clean(v);
    if (c) kv[k] = c;
  }
  if (Object.keys(kv).length) out.keyValuePairs = kv;
  const msg: Record<string, string> = {};
  if (clean(parsed.messages?.warning)) msg.warning = clean(parsed.messages.warning)!;
  if (clean(parsed.messages?.error)) msg.error = clean(parsed.messages.error)!;
  if (clean(parsed.messages?.success)) msg.success = clean(parsed.messages.success)!;
  if (Object.keys(msg).length) out.messages = msg;
  return out;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const { cookies, authorizedID, csrf } = body as Record<string, unknown>;
    const section = String((body as Record<string, unknown>).section || "all") as Section;
    const applNo = clean((body as Record<string, unknown>).applNo as string);

    if (!csrf || !authorizedID) {
      return NextResponse.json({ error: "Missing csrf or authorizedID" }, { status: 400 });
    }

    const creds = { cookies, authorizedID: String(authorizedID), csrf: String(csrf) };
    const client = VTOPClient();

    async function fetchReceiptDetail(key?: string) {
      const base = "/vtop/p2p/getReceiptsApplno";
      const attempts: Array<Record<string, string>> = [];
      if (key) {
        attempts.push({ applno: key }, { receiptNumber: key }, { receiptnumber: key }, { recptNo: key });
      } else {
        attempts.push({});
      }
      let best: { tables: unknown[] } | undefined;
      let lastError: unknown;
      for (const extra of attempts) {
        try {
          const html = await postPage(client, base, creds, extra);
          const parsed = parseReceiptDetail(html) as { tables: unknown[] };
          if (Array.isArray(parsed.tables) && parsed.tables.length > 0) return parsed;
          best ??= parsed;
        } catch (err) {
          lastError = err; // try next variant
        }
      }
      if (!best) throw lastError;
      return best;
    }

    if (section === "receipt") {
      try {
        return NextResponse.json({ success: true, ...(await fetchReceiptDetail(applNo)) });
      } catch (err) {
        console.error("finance receipt error:", err);
        const { error, code } = describeVtopFailure(err);
        return NextResponse.json({ success: false, error, code, tables: [] });
      }
    }

    const want = (s: Section) => section === "all" || section === s;
    const tasks: Array<[string, Promise<unknown>]> = [];

    if (want("dues")) tasks.push(["dues", postPage(client, "/vtop/p2p/Payments", creds).then(parseDues)]);
    if (want("receipts")) tasks.push(["receipts", postPage(client, "/vtop/p2p/getReceiptsApplno", creds).then(parseReceiptsList)]);
    if (want("wallet")) tasks.push(["wallet", postPage(client, "/vtop/finance/getStudentWallet", creds).then(parseWallet)]);
    if (want("bank")) tasks.push(["bank", postPage(client, "/vtop/studentBankInformation/BankInfoStudent", creds).then(parseBank)]);
    if (want("library")) tasks.push(["library", postPage(client, "/vtop/finance/libraryPayments", creds).then(parseLibraryDues)]);
    if (applNo && want("receipts")) {
      tasks.push(["receiptDetail", fetchReceiptDetail(applNo)]);
    }

    const settled = await Promise.allSettled(tasks.map(([, p]) => p));
    const data: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    let failure: { error: string; code: string } | undefined;
    const sessionWorks = settled.some((res) => res.status === "fulfilled");
    settled.forEach((res, i) => {
      const key = tasks[i][0];
      if (res.status === "fulfilled") {
        data[key] = res.value;
        return;
      }
      console.error(`finance ${key} error:`, res.reason);
      const { error, code } = describeVtopFailure(res.reason, { sessionWorks });
      errors[key] = error;
      failure ??= { error, code };
    });

    // Still a 200: the sections that worked are worth showing.
    return NextResponse.json({
      success: !failure,
      ...data,
      ...(failure ? { ...failure, errors } : {}),
    });
  } catch (err: unknown) {
    console.error("finance route error:", err);
    return NextResponse.json(
      { success: false, error: publicErrorMessage(err) },
      { status: 500 }
    );
  }
}

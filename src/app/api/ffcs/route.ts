import { NextResponse } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { type Container, attr, loadHtml, nextElement, select, selectFirst, text } from "@/lib/html/parsec";
import { URLSearchParams } from "url";
import { parseVtopHtml } from "@/lib/parsers/auto-parse";
import { parseFeedbackStatus } from "@/lib/parsers/feedback-status";
import { publicErrorMessage } from "@/lib/publicError";
import type { ExamItem, Schedule } from "@/types/data/schedule";

const REFERER = "https://vtopcc.vit.ac.in/vtop/open/page";

function cookieHeaderOf(cookies: unknown): string {
  return Array.isArray(cookies) ? cookies.join("; ") : String(cookies ?? "");
}

/** Runs `fn` over `items` with at most `limit` in flight, preserving order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

async function fetchWishlist(client: ReturnType<typeof VTOPClient>, cookieHeader: string, authorizedID: string, csrf: string) {
  const headers = {
    Cookie: cookieHeader,
    "Content-Type": "application/x-www-form-urlencoded",
    Referer: REFERER,
  };
  const INIT_URL = "/vtop/academics/registration/wishlistRegPage";
  const initResp = await client.post(
    INIT_URL,
    new URLSearchParams({
      verifyMenu: "true",
      authorizedID,
      _csrf: csrf,
      nocache: Date.now().toString(),
    }).toString(),
    { headers }
  );
  const doc = loadHtml(initResp.data);

  let semFieldName = "semesterSubId";
  for (const el of select(doc, "select")) {
    const name = attr(el, "name") || attr(el, "id") || "";
    let hasSemOption = false;
    for (const opt of select(el, "option")) {
      const txt = text(opt).toLowerCase();
      if (txt.includes("sem") || txt.includes("fall") || txt.includes("winter") || txt.includes("summer")) hasSemOption = true;
    }
    if (hasSemOption && name) semFieldName = name;
  }

  const options: { value: string; text: string }[] = [];
  for (const el of select(doc, `select[name="${semFieldName}"] option, select[id="${semFieldName}"] option`)) {
    // cheerio's attr("value") mimics the DOM: a valueless <option> is worth its text.
    const v = attr(el, "value") ?? el.textContent;
    if (v && v !== "null" && v !== "") options.push({ value: v, text: text(el) });
  }

  const results = await mapLimit(options, 4, async (opt) => {
    try {
      const dataResp = await client.post(
        INIT_URL,
        new URLSearchParams({
          authorizedID,
          x: new Date().toUTCString(),
          [semFieldName]: opt.value,
          _csrf: csrf,
        }).toString(),
        { headers }
      );
      return [opt.text, { ...parseVtopHtml(dataResp.data) }] as const;
    } catch (e: unknown) {
      return [opt.text, { error: e instanceof Error ? e.message : String(e) }] as const;
    }
  });
  const semesters: Record<string, unknown> = {};
  for (const [key, value] of results) semesters[key] = value;
  return { success: true, semesters };
}

async function fetchSchedule(client: ReturnType<typeof VTOPClient>, cookieHeader: string, authorizedID: string, csrf: string, semesterId?: string) {
  const ScheduleRes = await client.post(
    "/vtop/examinations/doSearchExamScheduleForStudent",
    new URLSearchParams({
      authorizedID: String(authorizedID),
      semesterSubId: semesterId ?? "",
      _csrf: String(csrf),
    }).toString(),
    {
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: REFERER,
      },
    }
  );

  const doc = loadHtml(ScheduleRes.data);
  const schedule: Schedule = {};
  let currentExamType: string | null = null;

  for (const row of select(doc, "table.customTable tr")) {
    const tds = select(row, "td");

    if (tds.length === 1 && attr(tds[0], "colspan") === "13") {
      currentExamType = text(tds[0]);
      continue;
    }

    if (row.matches(".tableHeader")) continue;
    const examType = currentExamType;
    if (!examType) continue;

    if (row.matches(".tableContent") && tds.length > 1) {
      const item: ExamItem = {
        courseCode: text(tds[1]),
        courseTitle: text(tds[2]),
        classId: text(tds[4]),
        slot: text(tds[5]),
        examDate: text(tds[6]),
        examSession: text(tds[7]),
        reportingTime: text(tds[8]),
        examTime: text(tds[9]),
        venue: text(tds[10]),
        seatLocation: text(tds[11]),
        seatNo: text(tds[12]),
      };

      if (!schedule[examType]) {
        schedule[examType] = [];
      }
      (schedule[examType] as ExamItem[]).push(item);
    }
  }

  return { semester: semesterId, Schedule: schedule };
}

function camelCaseQcm(str: string): string {
  return str
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .replace(/(?:^\w|[A-Z]|\b\w)/g, (m, i) => (i === 0 ? m.toLowerCase() : m.toUpperCase()))
    .replace(/\s+/g, "");
}

function extractQcmTables(container: Container): { caption?: string; headers: string[]; rows: Record<string, string>[] }[] {
  const tables: { caption?: string; headers: string[]; rows: Record<string, string>[] }[] = [];

  for (const table of select(container, "table")) {
    if (select(table, "table").length > 0 && select(table, "tr").length <= 2) continue;

    const caption = text(selectFirst(table, "caption")) || undefined;
    const headers: string[] = [];
    const rows: Record<string, string>[] = [];

    const thead = selectFirst(table, "thead tr");
    if (thead) {
      for (const cell of select(thead, "th, td")) {
        const cellText = text(cell);
        if (cellText) headers.push(cellText);
      }
    }

    if (headers.length === 0) {
      const firstRow = selectFirst(table, "tr");
      if (firstRow) {
        for (const cell of select(firstRow, "th")) {
          const cellText = text(cell);
          if (cellText) headers.push(cellText);
        }
        if (headers.length === 0) {
          for (const cell of select(firstRow, "td")) {
            const cellText = text(cell);
            const colspan = attr(cell, "colspan");
            if (cellText && colspan !== "13" && cellText.length < 100) headers.push(cellText);
          }
        }
      }
    }

    const startSlice = headers.length > 0 ? 1 : 0;
    const bodyRows = select(table, "tbody tr").length > 0 ? select(table, "tbody tr") : select(table, "tr").slice(startSlice);

    for (const row of bodyRows) {
      const rowData: Record<string, string> = {};
      select(row, "td").forEach((cell, i) => {
        const cellText = text(cell);
        if (cellText) rowData[headers[i] || `col${i}`] = cellText;
      });
      if (Object.keys(rowData).length > 0) rows.push(rowData);
    }

    if (headers.length > 0 && rows.length > 0) {
      tables.push({ caption, headers, rows });
    }
  }

  return tables;
}

function extractQcmKeyValuePairs(container: Container): Record<string, string> {
  const kvPairs: Record<string, string> = {};

  for (const table of select(container, "table")) {
    for (const row of select(table, "tr")) {
      const cells = select(row, "td");
      if (cells.length === 2) {
        const label = text(cells[0]).replace(/\s+/g, " ");
        const value = text(cells[1]);
        if (label && value && label !== value && label.length < 80 && !label.startsWith("<")) {
          kvPairs[camelCaseQcm(label)] = value;
        }
      }
    }
  }

  for (const dl of select(container, "dl")) {
    for (const dt of select(dl, "dt")) {
      const label = text(dt);
      const dd = nextElement(dt);
      const value = dd && dd.matches("dd") ? text(dd) : "";
      if (label && value) {
        kvPairs[camelCaseQcm(label)] = value;
      }
    }
  }

  for (const group of select(container, ".form-group, .row")) {
    const label = text(selectFirst(group, "label"));
    // cheerio's val() on an input is attr("value"), with "on" for valueless radios/checkboxes.
    const input = selectFirst(group, "input");
    let inputValue = attr(input, "value");
    if (inputValue === undefined) {
      const type = attr(input, "type");
      if (type === "radio" || type === "checkbox") inputValue = "on";
    }
    const value = text(selectFirst(group, "span, .form-control-static, p")) || inputValue;
    if (label && value && label.length < 80) {
      kvPairs[camelCaseQcm(label)] = String(value);
    }
  }

  return kvPairs;
}

async function fetchQcmView(client: ReturnType<typeof VTOPClient>, cookieHeader: string, authorizedID: string, csrf: string, semesterId?: string) {
  const headers = {
    Cookie: cookieHeader,
    "Content-Type": "application/x-www-form-urlencoded",
    Referer: REFERER,
  };

  const initRes = await client.post(
    "/vtop/academics/common/QCMStudentLogin",
    new URLSearchParams({
      verifyMenu: "true",
      authorizedID,
      _csrf: csrf,
      nocache: Date.now().toString(),
    }).toString(),
    { headers }
  );

  const initDoc = loadHtml(initRes.data);
  const pageCsrf = attr(selectFirst(initDoc, 'input[name="_csrf"]'), "value") || csrf;
  const semesterIds: { value: string; text: string }[] = [];

  for (const opt of select(initDoc, "#semesterSubId option")) {
    // cheerio's attr("value") mimics the DOM: a valueless <option> is worth its text.
    const val = attr(opt, "value") ?? opt.textContent;
    if (val) semesterIds.push({ value: val, text: text(opt) });
  }

  const semsToFetch = semesterId ? semesterIds.filter((s) => s.value === semesterId) : semesterIds;
  const allSemesterData: Record<string, unknown> = {};

  for (const sem of semsToFetch) {
    try {
      const dataRes = await client.post(
        "/vtop/getStudentLoginForQcm",
        new URLSearchParams({
          _csrf: pageCsrf,
          authorizedID,
          semSubId: sem.value,
          paramReturnId: "getStudentLoginForQcm",
          x: Date.now().toString(),
        }).toString(),
        { headers }
      );

      const responseHtml = dataRes.data;
      const responseDoc = loadHtml(responseHtml);
      const target = selectFirst(responseDoc, "#getStudentLoginForQcm");
      const parseRoot = target ? loadHtml(target.innerHTML || responseHtml) : responseDoc;

      const tables = extractQcmTables(parseRoot);
      const rawKvPairs = extractQcmKeyValuePairs(parseRoot);

      const tableHeaderKeys = new Set<string>();
      const tableValues = new Set<string>();
      for (const table of tables) {
        for (const h of table.headers) tableHeaderKeys.add(camelCaseQcm(h));
        for (const row of table.rows) for (const val of Object.values(row)) tableValues.add(String(val).trim());
      }
      const keyValuePairs: Record<string, string> = {};
      for (const [key, val] of Object.entries(rawKvPairs)) {
        if (!tableHeaderKeys.has(key) && !tableValues.has(val)) keyValuePairs[key] = val;
      }

      const messages: string[] = [];
      for (const el of select(parseRoot, ".alert, .box-body > p, .callout, .info-box-text")) {
        const message = text(el);
        if (message && message.length > 3) messages.push(message);
      }

      let plainText: string | undefined;
      if (tables.length === 0 && Object.keys(keyValuePairs).length === 0) {
        const bodyText = text(parseRoot.body) || parseRoot.text.trim();
        const cleaned = bodyText.replace(/\s+/g, " ").trim();
        if (cleaned && cleaned.length > 3) plainText = cleaned;
      }

      allSemesterData[sem.value] = {
        semester: sem.text,
        tables,
        keyValuePairs,
        ...(messages.length > 0 ? { messages } : {}),
        ...(plainText ? { plainText } : {}),
      };
    } catch (err: unknown) {
      allSemesterData[sem.value] = { semester: sem.text, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { success: true, semesters: semesterIds, data: allSemesterData };
}

/**
 * Combined FFCS-related endpoint.
 * - registrationSchedule: registration schedule view (previously /api/registration-schedule)
 * - feedbackStatus: detailed feedback status (previously /api/feedback-status)
 * - feedback: simple standalone Mid/End feedback completion status (moved from /api/grades)
 * - wishlist: wishlist registration data by semester (previously /api/wishlist)
 * - schedule: exam schedule for `semesterId` (previously /api/schedule)
 * - qcmView: QCM view data, optionally for `semesterId` (previously /api/qcm-view)
 *
 * For feedback/schedule/qcm details, pass `semesterId` as needed.
 * Use `section: "registration" | "feedback" | "wishlist" | "schedule" | "qcm"` to fetch a specific part.
 * `section: "all"` (or omitted) fetches registration + feedback + wishlist + schedule + qcm (heavy; schedule requires `semesterId`).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { cookies, authorizedID, csrf, semesterId, section } = body as {
      cookies?: string | string[];
      authorizedID?: string;
      csrf?: string;
      semesterId?: string;
      section?: "registration" | "feedback" | "wishlist" | "schedule" | "qcm" | "qcm-view" | "all";
    };

    const cookieHeader = cookieHeaderOf(cookies);
    if (!csrf || !authorizedID) {
      return NextResponse.json({ success: false, error: "Missing csrf or authorizedID" }, { status: 400 });
    }

    const client = VTOPClient();
    const isAll = !section || section === "all";
    const wantRegistration = isAll || section === "registration";
    const wantFeedback = isAll || section === "feedback";
    const wantWishlist = isAll || section === "wishlist";
    const wantSchedule = isAll || section === "schedule";
    const wantQcm = isAll || section === "qcm" || section === "qcm-view";

    let registrationSchedule: unknown = undefined;
    let feedbackStatus: unknown = undefined;
    let feedback: unknown = undefined;
    let wishlist: unknown = undefined;
    let schedule: unknown = undefined;
    let qcmView: unknown = undefined;

    if (wantRegistration) {
      const resp = await client.post(
        "/vtop/examinations/hostelDetails",
        new URLSearchParams({
          verifyMenu: "true",
          authorizedID: String(authorizedID),
          _csrf: String(csrf),
          nocache: Date.now().toString(),
        }).toString(),
        {
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: REFERER,
          },
        }
      );
      registrationSchedule = { success: true, ...parseVtopHtml(resp.data) };
    }

    if (wantFeedback) {
      // Detailed feedback status (table/semesters)
      if (semesterId) {
        const resp = await client.post(
          "/vtop/processViewFeedBackStatus",
          new URLSearchParams({
            authorizedID: String(authorizedID),
            semesterSubId: String(semesterId),
            _csrf: String(csrf),
            x: new Date().toUTCString(),
          }).toString(),
          {
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/x-www-form-urlencoded",
              Referer: REFERER,
            },
          }
        );
        const semesterData = parseFeedbackStatus(resp.data);
        feedbackStatus = { success: true, semesterId, ...semesterData };
      } else {
        const resp = await client.post(
          "/vtop/academics/common/FeedBackStatusStudent",
          new URLSearchParams({
            verifyMenu: "true",
            authorizedID: String(authorizedID),
            _csrf: String(csrf),
            nocache: Date.now().toString(),
          }).toString(),
          {
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/x-www-form-urlencoded",
              Referer: REFERER,
            },
          }
        );
        feedbackStatus = { success: true, ...parseFeedbackStatus(resp.data) };
      }

      // Simple standalone feedback status (moved from /api/grades)
      const simpleResp = await client.post(
        "/vtop/processViewFeedBackStatus",
        new URLSearchParams({
          authorizedID: String(authorizedID),
          semesterSubId: semesterId ?? "",
          _csrf: String(csrf),
          x: Date.now().toString(),
        }).toString(),
        {
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: REFERER,
          },
        }
      );
      const feedbackDoc = loadHtml(simpleResp.data);
      const feedbackRows = select(feedbackDoc, "tbody tr");
      const cellText = (rowIndex: number, cellIndex: number): string => {
        const row = feedbackRows[rowIndex];
        if (!row) return "";
        const cell = select(row, "td")[cellIndex];
        return cell ? cell.textContent : "";
      };
      const isGiven = (value: string) => !value.toLowerCase().includes("not");
      feedback = {
        MidSem: {
          Curriculum: isGiven(cellText(0, 1)),
          Course: isGiven(cellText(1, 1)),
        },
        EndSem: {
          Curriculum: isGiven(cellText(0, 2)),
          Course: isGiven(cellText(1, 2)),
        },
      };
    }

    // The three sections are independent VTOP workloads: run them together.
    const pending: Promise<void>[] = [];

    if (wantWishlist) {
      pending.push(
        fetchWishlist(client, cookieHeader, String(authorizedID), String(csrf)).then((v) => { wishlist = v; })
      );
    }

    if (wantSchedule) {
      if (semesterId) {
        pending.push(
          fetchSchedule(client, cookieHeader, String(authorizedID), String(csrf), String(semesterId)).then((v) => { schedule = v; })
        );
      } else if (section === "schedule") {
        return NextResponse.json({ success: false, error: "Missing semesterId for schedule" }, { status: 400 });
      } else {
        schedule = { skipped: true, reason: "Missing semesterId for schedule" };
      }
    }

    if (wantQcm) {
      pending.push(
        fetchQcmView(client, cookieHeader, String(authorizedID), String(csrf), semesterId ? String(semesterId) : undefined).then((v) => { qcmView = v; })
      );
    }

    await Promise.all(pending);

    return NextResponse.json({ success: true, registrationSchedule, feedbackStatus, feedback, wishlist, schedule, qcmView });
  } catch (err: unknown) {
    console.error("ffcs error:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ success: false, error: publicErrorMessage(err) }, { status: 500 });
  }
}

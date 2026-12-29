import { createHttpClient, type HttpClient, type HttpRequestConfig } from "@/lib/clients/httpClient";
import { createLanes } from "@/lib/lanes";

/**
 * VTOP base URL, overridable per deployment/campus via env.
 * Defaults to VIT Chennai.
 */
export function getVtopBaseUrl(): string {
  const raw = process.env.VTOP_BASE_URL || "https://vtopcc.vit.ac.in";
  return raw.replace(/\/+$/, "");
}

export function getVtopReferer(): string {
  return `${getVtopBaseUrl()}/vtop/open/page`;
}

let lastAnswerAt: number | null = null;

/** When VTOP last answered any request from this server, or null since a restart. */
export function vtopLastAnswerAt(): number | null {
  return lastAnswerAt;
}

const http: HttpClient = createHttpClient({
  baseURL: getVtopBaseUrl(),
  headers: {
    "User-Agent": "Mozilla/5.0 ...",
    Accept: "text/html,application/xhtml+xml",
  },
  timeout: 20000,
  // One line per upstream call so latency work is data-driven:
  //   [vtop] POST /vtop/processViewStudentAttendance 200 1234ms
  log: (method, url, status, ms) => {
    // A refusal still proves VTOP is running; 0 (no answer) and 5xx do not.
    if (status > 0 && status < 500) lastAnswerAt = Date.now();
    console.log(`[vtop] ${method} ${url} ${status} ${ms}ms`);
  },
});

/** Requests open to VTOP at once, across every student on this server. */
function maxLanes(): number {
  const n = Number.parseInt(process.env.VTOP_MAX_LANES ?? "", 10);
  return n > 0 ? n : 100;
}

const lanes = createLanes({
  size: maxLanes(),
  maxWaitMs: 30_000,
  onBusy: ({ size, waiting }) => console.warn(`[vtop] all ${size} lanes busy, ${waiting} waiting`),
});

/** One turn per VTOP session. Requests without one yet (sign-in) each get their own. */
function laneKey(config?: HttpRequestConfig): unknown {
  const headers = config?.headers ?? {};
  const cookie = headers.Cookie ?? headers.cookie;
  return cookie ? String(cookie) : Symbol("no session");
}

const ChennaiClient: HttpClient = {
  get: (url, config) => lanes.run(laneKey(config), () => http.get(url, config)),
  post: (url, data, config) => lanes.run(laneKey(config), () => http.post(url, data, config)),
  put: (url, data, config) => lanes.run(laneKey(config), () => http.put(url, data, config)),
  delete: (url, config) => lanes.run(laneKey(config), () => http.delete(url, config)),
};

export default function VTOPClient(): HttpClient {
  return ChennaiClient;
}

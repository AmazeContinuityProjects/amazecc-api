import { createHttpClient, type HttpClient } from "@/lib/clients/httpClient";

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

const ChennaiClient: HttpClient = createHttpClient({
  baseURL: getVtopBaseUrl(),
  headers: {
    "User-Agent": "Mozilla/5.0 ...",
    Accept: "text/html,application/xhtml+xml",
  },
  timeout: 20000,
  // One line per upstream call so latency work is data-driven:
  //   [vtop] POST /vtop/processViewStudentAttendance 200 1234ms
  log: (method, url, status, ms) => console.log(`[vtop] ${method} ${url} ${status} ${ms}ms`),
});

export default function VTOPClient(): HttpClient {
  return ChennaiClient;
}

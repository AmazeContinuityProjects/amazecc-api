import axios, { AxiosInstance } from "axios";
import { vitHttpsAgent } from "@/lib/vitTls";

const agent = vitHttpsAgent();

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

const ChennaiClient: AxiosInstance = axios.create({
  baseURL: getVtopBaseUrl(),
  headers: {
    "User-Agent": "Mozilla/5.0 ...",
    Accept: "text/html,application/xhtml+xml",
  },
  httpsAgent: agent,
  withCredentials: true,
  timeout: 20000,
});

// One line per upstream call so latency work is data-driven:
//   [vtop] POST /vtop/processViewStudentAttendance 200 1234ms
type TimedConfig = { _startedAt?: number };
function logCall(config: TimedConfig | undefined, status: number): void {
  if (!config) return;
  const method = ((config as { method?: string }).method ?? "?").toUpperCase();
  const url = (config as { url?: string }).url ?? "?";
  const ms = config._startedAt ? Math.round(performance.now() - config._startedAt) : -1;
  console.log(`[vtop] ${method} ${url} ${status} ${ms}ms`);
}

ChennaiClient.interceptors.request.use((config) => {
  (config as TimedConfig)._startedAt = performance.now();
  return config;
});
ChennaiClient.interceptors.response.use(
  (response) => {
    logCall(response.config as TimedConfig, response.status);
    return response;
  },
  (error) => {
    logCall(error?.config as TimedConfig | undefined, error?.response?.status ?? 0);
    return Promise.reject(error);
  }
);

export default function VTOPClient(): AxiosInstance {
  return ChennaiClient;
}
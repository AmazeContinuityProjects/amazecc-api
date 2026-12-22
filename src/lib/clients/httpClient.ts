/**
 * Fetch-based HTTP client used by the VTOP/LMS/Vitol clients.
 *
 * undici (Node's fetch engine) does the transport; this wrapper keeps the
 * axios-shaped surface the route code already uses: `client.post(url, body,
 * { headers })` resolving to `{ data, status, headers, config }`, JSON
 * auto-parsing, axios-like errors with `response`, and `validateStatus` /
 * `maxRedirects` / `responseType` options.
 */
import { inspect } from "node:util";
import { Agent, fetch as undiciFetch } from "undici";
import type { Headers as UndiciHeaders, RequestInit as UndiciRequestInit } from "undici";
import { connectVit } from "@/lib/vitConnect";
import { vitProxyUrl, vitTlsOptions } from "@/lib/vitTls";

export interface HttpRequestConfig {
  headers?: Record<string, string | string[] | undefined>;
  timeout?: number;
  /** 0 disables redirects (the 3xx response is returned instead). */
  maxRedirects?: number;
  validateStatus?: (status: number) => boolean;
  responseType?: "json" | "text" | "arraybuffer";
  params?: Record<string, string | number | boolean | undefined | null>;
}

/**
 * Axios-like response headers: lowercase keys, `set-cookie` as an array.
 * `any` matches what axios gave callers for the value type.
 */
export type HttpHeaders = Record<string, any>;

export interface HttpResponse<T = any> {
  data: T;
  status: number;
  statusText: string;
  headers: HttpHeaders;
  config: { url: string; method: string; data?: unknown; headers: Record<string, string> };
}

export class HttpError extends Error {
  /** Compatibility marker: existing code (publicError) checks this like AxiosError. */
  readonly isAxiosError = true;
  response?: HttpResponse;
  config?: HttpResponse["config"];
  code?: string;

  constructor(message: string, init: { response?: HttpResponse; config?: HttpResponse["config"]; code?: string } = {}) {
    super(message);
    this.name = "HttpError";
    this.response = init.response;
    this.config = init.config;
    this.code = init.code;
  }
}

export interface HttpClient {
  get<T = any>(url: string, config?: HttpRequestConfig): Promise<HttpResponse<T>>;
  post<T = any>(url: string, data?: unknown, config?: HttpRequestConfig): Promise<HttpResponse<T>>;
  put<T = any>(url: string, data?: unknown, config?: HttpRequestConfig): Promise<HttpResponse<T>>;
  delete<T = any>(url: string, config?: HttpRequestConfig): Promise<HttpResponse<T>>;
}

/** Drop the query string and fragment: VTOP puts session identifiers there. */
function pathOnly(url: unknown): string {
  return typeof url === "string" ? url.replace(/[?#][^]*$/, "") : "";
}

// Printing a raw HttpError would dump the request headers (Cookie) and body.
// Give it a log form that keeps only what helps debugging.
Object.defineProperty(HttpError.prototype, inspect.custom, {
  configurable: true,
  enumerable: false,
  value(this: HttpError): string {
    const method = this.config?.method?.toUpperCase() ?? "";
    const target = `${method} ${pathOnly(this.config?.url)}`.trim();
    const detail = [target, this.response?.status && `status ${this.response.status}`, this.code]
      .filter(Boolean)
      .join(", ");
    const frames = (this.stack ?? "")
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .join("\n");
    return `HttpError: ${this.message}${detail ? ` (${detail})` : ""}${frames ? `\n${frames}` : ""}`;
  },
});

export interface HttpClientOptions {
  baseURL?: string;
  headers?: Record<string, string>;
  timeout?: number;
  /** One line per upstream call, e.g. the `[vtop]` timing log. */
  log?: (method: string, url: string, status: number, ms: number) => void;
}

// VIT's cert chain is pinned (see vitTls.ts); undici reuses connections per
// origin by default, which is the keep-alive this API wants. When
// VIT_PROXY_URL is set, traffic goes through that HTTP CONNECT proxy with the
// same direct fallback as the other VIT clients.
const proxyUrl = vitProxyUrl();
const tlsOptions = vitTlsOptions();
const vitAgent = proxyUrl
  ? new Agent({
      connect: ({ hostname, port, servername }, callback) => {
        connectVit(proxyUrl, {
          host: hostname,
          port: Number(port) || 443,
          servername: servername || hostname,
          ...tlsOptions,
        }).then(
          (socket) => callback(null, socket),
          (err: Error) => callback(err, null)
        );
      },
    })
  : new Agent({ connect: { ...tlsOptions } });

function toHeaders(headers: UndiciHeaders): HttpHeaders {
  const out: HttpHeaders = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  const setCookie = headers.getSetCookie?.();
  if (setCookie?.length) out["set-cookie"] = setCookie;
  return out;
}

function buildUrl(baseURL: string | undefined, url: string, params?: HttpRequestConfig["params"]): string {
  const full = /^https?:\/\//i.test(url) ? url : `${(baseURL ?? "").replace(/\/+$/, "")}${url.startsWith("/") ? "" : "/"}${url}`;
  if (!params) return full;
  const u = new URL(full);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  }
  return u.toString();
}

function parseData(text: string): unknown {
  // axios always attempts JSON parsing; HTML simply fails and stays a string.
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  async function request<T>(
    method: string,
    url: string,
    data?: unknown,
    config: HttpRequestConfig = {}
  ): Promise<HttpResponse<T>> {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...options.headers, ...config.headers })) {
      if (value === undefined) continue;
      headers[key] = Array.isArray(value) ? value.join("; ") : value;
    }
    const fullUrl = buildUrl(options.baseURL, url, config.params);
    const startedAt = performance.now();

    let body: UndiciRequestInit["body"];
    if (data !== undefined && data !== null) {
      if (
        typeof data === "string" ||
        data instanceof URLSearchParams ||
        data instanceof FormData ||
        data instanceof Blob ||
        data instanceof ArrayBuffer ||
        ArrayBuffer.isView(data)
      ) {
        body = data as UndiciRequestInit["body"];
      } else {
        body = JSON.stringify(data);
        if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
          headers["Content-Type"] = "application/json";
        }
      }
    }

    const timeout = config.timeout ?? options.timeout;
    let res;
    try {
      res = await undiciFetch(fullUrl, {
        method,
        headers,
        body,
        dispatcher: vitAgent,
        redirect: config.maxRedirects === 0 ? "manual" : "follow",
        signal: timeout ? AbortSignal.timeout(timeout) : undefined,
      });
    } catch (err: unknown) {
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      const code = cause?.code;
      const message = cause?.message ?? (err instanceof Error ? err.message : String(err));
      const ms = Math.round(performance.now() - startedAt);
      options.log?.(method, url, 0, ms);
      throw new HttpError(message, { code, config: { url, method, data, headers } });
    }

    const ms = Math.round(performance.now() - startedAt);
    options.log?.(method, url, res.status, ms);

    const responseHeaders = toHeaders(res.headers);
    const contentType = res.headers.get("content-type") ?? "";
    let responseData: unknown;
    if (config.responseType === "arraybuffer") {
      responseData = Buffer.from(await res.arrayBuffer());
    } else {
      const text = await res.text();
      responseData = config.responseType === "text" ? text : parseData(text);
    }

    const response: HttpResponse = {
      data: responseData,
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
      config: { url, method, data, headers },
    };

    const accepted = config.validateStatus
      ? config.validateStatus(res.status)
      : res.status >= 200 && res.status < 300;
    if (!accepted) {
      throw new HttpError(`Request failed with status code ${res.status}`, {
        response,
        config: response.config,
        code: res.status >= 500 ? "ERR_BAD_RESPONSE" : "ERR_BAD_REQUEST",
      });
    }

    return response as HttpResponse<T>;
  }

  return {
    get: (url, config) => request("GET", url, undefined, config),
    post: (url, data, config) => request("POST", url, data, config),
    put: (url, data, config) => request("PUT", url, data, config),
    delete: (url, config) => request("DELETE", url, undefined, config),
  };
}

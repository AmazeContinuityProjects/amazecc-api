import { inspect } from "node:util";
import { AxiosError } from "axios";

/** Drop the query string and fragment: VTOP puts session identifiers there. */
function pathOnly(url: unknown): string {
  return typeof url === "string" ? url.replace(/[?#][^]*$/, "") : "";
}

/**
 * Printing a raw AxiosError dumps the whole request, including the student's
 * VTOP session cookie and form body. Give the class its own log form so every
 * console call (including nested `cause`s) prints only what helps debugging.
 * Import this once, before any route runs.
 */
Object.defineProperty(AxiosError.prototype, inspect.custom, {
  configurable: true,
  enumerable: false,
  value(this: AxiosError): string {
    const method = this.config?.method?.toUpperCase() ?? "";
    const target = `${method} ${pathOnly(this.config?.url)}`.trim();
    const detail = [target, this.response?.status && `status ${this.response.status}`, this.code]
      .filter(Boolean)
      .join(", ");
    const frames = (this.stack ?? "")
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .join("\n");
    return `AxiosError: ${this.message}${detail ? ` (${detail})` : ""}${frames ? `\n${frames}` : ""}`;
  },
});

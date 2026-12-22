/**
 * Hono server entry (replaces the Next.js server).
 *
 * All API routes are mounted from the generated manifest; shared CORS/security
 * headers and startup checks mirror the old Next middleware and
 * instrumentation.
 */
import "dotenv/config";
import "./lib/redactAxiosErrors";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { apiHeaders, limitBody } from "./hono/middleware";
import { mountRoutes } from "./hono/routes.generated";
import { runStartupChecks } from "./hono/startup";
import { warmDbPool } from "./lib/db";

const app = new Hono();

app.use("*", apiHeaders);
app.use("*", limitBody);
mountRoutes(app);

// Pages: the docs UI lives on the external docs site now, so the app only
// redirects (matching the old / -> /docs then docs page behavior).
app.get("/", (c) => c.redirect("/docs"));
app.get("/docs", (c) => c.redirect("https://docs.amazecc.com"));

app.notFound((c) => c.text("Not Found", 404));

app.get("/healthz", (c) => c.json({ ok: true }));

const port = Number(process.env.PORT || 3000);

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  console.log(`Hono server listening on http://0.0.0.0:${info.port}`);
});

void runStartupChecks();
void warmDbPool();

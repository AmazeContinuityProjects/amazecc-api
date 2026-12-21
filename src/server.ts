/**
 * Hono server entry (replaces the Next.js server).
 *
 * All API routes are mounted from the generated manifest; shared CORS/security
 * headers and startup checks mirror the old Next middleware and
 * instrumentation.
 */
import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { apiHeaders } from "./hono/middleware";
import { mountRoutes } from "./hono/routes.generated";
import { runStartupChecks } from "./hono/startup";

const app = new Hono();

app.use("*", apiHeaders);
mountRoutes(app);

app.get("/healthz", (c) => c.json({ ok: true }));

const port = Number(process.env.PORT || 3000);

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  console.log(`Hono server listening on http://0.0.0.0:${info.port}`);
});

void runStartupChecks();

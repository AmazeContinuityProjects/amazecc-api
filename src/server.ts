/**
 * Entry point. Runs the API in this process, or in API_PROCESSES copies that
 * share the port so parsing VTOP pages can use more than one processor core.
 */
import "dotenv/config";
import cluster from "node:cluster";
import { processCount, startWorkers } from "./hono/processes";

const processes = processCount();
if (cluster.isPrimary && processes > 1) startWorkers(processes);
else void import("./app");

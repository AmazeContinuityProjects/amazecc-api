import cluster from "node:cluster";

/** How many copies of the API to run. One unless API_PROCESSES says otherwise. */
export function processCount(): number {
  const n = Number.parseInt(process.env.API_PROCESSES ?? "", 10);
  return n > 0 ? n : 1;
}

/** Limits set for the whole server, divided between its copies. */
export function sharedLimits(processes: number, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const split = (name: string, fallback: number) => {
    const total = Number.parseInt(env[name] ?? "", 10);
    return String(Math.max(1, Math.floor((total > 0 ? total : fallback) / processes)));
  };
  return {
    VTOP_MAX_LANES: split("VTOP_MAX_LANES", 100),
    PG_POOL_MAX: split("PG_POOL_MAX", 5),
    VIT_RELAY_MAX: split("VIT_RELAY_MAX", 100),
  };
}

export function startWorkers(processes: number): void {
  const env = sharedLimits(processes);
  for (let i = 0; i < processes; i++) cluster.fork(env);

  // Rate-limit hits counted by one copy are passed on to the others.
  cluster.on("message", (from, message) => {
    for (const worker of Object.values(cluster.workers ?? {})) {
      if (worker && worker !== from && worker.isConnected()) worker.send(message);
    }
  });

  cluster.on("exit", (worker, code, signal) => {
    console.error(`[server] copy ${worker.id} stopped (${signal ?? code}); starting another`);
    // The pause keeps a copy that cannot start from restarting in a tight loop.
    setTimeout(() => cluster.fork(env), 1000);
  });
}

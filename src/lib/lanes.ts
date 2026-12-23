/**
 * A shared limit on how many requests to one upstream run at once.
 *
 * Requests over the limit wait. Waiting requests are served round-robin by
 * `key` (one per student session), so a sync with many requests cannot hold up
 * everyone behind it. A request that waits longer than `maxWaitMs` fails with
 * `LaneBusyError` instead of holding the caller forever.
 */
export class LaneBusyError extends Error {
  constructor() {
    super("VTOP is busy right now. Please try again in a minute.");
    this.name = "LaneBusyError";
  }
}

export interface LaneOptions {
  size: number;
  maxWaitMs: number;
  /** Called when a request has to wait, at most once per `reportEveryMs`. */
  onBusy?: (state: { size: number; waiting: number }) => void;
  reportEveryMs?: number;
}

interface Waiter {
  start: () => void;
}

export function createLanes({ size, maxWaitMs, onBusy, reportEveryMs = 60_000 }: LaneOptions) {
  let active = 0;
  let waiting = 0;
  let lastReport = -Infinity;
  // Map order is the turn order: the first key is served next, then moves to the back.
  const queues = new Map<unknown, Waiter[]>();

  function acquire(key: unknown): Promise<void> {
    if (active < size) {
      active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        start: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        const queue = queues.get(key);
        const at = queue?.indexOf(waiter) ?? -1;
        if (!queue || at < 0) return;
        queue.splice(at, 1);
        if (queue.length === 0) queues.delete(key);
        waiting--;
        reject(new LaneBusyError());
      }, maxWaitMs);

      const queue = queues.get(key);
      if (queue) queue.push(waiter);
      else queues.set(key, [waiter]);
      waiting++;

      const now = performance.now();
      if (onBusy && now - lastReport >= reportEveryMs) {
        lastReport = now;
        onBusy({ size, waiting });
      }
    });
  }

  function release(): void {
    const next = queues.entries().next();
    if (next.done) {
      active--;
      return;
    }
    // Hand the lane straight to the next waiter; `active` stays the same.
    const [key, queue] = next.value;
    const waiter = queue.shift()!;
    queues.delete(key);
    if (queue.length > 0) queues.set(key, queue);
    waiting--;
    waiter.start();
  }

  return {
    async run<T>(key: unknown, work: () => Promise<T>): Promise<T> {
      await acquire(key);
      try {
        return await work();
      } finally {
        release();
      }
    },
    stats: () => ({ size, active, waiting }),
  };
}

export type Lanes = ReturnType<typeof createLanes>;

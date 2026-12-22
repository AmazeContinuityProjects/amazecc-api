const RETRY_DELAYS_MS = [5_000, 30_000, 120_000];

const CONNECTION_ERROR =
  /timeout exceeded when trying to connect|Connection terminated|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND/;

function isConnectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return CONNECTION_ERROR.test(`${(err as NodeJS.ErrnoException).code ?? ""} ${err.message}`);
}

/**
 * Run an idempotent database task, retrying only when the connection itself
 * failed. Retries live in memory, so a restart during the wait loses them.
 */
export async function retryOnConnectionError<T>(
  label: string,
  task: () => Promise<T>,
  delaysMs: readonly number[] = RETRY_DELAYS_MS,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await task();
      if (attempt > 0) console.log(`${label} succeeded on retry ${attempt}`);
      return result;
    } catch (err: unknown) {
      if (attempt >= delaysMs.length || !isConnectionError(err)) throw err;
      console.warn(`${label} could not reach the database; retry ${attempt + 1} in ${delaysMs[attempt] / 1000}s`);
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
}

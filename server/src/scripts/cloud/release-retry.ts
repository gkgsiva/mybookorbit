import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';

// Heroku Postgres can take longer than the app's 5 s connect timeout to accept a connection from a
// fresh release dyno, so release-phase pools wait longer and the whole release is retried.
export const RELEASE_CONNECT_TIMEOUT_MS = 30_000;

const TRANSIENT =
  /connection timeout|connection terminated|timeout exceeded when trying to connect|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|the database system is starting up/i;

export function isTransientDbError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  return TRANSIENT.test(err.message) || (typeof code === 'string' && TRANSIENT.test(code));
}

export async function withDbRetry<T>(
  label: string,
  run: () => Promise<T>,
  options: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const attempts = options.attempts ?? 4;
  const delayMs = options.delayMs ?? 10_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      return await run();
    } catch (err) {
      if (attempt >= attempts || !isTransientDbError(err)) throw err;
      const errorClass = err instanceof Error ? err.constructor.name : typeof err;
      const message = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      console.warn(
        `[${label}] [fail] attempt=${attempt} durationMs=${Date.now() - started} errorClass=${errorClass} error="${message}" retryInMs=${delayMs * attempt} - database not reachable, retrying`,
      );
      await sleep(delayMs * attempt);
    }
  }
}

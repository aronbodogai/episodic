/**
 * GET /health on each Worker, for a status page. Every check runs in parallel with its own
 * timeout, and the answer lists each one's status and latency:
 *
 *   { status: 'ok' | 'degraded' | 'down', checks: { name: { status, critical, latencyMs, error? } }, version, time }
 *
 * A failed critical check means the Worker can't do its main job: status "down", HTTP 503. A failed
 * non-critical one means part of it is broken: status "degraded", still HTTP 200, so a monitor that
 * only looks at the status code alerts on outages and the page shows the rest from the body.
 *
 * Errors are short reasons written here ("answered 401", "timed out after 3000 ms"), never a
 * dependency's own message; those go to the logs. Each isolate keeps its last report for
 * CACHE_MS and shares a run in progress, so polling can't multiply requests to Supabase, TMDB or
 * GitHub.
 */

export interface Check {
  /** Failing makes the whole Worker "down" (503) rather than "degraded". */
  critical: boolean;
  /** Throws when the dependency is unhealthy. A HealthError's message is shown as the reason. */
  run(signal: AbortSignal): Promise<void>;
  timeoutMs?: number;
}

/** A failure whose message is safe to show on a public status page. */
export class HealthError extends Error {}

export interface CheckResult {
  status: 'ok' | 'down';
  critical: boolean;
  latencyMs: number;
  error?: string;
}

export interface HealthReport {
  status: 'ok' | 'degraded' | 'down';
  checks: Record<string, CheckResult>;
  /** The deployed Worker version (CF_VERSION_METADATA), or null where the binding is missing. */
  version: string | null;
  time: string;
}

export const TIMEOUT_MS = 3000;
export const CACHE_MS = 15_000;

/** The public Supabase function every health check calls: a lookup that finds nothing. */
const NO_FEED = '00000000-0000-0000-0000-000000000000';

function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, ...fields }));
}

async function runCheck(name: string, check: Check): Promise<CheckResult> {
  const timeoutMs = check.timeoutMs ?? TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: aborting can make the check reject too, and the race keeps whichever is first.
      reject(new HealthError(`timed out after ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });
  const start = Date.now();
  try {
    await Promise.race([check.run(controller.signal), timeout]);
    return { status: 'ok', critical: check.critical, latencyMs: Date.now() - start };
  } catch (error) {
    const reason = error instanceof HealthError ? error.message : 'check failed';
    log('health_check_failed', { check: name, reason, message: error instanceof Error ? error.message : String(error) });
    return { status: 'down', critical: check.critical, latencyMs: Date.now() - start, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

export async function runChecks(checks: Record<string, Check>, version: string | null, now = new Date()): Promise<HealthReport> {
  const results = Object.fromEntries(await Promise.all(Object.entries(checks).map(async ([name, check]) => [name, await runCheck(name, check)])));
  const failed = Object.values<CheckResult>(results).filter((r) => r.status === 'down');
  const status = failed.some((r) => r.critical) ? 'down' : failed.length > 0 ? 'degraded' : 'ok';
  return { status, checks: results, version, time: now.toISOString() };
}

/** 503 when down, 200 otherwise. Never cached downstream: the isolate already keeps the report briefly. */
export function healthResponse(report: HealthReport, request: Request, headers: Record<string, string> = {}): Response {
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(report), {
    status: report.status === 'down' ? 503 : 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

/**
 * Runs `run` at most once per `ttlMs` in this isolate; requests in between, and requests while a
 * run is in progress, get the same report. `clear` is for tests.
 */
export function cachedHealth<E>(run: (env: E) => Promise<HealthReport>, ttlMs = CACHE_MS) {
  let cached: { at: number; report: Promise<HealthReport> } | null = null;
  const get = (env: E, now = Date.now()): Promise<HealthReport> => {
    if (!cached || now - cached.at >= ttlMs) {
      const report = run(env);
      cached = { at: now, report };
      report.catch(() => {
        if (cached?.report === report) cached = null;
      });
    }
    return cached.report;
  };
  return Object.assign(get, { clear: () => void (cached = null) });
}

/** Fails, without naming them, when any of these secrets or variables is empty. */
export function configured(critical: boolean, values: Record<string, string | undefined>): Check {
  return {
    critical,
    async run() {
      const missing = Object.entries(values)
        .filter(([, value]) => !value?.trim())
        .map(([name]) => name);
      if (missing.length === 0) return;
      log('health_config_missing', { missing });
      throw new HealthError(`${missing.length} of ${Object.keys(values).length} not set`);
    },
  };
}

/** Fails unless the request answers 2xx. */
export function reachable(critical: boolean, doFetch: typeof fetch, url: string, init: RequestInit = {}): Check {
  return {
    critical,
    async run(signal) {
      let res: Response;
      try {
        res = await doFetch(url, { ...init, signal });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new HealthError('unreachable');
      }
      await res.body?.cancel();
      if (!res.ok) throw new HealthError(`answered ${res.status}`);
    },
  };
}

/** TMDB answers with this token: a small, unmetered endpoint. */
export function tmdb(critical: boolean, doFetch: typeof fetch, baseUrl: string, token: string | undefined): Check {
  if (!token) {
    return {
      critical,
      async run() {
        throw new HealthError('no token');
      },
    };
  }
  return reachable(critical, doFetch, `${baseUrl}/configuration`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
}

/** Supabase's API and database answer a public function with the public key. */
export function supabase(critical: boolean, doFetch: typeof fetch, url: string, publishableKey: string): Check {
  return supabaseRpc(critical, doFetch, url, publishableKey, 'calendar_feed', { feed_token: NO_FEED });
}

export function supabaseRpc(
  critical: boolean,
  doFetch: typeof fetch,
  url: string,
  publishableKey: string,
  name: string,
  args: Record<string, unknown>,
): Check {
  return reachable(critical, doFetch, `${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(args),
  });
}

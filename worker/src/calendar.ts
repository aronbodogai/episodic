import { cachedHealth, healthResponse, runChecks, supabase } from './health.ts';

/**
 * Serves Plus calendar feeds at calendar.episodic.aroncreates.com/<token>.ics.
 *
 * Devices save the calendar to Supabase (public.publish_calendar). Calendar apps can't sign in,
 * so the secret token in the link is the key, and Supabase only hands out a feed while its owner
 * has Plus (public.calendar_feed). Nothing is stored here. GET /health checks that Supabase
 * answers (see health.ts).
 */

export interface CalendarDeps {
  SUPABASE_URL: string;
  /** The project's publishable key: public, the same one the app ships with. */
  SUPABASE_PUBLISHABLE_KEY: string;
  fetch: typeof fetch;
  CF_VERSION_METADATA?: { id: string };
}

/** Every feed comes from Supabase, so it's the one critical check. */
export const calendarHealth = cachedHealth((env: CalendarDeps) =>
  runChecks({ supabase: supabase(true, env.fetch, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY) }, env.CF_VERSION_METADATA?.id ?? null),
);

const LINK = /^\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.ics)?$/i;

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });

export async function handleCalendar(request: Request, env: CalendarDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text('Method not allowed.', 405);
  if (new URL(request.url).pathname === '/health') return healthResponse(await calendarHealth(env), request, { 'X-Robots-Tag': 'noindex' });
  const token = LINK.exec(new URL(request.url).pathname)?.[1];
  if (!token) return text('Not found.', 404);

  let ics: string | null;
  try {
    const res = await env.fetch(`${env.SUPABASE_URL}/rest/v1/rpc/calendar_feed`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ feed_token: token.toLowerCase() }),
    });
    if (!res.ok) throw new Error(`Supabase answered ${res.status}`);
    ics = (await res.json()) as string | null;
  } catch (error) {
    console.log(JSON.stringify({ event: 'calendar_failed', message: error instanceof Error ? error.message : String(error) }));
    return text('The calendar is unavailable right now. Your calendar app tries again later.', 502);
  }
  // Unknown link, a link that was replaced, or an account without Plus.
  if (!ics) return text('Not found.', 404);

  return new Response(request.method === 'HEAD' ? null : ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="episodic.ics"',
      // Calendar apps check every few hours at most; this keeps repeat checks cheap.
      'Cache-Control': 'private, max-age=900',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
}

interface CalendarEnv {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

export default {
  fetch: (request, env) => handleCalendar(request, { ...env, fetch: (input, init) => fetch(input, { signal: AbortSignal.timeout(10_000), ...init }) }),
} satisfies ExportedHandler<CalendarEnv>;

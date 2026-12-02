import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  localhostAllowedHostnames,
  requireBearerAuth,
  validateHostHeader,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';

import { cachedHealth, healthResponse, runChecks, supabase, tmdb } from './health.ts';
import { buildServer } from './mcp-tools.ts';

/**
 * Episodic's MCP server, at mcp.episodic.aroncreates.com/mcp, so AI agents can search TMDB's
 * catalog and the signed-in person's own library.
 *
 * Sign-in is Supabase Auth's OAuth 2.1 server: the agent finds it through the protected resource
 * metadata below, the person approves it on episodic.aroncreates.com/oauth/consent (the web app's
 * consent screen), and Supabase issues an access token for that person. Every request to /mcp
 * carries that token, which this Worker checks with Supabase before running anything. Library
 * reads go to Supabase with the same token, so row level security decides what the agent sees:
 * only that person's rows, and only while they have Plus. Agent tokens are read-only in the
 * database (public.check_request), and every tool here only reads.
 *
 * Routes:
 *   POST /mcp                                         MCP over Streamable HTTP (stateless)
 *   GET  /.well-known/oauth-protected-resource[/mcp]  where to sign in (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server      Supabase's own metadata, for older clients
 *   GET  /health                                      what the server depends on (see health.ts)
 *
 * The tools themselves are in mcp-tools.ts.
 */

export interface McpDeps {
  SUPABASE_URL: string;
  /** The project's publishable key: public, the same one the app ships with. */
  SUPABASE_PUBLISHABLE_KEY: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  fetch: typeof fetch;
  CF_VERSION_METADATA?: { id: string };
}

const MCP_PATH = '/mcp';
/** Hosts this server answers to, so a page can't reach a local copy through DNS rebinding. */
const ALLOWED_HOSTS = ['mcp.episodic.aroncreates.com', ...localhostAllowedHostnames()];
const RESOURCE_METADATA_PATHS = ['/.well-known/oauth-protected-resource', `/.well-known/oauth-protected-resource${MCP_PATH}`];

export const mcpHealth = cachedHealth((env: McpDeps) =>
  runChecks(
    {
      supabase: supabase(true, env.fetch, env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY),
      tmdb: tmdb(true, env.fetch, env.TMDB_BASE_URL, env.TMDB_READ_TOKEN),
    },
    env.CF_VERSION_METADATA?.id ?? null,
  ),
);

/** The claims this server reads from a Supabase access token. */
interface TokenClaims {
  sub?: string;
  exp?: number;
  client_id?: string;
  scope?: string;
}

/** Reads a JWT's claims without checking its signature: Supabase checks the token itself. */
export function readClaims(token: string): TokenClaims | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0)))) as unknown;
    return claims && typeof claims === 'object' ? (claims as TokenClaims) : null;
  } catch {
    return null;
  }
}

/**
 * Accepts only tokens from Supabase's OAuth server (they carry the agent's `client_id`), so the
 * app's own sessions can't be pasted into an agent, and asks Supabase whether the token is still
 * good: a session that was signed out or an account that was deleted fails there.
 */
export function supabaseVerifier(env: McpDeps): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token) {
      const claims = readClaims(token);
      if (!claims?.sub || !claims.exp) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Not a Supabase access token.');
      if (!claims.client_id) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Connect through OAuth: app sessions are not accepted here.');
      }
      let res: Response;
      try {
        res = await env.fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
      } catch {
        throw new OAuthError(OAuthErrorCode.TemporarilyUnavailable, 'Supabase is unavailable.');
      }
      if (res.status === 401 || res.status === 403) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is expired or was revoked.');
      }
      if (!res.ok) throw new OAuthError(OAuthErrorCode.ServerError, `Supabase answered ${res.status}.`);
      const user = (await res.json()) as { id?: string };
      if (user.id !== claims.sub) throw new OAuthError(OAuthErrorCode.InvalidToken, 'The token is for a different user.');
      return {
        token,
        clientId: claims.client_id,
        scopes: (claims.scope ?? '').split(' ').filter(Boolean),
        expiresAt: claims.exp,
        extra: { userId: claims.sub },
      };
    },
  };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version',
};

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

/** RFC 9728: the token comes from Supabase Auth, and goes in the Authorization header. */
export function resourceMetadata(origin: string, env: McpDeps) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [`${env.SUPABASE_URL}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'Episodic',
    resource_documentation: 'https://episodic.aroncreates.com/support',
  };
}

export async function handleMcp(request: Request, env: McpDeps): Promise<Response> {
  const url = new URL(request.url);
  // Workers always sees a Host header; a bare Request (as in tests) only has the URL.
  const host = validateHostHeader(request.headers.get('host') ?? url.host, ALLOWED_HOSTS);
  if (!host.ok) return Response.json({ jsonrpc: '2.0', error: { code: -32000, message: host.message }, id: null }, { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (url.pathname === '/health') return healthResponse(await mcpHealth(env), request);

  if (RESOURCE_METADATA_PATHS.includes(url.pathname)) {
    if (request.method !== 'GET') return withCors(new Response('Method not allowed.', { status: 405, headers: { Allow: 'GET' } }));
    return withCors(Response.json(resourceMetadata(url.origin, env), { headers: { 'Cache-Control': 'public, max-age=3600' } }));
  }

  // Clients written before RFC 9728 look for the authorization server here; it's Supabase's.
  if (url.pathname === '/.well-known/oauth-authorization-server') {
    const res = await env.fetch(`${env.SUPABASE_URL}/.well-known/oauth-authorization-server/auth/v1`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return withCors(new Response('Sign-in is unavailable right now.', { status: 502 }));
    return withCors(new Response(await res.text(), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } }));
  }

  if (url.pathname !== MCP_PATH) return new Response('Not found.', { status: 404 });

  const gate = requireBearerAuth({
    verifier: supabaseVerifier(env),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(MCP_PATH, url.origin)),
  });
  const auth = await gate(request);
  if (auth instanceof Response) return withCors(auth);

  const handler = createMcpHandler(() => buildServer(env, auth), {
    onerror: (error) => console.log(JSON.stringify({ event: 'mcp_error', message: error.message })),
  });
  return withCors(await handler.fetch(request, { authInfo: auth }));
}

interface McpEnv {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  TMDB_BASE_URL: string;
  TMDB_READ_TOKEN: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

export default {
  fetch: (request, env) => handleMcp(request, { ...env, fetch: (input, init) => fetch(input, init) }),
} satisfies ExportedHandler<McpEnv>;

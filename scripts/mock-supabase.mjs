// A stand-in for Supabase Auth on localhost, for end-to-end runs without a real project.
// It covers only the calls the app makes. Users live in memory and reset on restart.
// "Emails" are printed here and listed at GET http://localhost:54321/_mail.
// "Continue with Google" lands on a fake account chooser instead of Google.
// Cloud sync (Plus): every account has Plus except emails starting with "free". The cloud
// library keeps the same newest-change-wins rule as public.sync_push in supabase/migrations.
// Passkeys are stored as the browser sends them and never checked cryptographically.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 54321);
// Like the Redirect URLs list in the Supabase dashboard.
const ALLOWED_REDIRECTS = [/^http:\/\/localhost:\d+\//, /^episodic:\/\//, /^exp:\/\//];

const users = new Map(); // email -> user
const accessTokens = new Map(); // token -> email
const refreshTokens = new Map(); // token -> email
const oauthFlows = new Map(); // state -> { redirectTo, challenge, method }
const authCodes = new Map(); // code -> { email, challenge, method }
const mail = [];
const cloud = new Map(); // user id -> { tracked: Map, watched_episodes: Map }
const calendars = new Map(); // user id -> { token, ics }
const oauthDecisions = new Map(); // authorization id -> redirect URL after a decision
const oauthGrants = new Map(); // email -> { granted_at } once approved
const passkeys = new Map(); // credential id -> { id, email, friendly_name, created_at, last_used_at }
const challenges = new Map(); // challenge id -> { kind, email }
let lastStamp = 0;

const now = () => new Date().toISOString();
const b64url = (value) => Buffer.from(value).toString('base64url');
const fail = (status, code, msg) => [status, { code: status, error_code: code, msg }];
const weakPassword = () => [
  422,
  { code: 422, error_code: 'weak_password', msg: 'Password should be at least 8 characters.', weak_password: { reasons: ['length'] } },
];

function createUser(email, provider, password = null) {
  const user = {
    id: randomUUID(),
    email,
    password,
    providers: [provider],
    createdAt: now(),
    confirmedAt: provider === 'email' ? null : now(),
    lastSignInAt: null,
    codes: {},
    links: {},
  };
  users.set(email, user);
  return user;
}

function publicUser(user) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    email_confirmed_at: user.confirmedAt,
    confirmed_at: user.confirmedAt,
    phone: '',
    last_sign_in_at: user.lastSignInAt,
    app_metadata: { provider: user.providers[0], providers: user.providers },
    user_metadata: {},
    identities: user.providers.map((provider) => ({
      identity_id: randomUUID(),
      id: user.id,
      user_id: user.id,
      identity_data: { email: user.email, sub: user.id },
      provider,
      email: user.email,
      created_at: user.createdAt,
      updated_at: now(),
      last_sign_in_at: user.lastSignInAt,
    })),
    created_at: user.createdAt,
    updated_at: now(),
    is_anonymous: false,
  };
}

const isPlus = (user) => !!user && !user.email.startsWith('free');

function cloudOf(user) {
  if (!cloud.has(user.id)) cloud.set(user.id, { tracked: new Map(), watched_episodes: new Map() });
  return cloud.get(user.id);
}

/** Like Postgres: a server timestamp for every write, always later than the one before. */
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString().replace('Z', '+00:00');
}

const KEYS = { tracked: ['type', 'tmdb_id'], watched_episodes: ['show_id', 'season', 'episode'] };

function pushRows(table, store, rows) {
  for (const row of rows ?? []) {
    const key = KEYS[table].map((k) => row[k]).join(':');
    const existing = store.get(key);
    if (!existing || Date.parse(row.updated_at) >= Date.parse(existing.updated_at)) store.set(key, { ...row, synced_at: stamp() });
  }
}

/** GET /rest/v1/<table>?synced_at=gt.…&order=…&offset=…&limit=…, limited to the caller's rows like RLS. */
function readTable(table, user, query) {
  if (!isPlus(user)) return [200, []];
  const since = /^gt\.(.+)$/.exec(query.get('synced_at') ?? '')?.[1];
  const rows = [...cloudOf(user)[table].values()]
    .filter((r) => !since || Date.parse(r.synced_at) > Date.parse(since))
    .sort((a, b) => Date.parse(a.synced_at) - Date.parse(b.synced_at) || KEYS[table].reduce((d, k) => d || (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0), 0));
  const offset = Number(query.get('offset') ?? 0);
  const limit = Number(query.get('limit') ?? rows.length);
  return [200, rows.slice(offset, offset + limit)];
}

function session(user) {
  user.lastSignInAt = now();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const claims = { sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: exp - 3600, exp };
  const accessToken = [b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), b64url(JSON.stringify(claims)), b64url(randomBytes(16))].join('.');
  const refreshToken = randomBytes(12).toString('hex');
  accessTokens.set(accessToken, user.email);
  refreshTokens.set(refreshToken, user.email);
  return { access_token: accessToken, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refreshToken, user: publicUser(user) };
}

// Emails carry a code and, like Supabase's default templates, a link. The link verifies the
// code and redirects with ?code= when the request had a PKCE challenge, or tokens otherwise.
function sendCode(user, kind, query, body) {
  const code = String(randomInt(100000, 1000000));
  user.codes[kind] = code;
  const redirectTo = query.get('redirect_to');
  user.links[kind] = { redirectTo, challenge: body.code_challenge ?? null, method: body.code_challenge_method ?? null };
  const link = redirectTo
    ? `http://localhost:${PORT}/auth/v1/verify?token=${code}&type=${kind}&redirect_to=${encodeURIComponent(redirectTo)}`
    : null;
  mail.unshift({ to: user.email, kind, code, link, at: now() });
  console.log(`[mail] ${kind} code for ${user.email}: ${code}${link ? ` link: ${link}` : ''}`);
}

const emailOf = (body) => String(body.email ?? '').trim().toLowerCase();

const routes = {
  'GET /auth/v1/settings': () => [
    200,
    { external: { email: true, google: true, apple: true }, disable_signup: false, mailer_autoconfirm: false, passkeys_enabled: true },
  ],

  'POST /auth/v1/passkeys/registration/options': ({ user }) => {
    if (!user) return fail(401, 'no_authorization', 'This endpoint requires a valid Bearer token');
    const challengeId = randomUUID();
    challenges.set(challengeId, { kind: 'registration', email: user.email });
    const existing = [...passkeys.entries()].filter(([, p]) => p.email === user.email);
    return [
      200,
      {
        challenge_id: challengeId,
        expires_at: Math.floor(Date.now() / 1000) + 300,
        options: {
          challenge: b64url(randomBytes(32)),
          rp: { name: 'Episodic', id: 'localhost' },
          user: { id: b64url(user.id), name: user.email, displayName: user.email },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
          excludeCredentials: existing.map(([credentialId]) => ({ type: 'public-key', id: credentialId })),
        },
      },
    ];
  },

  'POST /auth/v1/passkeys/registration/verify': ({ user, body }) => {
    const challenge = challenges.get(body.challenge_id);
    challenges.delete(body.challenge_id);
    if (!user || challenge?.kind !== 'registration' || challenge.email !== user.email) {
      return fail(400, 'webauthn_verification_failed', 'Passkey verification failed');
    }
    if (passkeys.has(body.credential?.id)) return fail(422, 'webauthn_credential_exists', 'Passkey already registered');
    const passkey = { id: randomUUID(), email: user.email, friendly_name: 'Mock passkey', created_at: now(), last_used_at: null };
    passkeys.set(body.credential.id, passkey);
    return [200, { id: passkey.id, friendly_name: passkey.friendly_name, created_at: passkey.created_at }];
  },

  'POST /auth/v1/passkeys/authentication/options': () => {
    const challengeId = randomUUID();
    challenges.set(challengeId, { kind: 'authentication' });
    return [
      200,
      {
        challenge_id: challengeId,
        expires_at: Math.floor(Date.now() / 1000) + 300,
        options: { challenge: b64url(randomBytes(32)), rpId: 'localhost', timeout: 60000, userVerification: 'preferred', allowCredentials: [] },
      },
    ];
  },

  'POST /auth/v1/passkeys/authentication/verify': ({ body }) => {
    const challenge = challenges.get(body.challenge_id);
    challenges.delete(body.challenge_id);
    const passkey = passkeys.get(body.credential?.id);
    const user = passkey && users.get(passkey.email);
    if (challenge?.kind !== 'authentication' || !user) return fail(400, 'webauthn_verification_failed', 'Passkey verification failed');
    passkey.last_used_at = now();
    return [200, session(user)];
  },

  'GET /auth/v1/passkeys': ({ user }) => {
    if (!user) return fail(401, 'no_authorization', 'This endpoint requires a valid Bearer token');
    const mine = [...passkeys.values()].filter((p) => p.email === user.email);
    return [200, mine.map(({ id, friendly_name, created_at, last_used_at }) => ({ id, friendly_name, created_at, last_used_at }))];
  },

  'DELETE /auth/v1/passkeys/:id': ({ user, params }) => {
    const entry = [...passkeys.entries()].find(([, p]) => p.id === params.id && p.email === user?.email);
    if (!entry) return fail(404, 'passkey_not_found', 'Passkey not found');
    passkeys.delete(entry[0]);
    return [200, {}];
  },

  'POST /auth/v1/signup': ({ body, query }) => {
    const email = emailOf(body);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'email_address_invalid', 'Email address is invalid');
    if (String(body.password ?? '').length < 8) return weakPassword();
    const existing = users.get(email);
    if (existing?.confirmedAt) {
      // Supabase hides that the address is taken: a placeholder user without identities, and no email.
      return [200, { ...publicUser({ ...existing, id: randomUUID() }), identities: [] }];
    }
    const user = existing ?? createUser(email, 'email');
    user.password = body.password;
    sendCode(user, 'signup', query, body);
    return [200, publicUser(user)];
  },

  'POST /auth/v1/token': ({ body, query }) => {
    const grant = query.get('grant_type');
    if (grant === 'password') {
      const user = users.get(emailOf(body));
      if (!user || !user.password || user.password !== body.password) return fail(400, 'invalid_credentials', 'Invalid login credentials');
      if (!user.confirmedAt) return fail(400, 'email_not_confirmed', 'Email not confirmed');
      return [200, session(user)];
    }
    if (grant === 'pkce') {
      const flow = authCodes.get(body.auth_code);
      authCodes.delete(body.auth_code);
      if (!flow) return fail(404, 'flow_state_not_found', 'invalid flow state, no valid flow state found');
      const verifier = String(body.code_verifier ?? '');
      const challenge = flow.method === 's256' ? createHash('sha256').update(verifier).digest('base64url') : verifier;
      if (challenge !== flow.challenge) return fail(400, 'bad_code_verifier', 'code challenge does not match previously saved code verifier');
      return [200, session(users.get(flow.email))];
    }
    if (grant === 'refresh_token') {
      const email = refreshTokens.get(body.refresh_token);
      refreshTokens.delete(body.refresh_token);
      const user = email ? users.get(email) : null;
      if (!user) return fail(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      return [200, session(user)];
    }
    return fail(400, 'validation_failed', `Unsupported grant_type ${grant}`);
  },

  'POST /auth/v1/verify': ({ body }) => {
    const user = users.get(emailOf(body));
    // "email" accepts the sign-up code or the password code, like the real server.
    const valid =
      user &&
      ((body.type === 'recovery' && user.codes.recovery === body.token) ||
        (body.type === 'email' && (user.codes.signup === body.token || user.codes.recovery === body.token)) ||
        (body.type === 'signup' && user.codes.signup === body.token));
    if (!valid) return fail(403, 'otp_expired', 'Token has expired or is invalid');
    user.codes = {};
    user.confirmedAt ??= now();
    return [200, session(user)];
  },

  'POST /auth/v1/resend': ({ body, query }) => {
    const user = users.get(emailOf(body));
    if (user && !user.confirmedAt) sendCode(user, 'signup', query, body);
    return [200, {}];
  },

  'POST /auth/v1/recover': ({ body, query }) => {
    const user = users.get(emailOf(body));
    if (user) sendCode(user, 'recovery', query, body);
    return [200, {}];
  },

  // The link in an email.
  'GET /auth/v1/verify': ({ query }) => {
    const type = query.get('type');
    const user = [...users.values()].find((u) => u.codes[type] && u.codes[type] === query.get('token'));
    const target = new URL(query.get('redirect_to') ?? 'http://localhost:8081/');
    if (!user) {
      target.searchParams.set('error', 'access_denied');
      target.searchParams.set('error_code', 'otp_expired');
      target.searchParams.set('error_description', 'Email link is invalid or has expired');
      return [303, null, null, { location: target.toString() }];
    }
    const link = user.links[type] ?? {};
    user.codes = {};
    user.confirmedAt ??= now();
    if (link.challenge) {
      const code = randomUUID();
      authCodes.set(code, { email: user.email, challenge: link.challenge, method: link.method });
      target.searchParams.set('code', code);
      return [303, null, null, { location: target.toString() }];
    }
    const s = session(user);
    target.hash = new URLSearchParams({
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_in: '3600',
      token_type: 'bearer',
      type,
    }).toString();
    return [303, null, null, { location: target.toString() }];
  },

  'GET /auth/v1/user': ({ user }) => (user ? [200, publicUser(user)] : fail(401, 'no_authorization', 'Invalid token')),

  'PUT /auth/v1/user': ({ user, body }) => {
    if (!user) return fail(401, 'no_authorization', 'Invalid token');
    if (body.password !== undefined) {
      if (String(body.password).length < 8) return weakPassword();
      if (body.password === user.password) return fail(422, 'same_password', 'New password should be different from the old password.');
      user.password = body.password;
      if (!user.providers.includes('email')) user.providers.push('email');
    }
    return [200, publicUser(user)];
  },

  'POST /auth/v1/logout': ({ token }) => {
    accessTokens.delete(token);
    return [204, null];
  },

  'GET /auth/v1/authorize': ({ query }) => {
    if (query.get('provider') !== 'google') return fail(400, 'validation_failed', 'Unsupported provider: provider is not enabled');
    const redirectTo = query.get('redirect_to') ?? '';
    if (!ALLOWED_REDIRECTS.some((pattern) => pattern.test(redirectTo))) {
      return fail(400, 'validation_failed', `redirect_to is not in the allow list: ${redirectTo}`);
    }
    const state = randomUUID();
    oauthFlows.set(state, { redirectTo, challenge: query.get('code_challenge'), method: query.get('code_challenge_method') });
    return [
      200,
      `<!doctype html><meta name="viewport" content="width=device-width"><title>Fake Google</title>
<body style="font-family:system-ui;max-width:360px;margin:48px auto;padding:0 16px">
<h1 style="font-size:22px">Fake Google</h1><p>Local test sign-in for Episodic. Nothing here talks to Google.</p>
<form action="/auth/v1/fake-google" method="get"><input type="hidden" name="state" value="${state}">
<label>Email <input name="email" value="tester@gmail.com" style="width:100%;padding:8px;margin:8px 0"></label>
<button style="padding:10px 16px">Continue</button></form>
<p><a href="/auth/v1/fake-google?state=${state}&amp;cancel=1">Cancel</a></p></body>`,
      'text/html',
    ];
  },

  'GET /auth/v1/fake-google': ({ query }) => {
    const flow = oauthFlows.get(query.get('state'));
    oauthFlows.delete(query.get('state'));
    if (!flow) return fail(400, 'flow_state_not_found', 'Unknown sign-in attempt');
    const target = new URL(flow.redirectTo);
    if (query.get('cancel')) {
      target.searchParams.set('error', 'access_denied');
      target.searchParams.set('error_description', 'The user cancelled the sign-in');
    } else {
      const email = String(query.get('email') ?? '').trim().toLowerCase();
      const user = users.get(email) ?? createUser(email, 'google');
      if (!user.providers.includes('google')) user.providers.push('google');
      user.confirmedAt ??= now();
      const code = randomUUID();
      authCodes.set(code, { email, challenge: flow.challenge, method: flow.method });
      target.searchParams.set('code', code);
    }
    return [302, null, null, { location: target.toString() }];
  },

  'POST /rest/v1/rpc/delete_my_account': ({ user }) => {
    if (!user) return [401, { message: 'Not signed in' }];
    users.delete(user.email);
    return [204, null];
  },

  'POST /rest/v1/rpc/is_plus': ({ user }) => (user ? [200, isPlus(user)] : [401, { message: 'Not signed in' }]),

  'POST /rest/v1/rpc/sync_push': ({ user, body }) => {
    if (!user) return [401, { message: 'Not signed in' }];
    if (!isPlus(user)) return [403, { code: '42501', message: 'new row violates row-level security policy for table "tracked"' }];
    const store = cloudOf(user);
    pushRows('tracked', store.tracked, body.titles);
    pushRows('watched_episodes', store.watched_episodes, body.episodes);
    return [204, null];
  },

  'GET /rest/v1/tracked': ({ user, query }) => (user ? readTable('tracked', user, query) : [401, { message: 'Not signed in' }]),
  'GET /rest/v1/watched_episodes': ({ user, query }) => (user ? readTable('watched_episodes', user, query) : [401, { message: 'Not signed in' }]),

  'POST /rest/v1/rpc/publish_calendar': ({ user, body }) => {
    if (!user) return [401, { message: 'Not signed in' }];
    if (!isPlus(user)) return [403, { code: '42501', message: 'Plus required' }];
    const feed = calendars.get(user.id) ?? (body.start ? { token: randomUUID() } : null);
    if (!feed) return [200, null];
    feed.ics = body.ics;
    calendars.set(user.id, feed);
    // Strings are sent as they are, so encode the JSON string the way PostgREST does.
    return [200, JSON.stringify(feed.token)];
  },

  'POST /rest/v1/rpc/reset_calendar_token': ({ user }) => {
    const feed = user && calendars.get(user.id);
    if (!feed) return [200, null];
    feed.token = randomUUID();
    return [200, JSON.stringify(feed.token)];
  },

  // The calendar a mock account published, for checking end-to-end runs.
  'GET /_calendar': ({ query }) => {
    const user = users.get(query.get('email') ?? '');
    const feed = user && calendars.get(user.id);
    return feed ? [200, feed.ics, 'text/calendar'] : [404, { message: 'No calendar' }];
  },

  'GET /_mail': () => [200, mail],

  // OAuth 2.1 server, for the consent screen (src/app/oauth/consent.tsx). Every authorization id
  // is a pending request from an MCP client named "Claude" that wants to read the library.
  'GET /auth/v1/oauth/authorizations/:id': ({ user, params }) => {
    if (!user) return fail(401, 'no_authorization', 'Not signed in');
    if (oauthDecisions.has(params.id)) return [200, { redirect_url: oauthDecisions.get(params.id) }];
    return [
      200,
      {
        authorization_id: params.id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        client: { id: 'mock-client', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
        user: { id: user.id, email: user.email },
        scope: 'openid email',
      },
    ];
  },

  'POST /auth/v1/oauth/authorizations/:id/consent': ({ user, params, body }) => {
    if (!user) return fail(401, 'no_authorization', 'Not signed in');
    const redirect =
      body.action === 'approve'
        ? `https://claude.ai/api/mcp/auth_callback?code=${randomBytes(8).toString('hex')}`
        : 'https://claude.ai/api/mcp/auth_callback?error=access_denied';
    oauthDecisions.set(params.id, redirect);
    if (body.action === 'approve') oauthGrants.set(user.email, { granted_at: now() });
    console.log(`[oauth] ${body.action} ${params.id}`);
    return [200, { redirect_url: redirect }];
  },

  'GET /auth/v1/user/oauth/grants': ({ user }) => {
    if (!user) return fail(401, 'no_authorization', 'Not signed in');
    const grant = oauthGrants.get(user.email);
    const client = { id: 'mock-client', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' };
    return [200, grant ? [{ client, scopes: ['openid', 'email'], granted_at: grant.granted_at }] : []];
  },

  'DELETE /auth/v1/user/oauth/grants': ({ user }) => {
    if (!user) return fail(401, 'no_authorization', 'Not signed in');
    oauthGrants.delete(user.email);
    return [204, null];
  },
};

createServer(async (req, res) => {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors).end();
    return;
  }
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  const token = (req.headers.authorization ?? '').replace(/^Bearer /i, '');
  const email = accessTokens.get(token);
  const oauth = /^\/auth\/v1\/oauth\/authorizations\/([\w-]+)(\/consent)?$/.exec(url.pathname);
  const id = oauth?.[1] ?? /^\/auth\/v1\/passkeys\/([\w-]+)$/.exec(url.pathname)?.[1];
  const pattern = oauth ? `/auth/v1/oauth/authorizations/:id${oauth[2] ?? ''}` : '/auth/v1/passkeys/:id';
  const handler = routes[`${req.method} ${url.pathname}`] ?? (id ? routes[`${req.method} ${pattern}`] : undefined);
  const [status, payload, type = 'application/json', headers = {}] = handler
    ? handler({ body, query: url.searchParams, token, user: email ? users.get(email) : null, params: { id } })
    : fail(404, 'not_found', `No mock for ${req.method} ${url.pathname}`);
  const grant = url.searchParams.get('grant_type');
  console.log(`${req.method} ${url.pathname}${grant ? ` (${grant})` : ''} -> ${status}`);
  res.writeHead(status, { ...cors, ...(payload === null ? {} : { 'content-type': type ?? 'application/json' }), ...headers });
  res.end(payload === null ? undefined : typeof payload === 'string' ? payload : JSON.stringify(payload));
}).listen(PORT, () => console.log(`Mock Supabase Auth on http://localhost:${PORT}`));

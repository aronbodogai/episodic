/**
 * The Slack bot. Slack sends every new message in the reports channel here, and the bot starts one
 * Claude Code run for it, which answers in the message's thread. If the answer is a bug, the owner's
 * ✅ on it starts a second run that fixes the bug and opens a pull request.
 *
 *   POST /slack/events   what Slack sends: new messages and reactions
 *   POST /slack/answer   what a run found out, sent with the key it was started with
 *
 * Nothing is stored. The bot's own reactions are its memory: Slack accepts each only once per
 * message, so adding one also claims the work, even when Slack delivers an event twice. The keys
 * are signed, so the Worker recognizes its own. docs/SLACK_REPORTS.md has the setup.
 */
export interface SlackDeps {
  /** All optional: without them the bot is off and both routes answer 503. */
  SLACK_BOT_TOKEN?: string;
  SLACK_SIGNING_SECRET?: string;
  SLACK_CHANNEL_ID?: string;
  /** The member ID whose ✅ and 🔁 count. */
  SLACK_OWNER_ID?: string;
  /** The API trigger of the Claude Code task in worker/claude-task.md. */
  CLAUDE_FIRE_URL?: string;
  CLAUDE_FIRE_TOKEN?: string;
  /** The same for worker/claude-fix-task.md. Without them Claude only investigates. */
  CLAUDE_FIX_URL?: string;
  CLAUDE_FIX_TOKEN?: string;
  /** owner/name on GitHub, where fixes arrive as pull requests. */
  REPOSITORY: string;
  /** Points the bot at a fake Slack when it runs locally. */
  SLACK_API_URL?: string;
}

type Kind = 'report' | 'fix';

interface Run {
  kind: Kind;
  /** The report's message, whose thread gets the answer. */
  thread: string;
  /** The message that carries the bot's reactions: the report, or for a fix the answer the owner approved. */
  item: string;
}

interface Message {
  type?: string;
  subtype?: string;
  channel?: string;
  ts?: string;
  thread_ts?: string;
  text?: string;
  bot_id?: string;
  app_id?: string;
  bot_profile?: { app_id?: string };
  blocks?: { type?: string; text?: { text?: string } }[];
  reactions?: { name?: string }[];
}

interface Reaction {
  type: 'reaction_added';
  user?: string;
  reaction?: string;
  item?: { type?: string; channel?: string; ts?: string };
}

/** The bot's reactions. */
const STARTED = 'eyes';
const FIXING = 'hammer_and_wrench';
const ANSWERED = 'speech_balloon';
const LIMITED = 'hourglass_flowing_sand';
/** The owner's. */
const APPROVE = 'white_check_mark';
const RETRY = 'repeat';

export const MAX_EVENT = 200_000;
export const MAX_ANSWER = 20_000;
/** Reports from the app that may start Claude in 24 hours (NFR-SEC-12). The owner's 🔁 starts more. */
export const DAILY_RUNS = 20;
/** Slack's own maximum for one page of messages. */
const PAGE = 999;
const MAX_TEXT = 2500;
/** Claude accepts 65,536 characters. The rest is for the key and the findings. */
const MAX_REPORT = 55_000;
/** A run may answer this long after it started. */
const KEY_MS = 2 * 24 * 3_600_000;
/** Slack's own limit for how old a signed request may be. */
const SIGNATURE_SECONDS = 300;
const VERDICTS = ['bug', 'intended', 'idea', 'data source', 'unclear', 'not a report'];
const BUG = '*Verdict: bug*';

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const refuse = (status: number, error: string) => reply(status, { error });
const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ event, ...fields }));

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function sign(secret: string, text: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(text));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signed(secret: string, text: string, hex: string): Promise<boolean> {
  if (!/^[\da-f]{64}$/.test(hex)) return false;
  const mac = Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(secret), mac, new TextEncoder().encode(text));
}

/** "answer:" keeps these apart from Slack's signatures, which use the same secret and start with "v0:". */
async function newKey(secret: string, run: Run): Promise<string> {
  const claims = [run.kind, run.thread, run.item, Date.now()].join(':');
  return `${claims}:${await sign(secret, `answer:${claims}`)}`;
}

async function readKey(secret: string, key: unknown): Promise<Run | null> {
  if (typeof key !== 'string' || key.length > 300) return null;
  const at = key.lastIndexOf(':');
  const claims = key.slice(0, Math.max(at, 0));
  if (!(await signed(secret, `answer:${claims}`, key.slice(at + 1)))) return null;
  const [kind, thread, item, started] = claims.split(':');
  return Date.now() - Number(started) < KEY_MS ? { kind: kind as Kind, thread, item } : null;
}

class SlackError extends Error {
  code: string;
  constructor(method: string, code: string) {
    super(`Slack answered ${code} to ${method}`);
    this.code = code;
  }
}

async function slack<T = unknown>(env: SlackDeps, method: string, args: Record<string, string>): Promise<T> {
  const res = await fetch(`${env.SLACK_API_URL ?? 'https://slack.com/api'}/${method}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}` },
    body: new URLSearchParams({ channel: env.SLACK_CHANNEL_ID!, ...args }),
    signal: AbortSignal.timeout(8_000),
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!body.ok) throw new SlackError(method, body.error ?? String(res.status));
  return body as T;
}

/** Adds a reaction. False if it was there already, so someone else has the work. */
async function claim(env: SlackDeps, ts: string, name: string): Promise<boolean> {
  try {
    await slack(env, 'reactions.add', { timestamp: ts, name });
    return true;
  } catch (error) {
    if (error instanceof SlackError && error.code === 'already_reacted') return false;
    throw error;
  }
}

async function release(env: SlackDeps, ts: string, name: string): Promise<void> {
  try {
    await slack(env, 'reactions.remove', { timestamp: ts, name });
  } catch (error) {
    if (!(error instanceof SlackError && error.code === 'no_reaction')) throw error;
  }
}

const say = (env: SlackDeps, thread: string, text: string) =>
  slack(env, 'chat.postMessage', { thread_ts: thread, text, unfurl_links: 'false', unfurl_media: 'false' });

async function readMessage(env: SlackDeps, ts: string): Promise<Message | null> {
  const { messages } = await slack<{ messages?: Message[] }>(env, 'conversations.replies', { ts, limit: '10', inclusive: 'true', oldest: ts });
  return messages?.find((m) => m.ts === ts) ?? null;
}

/** Whether more messages than allowed got 👀 in the last 24 hours. Slack is the only memory, so it's counted there. */
async function overLimit(env: SlackDeps): Promise<boolean> {
  const oldest = String(Math.floor(Date.now() / 1000) - 86_400);
  const { messages = [] } = await slack<{ messages?: Message[] }>(env, 'conversations.history', { oldest, limit: String(PAGE) });
  // A full page means a flood, and the messages with 👀 may be on the next one.
  return messages.length >= PAGE || messages.filter((m) => m.reactions?.some((r) => r.name === STARTED)).length > DAILY_RUNS;
}

const isReply = (message: Message) => message.thread_ts !== undefined && message.thread_ts !== message.ts;
/** Posted by this app: a report from the webhook, or one of the bot's own answers. */
const isOurs = (message: Message, app: string) => Boolean(message.bot_id) && (message.app_id ?? message.bot_profile?.app_id) === app;

/** How `slackMessage` in feedback.ts ends its text: "[Bug] First line (K7Q2M9XDPA4T)". */
const FROM_THE_APP = /^\[(?:Bug|Idea)\] .*\([2-9A-HJKMNP-TV-Z]{12}\)$/;

/**
 * A report from the app or a message typed by a person. Other apps, edits, joins and replies are not.
 * Slack doesn't promise to name the app that a webhook's message comes from, so those are known by
 * their text. Copying it gains nothing: anyone in the channel can type a report anyway.
 */
function isReport(message: Message, app: string): boolean {
  if (isReply(message)) return false;
  if (message.bot_id) return isOurs(message, app) || FROM_THE_APP.test(message.text ?? '');
  return message.subtype === undefined || message.subtype === 'file_share';
}

/** The text Claude gets. Email addresses stay in Slack. */
export function reportText(message: Message): string {
  const blocks = message.bot_id ? (message.blocks ?? []).flatMap((b) => b.text?.text ?? []) : [];
  const text = blocks.length > 0 ? blocks.join('\n\n') : (message.text ?? '');
  return text.replace(/[^\s@<>|:]{1,64}@[^\s@<>|]{1,250}\.[^\s@<>|]{1,60}/g, '[email removed]').slice(0, MAX_REPORT);
}

async function fire(url: string, token: string, text: string): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(12_000),
  });
  await res.body?.cancel();
  if (res.status === 429) throw new Error('its hourly limit of runs is reached');
  if (!res.ok) throw new Error(`it answered ${res.status}`);
}

/** Starts a run, once: the reaction is taken back only if Claude didn't start. */
async function start(env: SlackDeps, run: Run, text: string, limited = false): Promise<void> {
  const fix = run.kind === 'fix';
  const mark = fix ? FIXING : STARTED;
  if (!(await claim(env, run.item, mark))) return;
  // Counted after the claim, so reports that arrive together can't all slip in under the limit.
  // If Slack doesn't answer, nothing starts, and the owner's 🔁 still can.
  if (limited && (await overLimit(env))) {
    log('claude_daily_limit', { message: run.item });
    await claim(env, run.item, LIMITED);
    await release(env, run.item, mark);
    return;
  }
  try {
    const key = await newKey(env.SLACK_SIGNING_SECRET!, run);
    const [url, token] = fix ? [env.CLAUDE_FIX_URL!, env.CLAUDE_FIX_TOKEN!] : [env.CLAUDE_FIRE_URL!, env.CLAUDE_FIRE_TOKEN!];
    await fire(url, token, `Answer key: ${key}\n\n${text}`);
    log('claude_started', { kind: run.kind, message: run.item });
  } catch (error) {
    const reason = error instanceof Error ? (error.name === 'TimeoutError' ? "it didn't answer in time" : error.message) : 'unknown';
    log('claude_start_failed', { kind: run.kind, message: run.item, reason });
    await release(env, run.item, mark);
    await say(env, run.thread, `*Claude didn't start:* ${reason}. React to the ${fix ? 'verdict' : 'report'} with 🔁 to retry.`);
  }
}

async function onReaction(env: SlackDeps, event: Reaction, app: string): Promise<void> {
  const ts = event.item?.ts;
  if (event.user !== env.SLACK_OWNER_ID || event.item?.type !== 'message' || !ts) return;
  if (event.reaction !== APPROVE && event.reaction !== RETRY) return;
  const message = await readMessage(env, ts);
  if (!message) return;

  const retry = event.reaction === RETRY;
  if (retry && isReport(message, app)) {
    await release(env, ts, STARTED);
    await release(env, ts, ANSWERED);
    await release(env, ts, LIMITED);
    await start(env, { kind: 'report', thread: ts, item: ts }, reportText(message));
    return;
  }

  // Only the bot's own verdict can be approved, not a message that looks like one.
  if (!env.CLAUDE_FIX_URL || !env.CLAUDE_FIX_TOKEN) return;
  if (!isReply(message) || !isOurs(message, app) || !message.text?.startsWith(BUG)) return;
  const report = await readMessage(env, message.thread_ts!);
  if (!report) return;
  if (retry) {
    await release(env, ts, FIXING);
    await release(env, ts, ANSWERED);
  }
  await start(
    env,
    { kind: 'fix', thread: message.thread_ts!, item: ts },
    `Findings of the investigation:\n${message.text}\n\nThe report:\n${reportText(report)}`,
  );
}

const isOn = (env: SlackDeps) =>
  Boolean(env.SLACK_BOT_TOKEN && env.SLACK_SIGNING_SECRET && env.SLACK_CHANNEL_ID && env.SLACK_OWNER_ID && env.CLAUDE_FIRE_URL && env.CLAUDE_FIRE_TOKEN);

/** Slack wants an answer within three seconds, so the work goes on after it, through `later`. */
export async function takeEvent(request: Request, body: string, env: SlackDeps, later: (work: Promise<unknown>) => void): Promise<Response> {
  const secret = env.SLACK_SIGNING_SECRET;
  if (!secret) return refuse(503, "The Slack bot isn't set up.");
  const time = request.headers.get('x-slack-request-timestamp') ?? '';
  const signature = request.headers.get('x-slack-signature') ?? '';
  const fresh = Math.abs(Date.now() / 1000 - Number(time)) <= SIGNATURE_SECONDS;
  if (!time || !fresh || !signature.startsWith('v0=') || !(await signed(secret, `v0:${time}:${body}`, signature.slice(3)))) {
    return refuse(401, 'Wrong signature.');
  }

  const payload = JSON.parse(body) as { type?: string; challenge?: string; api_app_id?: string; event?: Message | Reaction };
  // Slack asks this once, when the address is entered in the app's settings.
  if (payload.type === 'url_verification') return reply(200, { challenge: payload.challenge });
  if (!isOn(env)) return refuse(503, "The Slack bot isn't set up.");

  const { event, api_app_id: app } = payload;
  if (payload.type === 'event_callback' && event && app) {
    let work: Promise<void> | null = null;
    if (event.type === 'message') {
      const message = event as Message;
      if (message.channel === env.SLACK_CHANNEL_ID && message.ts && isReport(message, app)) {
        // People in the channel aren't limited, only what comes in from outside.
        work = start(env, { kind: 'report', thread: message.ts, item: message.ts }, reportText(message), Boolean(message.bot_id));
      } else if (!isReply(message)) {
        // Without this, a wrong SLACK_CHANNEL_ID looks the same as a message nobody has to answer.
        log('slack_message_skipped', {
          reason: message.channel === env.SLACK_CHANNEL_ID ? 'not a report' : 'other channel',
          subtype: message.subtype,
          bot: Boolean(message.bot_id),
        });
      }
    } else if (event.type === 'reaction_added' && (event as Reaction).item?.channel === env.SLACK_CHANNEL_ID) {
      work = onReaction(env, event as Reaction, app);
    }
    if (work) later(work.catch((error) => log('slack_event_failed', { message: error instanceof Error ? error.message : String(error) })));
  }
  return reply(200, { ok: true });
}

/** Slack turns these into mentions and links; escaped, they stay text. */
const escapeSlack = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** What a run sends. The answer goes back to that run, so errors say what to correct. */
export async function takeAnswer(body: string, env: SlackDeps): Promise<Response> {
  if (!isOn(env)) return refuse(503, "The Slack bot isn't set up.");
  let input: Record<string, unknown>;
  try {
    input = Object(JSON.parse(body));
  } catch {
    return refuse(400, 'The answer is not valid JSON.');
  }
  const run = await readKey(env.SLACK_SIGNING_SECRET!, input.key);
  if (!run) return refuse(404, 'This key is unknown or too old.');
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text || text.length > MAX_TEXT) return refuse(400, `"text" must have 1 to ${MAX_TEXT} characters.`);

  let message: string;
  if (run.kind === 'fix') {
    const link = input.pullRequest;
    const prefix = `https://github.com/${env.REPOSITORY}/pull/`;
    if (link !== undefined && !(typeof link === 'string' && link.startsWith(prefix) && /^\d+$/.test(link.slice(prefix.length)))) {
      return refuse(400, '"pullRequest" must be the address of a pull request in this repository.');
    }
    message = `${link ? `*Fix ready to review:* ${link}` : '*Not fixed*'}\n${escapeSlack(text)}`;
  } else {
    const verdict = input.verdict;
    if (typeof verdict !== 'string' || !VERDICTS.includes(verdict)) return refuse(400, `"verdict" must be one of: ${VERDICTS.join(', ')}`);
    if (verdict === 'not a report') message = '*Not a report*';
    else message = `*Verdict: ${verdict}*\n${escapeSlack(text)}`;
    if (verdict === 'bug' && env.CLAUDE_FIX_URL && env.CLAUDE_FIX_TOKEN) message += '\n\nReact to this message with ✅ to have Claude fix it.';
  }

  try {
    if (!(await claim(env, run.item, ANSWERED))) return refuse(409, 'This was already answered.');
    try {
      await say(env, run.thread, message);
    } catch (error) {
      await release(env, run.item, ANSWERED);
      throw error;
    }
  } catch (error) {
    log('slack_answer_failed', { reason: error instanceof Error ? error.message : 'unknown' });
    return refuse(502, "Slack didn't take the answer. Send it again in a minute.");
  }
  log('claude_answered', { kind: run.kind, message: run.item });
  return reply(200, { ok: true });
}

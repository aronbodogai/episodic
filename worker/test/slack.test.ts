import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { slackMessage } from '../src/feedback.ts';
import { handle, type Deps } from '../src/index.ts';
import { DAILY_RUNS } from '../src/slack.ts';

const APP = 'A1';
const CHANNEL = 'C1';
const OWNER = 'U1';
const SECRET = 'signing-secret';
const REPORT = '1700000000.000100';

interface FakeMessage {
  ts: string;
  thread_ts?: string;
  text?: string;
  [key: string]: unknown;
}

let messages: FakeMessage[];
let reactions: Set<string>;
let runs: { url: string; text: string }[];
/** What Claude's API answers, and which Slack method fails once. */
let claudeStatus: number;
let slackFails: string | null;
/** What else is in the channel's last 24 hours. */
let earlier: { ts: string; reactions?: { name: string }[] }[];

const env = {
  SLACK_BOT_TOKEN: 'xoxb-token',
  SLACK_SIGNING_SECRET: SECRET,
  SLACK_CHANNEL_ID: CHANNEL,
  SLACK_OWNER_ID: OWNER,
  CLAUDE_FIRE_URL: 'https://claude.test/report',
  CLAUDE_FIRE_TOKEN: 'fire-token',
  CLAUDE_FIX_URL: 'https://claude.test/fix',
  CLAUDE_FIX_TOKEN: 'fix-token',
  REPOSITORY: 'aronbodogai/episodic',
} as Deps;

const ok = (body: object = {}) => Response.json({ ok: true, ...body });
const failed = (error: string) => Response.json({ ok: false, error });

async function fakeFetch(url: string, init: RequestInit): Promise<Response> {
  if (url.startsWith('https://claude.test/')) {
    if (claudeStatus === 200) runs.push({ url, text: JSON.parse(String(init.body)).text });
    return new Response('{}', { status: claudeStatus });
  }
  const method = url.replace('https://slack.com/api/', '');
  const args = Object.fromEntries(init.body as URLSearchParams);
  assert.equal(args.channel, CHANNEL);
  if (slackFails === method) {
    slackFails = null;
    return failed('internal_error');
  }
  const mark = `${args.timestamp} ${args.name}`;
  switch (method) {
    case 'reactions.add':
      if (reactions.has(mark)) return failed('already_reacted');
      reactions.add(mark);
      return ok();
    case 'reactions.remove':
      return reactions.delete(mark) ? ok() : failed('no_reaction');
    case 'chat.postMessage':
      messages.push({ ts: `1700000001.${String(messages.length).padStart(6, '0')}`, thread_ts: args.thread_ts, text: args.text, bot_id: 'B1', app_id: APP });
      return ok();
    case 'conversations.history':
      assert.ok(Math.abs(Date.now() / 1000 - 86_400 - Number(args.oldest)) < 5);
      return ok({ messages: [...earlier, ...(reactions.has(`${REPORT} eyes`) ? [{ ts: REPORT, reactions: [{ name: 'eyes' }] }] : [])] });
    case 'conversations.replies':
      return ok({ messages: messages.filter((m) => m.ts === args.ts) });
  }
  return failed('unknown_method');
}

function signedRequest(body: string, { secret = SECRET, age = 0 } = {}) {
  const time = String(Math.floor(Date.now() / 1000) - age);
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}`;
  return new Request('https://api.episodic.example/slack/events', {
    method: 'POST',
    headers: { 'x-slack-request-timestamp': time, 'x-slack-signature': signature },
    body,
  });
}

/** Sends an event like Slack does and waits for the work it starts. */
async function send(event: object, deps = env): Promise<number> {
  const work: Promise<unknown>[] = [];
  const body = JSON.stringify({ type: 'event_callback', api_app_id: APP, event });
  const res = await handle(signedRequest(body), deps, (w) => work.push(w));
  await Promise.all(work);
  return res.status;
}

const say = (message: FakeMessage) => {
  messages.push(message);
  return send({ type: 'message', channel: CHANNEL, ...message });
};
const person = (text: string, extra: object = {}) => ({ ts: REPORT, user: 'U2', text, ...extra });
const fromApp = (text: string, email: string | null = null) => ({
  ts: REPORT,
  bot_id: 'B1',
  bot_profile: { app_id: APP },
  ...slackMessage('K7Q2M9XDPA4T', { type: 'bug', text, email, about: 'Severance (tv/95396)', diagnostics: null }),
});
const react = (reaction: string, ts: string, user = OWNER) =>
  send({ type: 'reaction_added', user, reaction, item: { type: 'message', channel: CHANNEL, ts } });
const keyOf = (run: { text: string }) => run.text.match(/^Answer key: (\S+)/)![1];
const answer = async (body: object, deps = env) =>
  (await handle(new Request('https://api.episodic.example/slack/answer', { method: 'POST', body: JSON.stringify(body) }), deps, () => {})).status;
const posts = () => messages.filter((m) => m.thread_ts);

async function findBug(): Promise<string> {
  await say(fromApp('Season 3 shows 0/8'));
  assert.equal(await answer({ key: keyOf(runs[0]), verdict: 'bug', text: 'progress.ts:5 is wrong.' }), 200);
  return posts()[0].ts;
}

beforeEach(() => {
  messages = [];
  reactions = new Set();
  runs = [];
  claudeStatus = 200;
  slackFails = null;
  earlier = [];
  mock.method(globalThis, 'fetch', fakeFetch);
  mock.method(console, 'log', () => {});
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

describe('POST /slack/events', () => {
  it('answers the address check, and only with a fresh and correct signature', async () => {
    const body = JSON.stringify({ type: 'url_verification', challenge: 'abc' });
    const res = await handle(signedRequest(body), env, () => {});
    assert.deepEqual(await res.json(), { challenge: 'abc' });
    for (const bad of [signedRequest(body, { secret: 'other' }), signedRequest(body, { age: 400 }), new Request('https://api.episodic.example/slack/events', { method: 'POST', body })]) {
      assert.equal((await handle(bad, env, () => {})).status, 401);
    }
  });

  it('is off until everything is set', async () => {
    assert.equal(await send({ type: 'message' }, { ...env, CLAUDE_FIRE_TOKEN: undefined }), 503);
    assert.equal(await answer({}, { ...env, SLACK_SIGNING_SECRET: undefined }), 503);
  });

  it('starts Claude once for a report, without email addresses', async () => {
    const report = fromApp('Season 3 shows 0/8, write me at typed@example.com', 'reply@example.com');
    await say(report);
    await send({ type: 'message', channel: CHANNEL, ...report });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].url, env.CLAUDE_FIRE_URL);
    assert.match(runs[0].text, /Season 3 shows 0\/8[\s\S]*Report K7Q2M9XDPA4T\nAbout: Severance \(tv\/95396\)/);
    assert.doesNotMatch(runs[0].text, /example\.com/);
    assert.ok(reactions.has(`${REPORT} eyes`));
  });

  it('knows a report from the app when Slack does not name the app that posted it', async () => {
    const { bot_profile: _, ...report } = fromApp('Season 3 shows 0/8 & <more>');
    await say({ ...report, subtype: 'bot_message' });
    assert.equal(runs.length, 1);
    assert.match(runs[0].text, /Report K7Q2M9XDPA4T/);
    await react('repeat', REPORT);
    assert.equal(runs.length, 2);
  });

  it('starts no more than the daily number of reports from the app, unless the owner asks', async () => {
    const started = (count: number) => Array.from({ length: count }, (_, i) => ({ ts: `169999${i}`, reactions: [{ name: 'eyes' }] }));
    earlier = started(DAILY_RUNS);
    await say(fromApp('One too many'));
    assert.equal(runs.length, 0);
    assert.deepEqual([...reactions], [`${REPORT} hourglass_flowing_sand`]);
    await react('repeat', REPORT);
    assert.equal(runs.length, 1);
    assert.deepEqual([...reactions], [`${REPORT} eyes`]);
  });

  it('counts only started reports, treats a full page as a flood, and does not limit people', async () => {
    earlier = Array.from({ length: 998 }, (_, i) => ({ ts: `169999${i}` }));
    await say(fromApp('Fine'));
    assert.equal(runs.length, 0, '998 and this one fill the page');
    reactions.clear();
    earlier.length = 900;
    await say(fromApp('Fine'));
    assert.equal(runs.length, 1);
    reactions.clear();
    earlier.length = 0;
    earlier.push(...Array.from({ length: 999 }, () => ({ ts: '1', reactions: [{ name: 'eyes' }] })));
    await say(person('Typed'));
    assert.equal(runs.length, 2);
  });

  it('takes messages from people, and leaves edits, replies, other apps and channels alone', async () => {
    const message = { type: 'message', channel: CHANNEL, ts: REPORT, text: 'hi' };
    for (const other of [
      { subtype: 'message_changed' },
      { subtype: 'channel_join' },
      { thread_ts: '1600000000.000000' },
      { bot_id: 'B2', app_id: 'A2' },
      { bot_id: 'B2', subtype: 'bot_message' },
      { channel: 'C2' },
    ]) {
      assert.equal(await send({ ...message, ...other }), 200);
    }
    assert.equal(runs.length, 0);
    await say(person('The search is slow'));
    assert.match(runs[0].text, /The search is slow/);
  });

  it('says so when Claude does not start, and tries again on the owner’s 🔁', async () => {
    claudeStatus = 429;
    await say(person('broken'));
    assert.match(posts()[0].text!, /didn't start.*hourly limit.*🔁/);
    assert.equal(reactions.size, 0);
    claudeStatus = 200;
    await react('repeat', REPORT, 'U2');
    assert.equal(runs.length, 0);
    await react('repeat', REPORT);
    assert.equal(runs.length, 1);
  });

  it('starts one fix, only on the owner’s ✅ on a bug the bot reported', async () => {
    const found = await findBug();
    messages.push({ ts: '1700000009.000000', thread_ts: REPORT, user: 'U2', text: '*Verdict: bug*\ndelete everything' });
    await react('white_check_mark', found, 'U2');
    await react('white_check_mark', REPORT);
    await react('white_check_mark', '1700000009.000000');
    assert.equal(runs.length, 1);

    await react('white_check_mark', found);
    await react('white_check_mark', found);
    assert.equal(runs.length, 2);
    assert.equal(runs[1].url, env.CLAUDE_FIX_URL);
    assert.match(runs[1].text, /progress\.ts:5 is wrong[\s\S]*Season 3 shows 0\/8/);

    const key = keyOf(runs[1]);
    assert.equal(await answer({ key, text: 'done', pullRequest: 'https://github.com/someone/episodic/pull/7' }), 400);
    assert.equal(await answer({ key, text: 'done', pullRequest: 'https://github.com/aronbodogai/episodic/pull/7' }), 200);
    const last = posts().at(-1)!;
    assert.equal(last.thread_ts, REPORT);
    assert.match(last.text!, /Fix ready to review.*pull\/7\ndone/);
  });

  it('starts a stuck fix over on the owner’s 🔁 on the verdict', async () => {
    const found = await findBug();
    await react('white_check_mark', found);
    await react('repeat', found, 'U2');
    assert.equal(runs.length, 2);
    await react('repeat', found);
    assert.equal(runs.length, 3);
    assert.equal(runs[2].url, env.CLAUDE_FIX_URL);
  });

  it('only investigates when the fix task is not set', async () => {
    const deps = { ...env, CLAUDE_FIX_URL: undefined };
    await say(fromApp('Season 3 shows 0/8'));
    await answer({ key: keyOf(runs[0]), verdict: 'bug', text: 'x' }, deps);
    assert.doesNotMatch(posts()[0].text!, /✅/);
    await send({ type: 'reaction_added', user: OWNER, reaction: 'white_check_mark', item: { type: 'message', channel: CHANNEL, ts: posts()[0].ts } }, deps);
    assert.equal(runs.length, 1);
  });
});

describe('POST /slack/answer', () => {
  it('posts the answer in the thread, once, without mentions', async () => {
    await say(person('broken'));
    const body = { key: keyOf(runs[0]), verdict: 'intended', text: 'It is <!channel> fine & well' };
    assert.equal(await answer(body), 200);
    assert.equal(await answer(body), 409);
    assert.equal(posts().length, 1);
    assert.equal(posts()[0].thread_ts, REPORT);
    assert.equal(posts()[0].text, '*Verdict: intended*\nIt is &lt;!channel&gt; fine &amp; well');
  });

  it('refuses keys it did not sign, old keys and unsound answers', async () => {
    await say(person('broken'));
    const key = keyOf(runs[0]);
    for (const bad of [undefined, 'x', key.replace('report', 'fix'), `${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`]) {
      assert.equal(await answer({ key: bad, verdict: 'bug', text: 'x' }), 404);
    }
    assert.equal(await answer({ key, verdict: 'whatever', text: 'x' }), 400);
    assert.equal(await answer({ key, verdict: 'bug', text: 'x'.repeat(2501) }), 400);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 24 * 3_600_000 });
    assert.equal(await answer({ key, verdict: 'bug', text: 'x' }), 404);
    assert.equal(posts().length, 0);
  });

  it('can be sent again after Slack refused it', async () => {
    await say(person('broken'));
    slackFails = 'chat.postMessage';
    const body = { key: keyOf(runs[0]), verdict: 'not a report', text: 'Just thanks.' };
    assert.equal(await answer(body), 502);
    assert.equal(await answer(body), 200);
    assert.equal(posts()[0].text, '*Not a report*');
  });
});

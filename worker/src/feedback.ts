/** Validation and formatting for reports sent from the app. Pure functions, tested in Node. */

export type FeedbackType = 'bug' | 'idea';

export interface Diagnostics {
  app: string;
  os: string;
  device: string;
  region: string;
}

export interface FeedbackInput {
  type: FeedbackType;
  text: string;
  email: string | null;
  diagnostics: Diagnostics | null;
  /** The page the report was started from, like "Severance (tv/95396)". */
  about: string | null;
}

export const LIMITS = {
  textMin: 5,
  textMax: 4000,
  emailMax: 200,
  fieldMax: 100,
  aboutMax: 200,
  /** Whole request body. The longest text, written in JSON as \uXXXX, takes 24,000. */
  bodyBytes: 32_000,
} as const;

function shortString(value: unknown): string | null {
  return typeof value === 'string' && value.length <= LIMITS.fieldMax ? value : null;
}

export function parseFeedback(raw: unknown): { ok: true; value: FeedbackInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Expected a JSON object.' };
  const r = raw as Record<string, unknown>;

  if (r.type !== 'bug' && r.type !== 'idea') return { ok: false, error: 'type must be "bug" or "idea".' };
  const text = typeof r.text === 'string' ? r.text.trim() : '';
  if (text.length < LIMITS.textMin || text.length > LIMITS.textMax) {
    return { ok: false, error: `text must be ${LIMITS.textMin} to ${LIMITS.textMax} characters.` };
  }

  let email: string | null = null;
  if (typeof r.email === 'string' && r.email.trim() !== '') {
    const e = r.email.trim();
    if (e.length > LIMITS.emailMax || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: 'email is not valid.' };
    email = e;
  }

  let diagnostics: Diagnostics | null = null;
  if (r.diagnostics && typeof r.diagnostics === 'object') {
    const d = r.diagnostics as Record<string, unknown>;
    const app = shortString(d.app);
    const os = shortString(d.os);
    const device = shortString(d.device);
    const region = shortString(d.region);
    if (app === null || os === null || device === null || region === null) return { ok: false, error: 'diagnostics are not valid.' };
    diagnostics = { app, os, device, region };
  }

  let about: string | null = null;
  if (typeof r.about === 'string' && r.about.trim() !== '') {
    about = r.about.trim();
    if (about.length > LIMITS.aboutMax) return { ok: false, error: 'about is too long.' };
  }

  return { ok: true, value: { type: r.type, text, email, diagnostics, about } };
}

const ID_LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A report's name, shown to the sender and in Slack, so both can refer to it. */
export function newReportId(): string {
  // 30 letters: bytes from 240 up would make some letters likelier than others, so they're drawn again.
  let id = '';
  while (id.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 240 && id.length < 12) id += ID_LETTERS[b % 30];
    }
  }
  return id;
}

export function reportTitle(input: Pick<FeedbackInput, 'type' | 'text'>): string {
  const firstLine = input.text.split(/\r?\n/)[0] ?? '';
  const short = firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
  return `[${input.type === 'bug' ? 'Bug' : 'Idea'}] ${short}`;
}

/** Slack reads <!channel>, <@user> and <links> in message text. These three characters switch that off. */
function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function plain(text: string) {
  return { type: 'section', text: { type: 'plain_text', text, emoji: false } };
}

/**
 * The Slack message for a report. Everything a person wrote sits in plain_text blocks, where Slack
 * shows mentions, links and formatting as they were typed. docs/SLACK_REPORTS.md describes the
 * blocks for the bot that reads them, so change both together.
 */
export function slackMessage(id: string, input: FeedbackInput) {
  const title = reportTitle(input);
  const facts = [`Report ${id}`];
  if (input.about) facts.push(`About: ${input.about}`);
  if (input.diagnostics) {
    const d = input.diagnostics;
    facts.push(`App ${d.app} · ${d.os} · ${d.device} · Region ${d.region}`);
  }
  if (input.email) facts.push(`Reply to: ${input.email}`);
  // Slack allows 3,000 characters in a section, and a report can have 4,000.
  const parts = input.text.match(/[\s\S]{1,2900}/g) ?? [];
  return {
    text: escapeSlack(`${title} (${id})`),
    unfurl_links: false,
    unfurl_media: false,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title, emoji: false } },
      ...parts.map((part) => plain(part)),
      plain(facts.join('\n')),
    ],
  };
}

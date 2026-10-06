/** Validation and formatting for reports sent from the app. Pure functions, tested in Node. */

export type FeedbackType = 'bug' | 'idea';
export type ReportStatus = 'received' | 'planned' | 'fixed' | 'closed';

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
  screenshot: { bytes: Uint8Array<ArrayBuffer>; contentType: 'image/png' | 'image/jpeg' } | null;
}

export const LIMITS = {
  textMin: 5,
  textMax: 4000,
  emailMax: 200,
  fieldMax: 100,
  screenshotBytes: 1_500_000,
  /** Whole request body, including the base64 screenshot. */
  bodyBytes: 2_500_000,
} as const;

export function decodeBase64(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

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

  let screenshot: FeedbackInput['screenshot'] = null;
  if (r.screenshot && typeof r.screenshot === 'object') {
    const s = r.screenshot as Record<string, unknown>;
    const contentType = s.mimeType === 'image/png' ? 'image/png' : s.mimeType === 'image/jpeg' ? 'image/jpeg' : null;
    const bytes = typeof s.base64 === 'string' ? decodeBase64(s.base64) : null;
    if (!contentType || !bytes) return { ok: false, error: 'screenshot must be a PNG or JPEG in base64.' };
    if (bytes.byteLength > LIMITS.screenshotBytes) return { ok: false, error: 'screenshot is too large.' };
    screenshot = { bytes, contentType };
  }

  return { ok: true, value: { type: r.type, text, email, diagnostics, screenshot } };
}

export function issueTitle(input: Pick<FeedbackInput, 'type' | 'text'>): string {
  const firstLine = input.text.split(/\r?\n/)[0] ?? '';
  const short = firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
  return `[${input.type === 'bug' ? 'Bug' : 'Idea'}] ${short}`;
}

/**
 * The person's text goes inside a code fence longer than any backtick run in it,
 * so @mentions, links and markdown in reports can't ping people or inject formatting.
 */
export function issueBody(input: Omit<FeedbackInput, 'screenshot'>, screenshotUrl: string | null): string {
  const longestRun = Math.max(0, ...(input.text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  const lines = [fence + 'text', input.text, fence, ''];
  if (input.diagnostics) {
    const d = input.diagnostics;
    lines.push(`App ${d.app} · ${d.os} · ${d.device} · Region ${d.region}`.replace(/[@<>`]/g, ''), '');
  }
  if (screenshotUrl) lines.push(`Screenshot: ${screenshotUrl}`, '');
  if (input.email) lines.push(`Reply to: ${input.email.replace(/[<>`]/g, '')}`, '');
  lines.push('_Sent from the Episodic app._');
  return lines.join('\n');
}

export function issueLabels(input: Pick<FeedbackInput, 'type' | 'diagnostics'>): string[] {
  const labels = [input.type, 'from-app'];
  const version = input.diagnostics?.app.split(' ')[0];
  if (version && /^[\w.-]{1,20}$/.test(version)) labels.push(`app-${version}`);
  return labels;
}

/**
 * Maps issue state to what the app shows. Add the "planned" label when you plan something,
 * and close fixed issues with "fixed" plus "fixed-in:1.0.2" so people see the version.
 */
export function statusFromIssue(issue: { state: string; labels: (string | { name?: string })[] }): {
  status: ReportStatus;
  fixedIn: string | null;
} {
  const names = issue.labels.map((l) => (typeof l === 'string' ? l : (l.name ?? ''))).map((n) => n.toLowerCase());
  const fixedIn = names.find((n) => n.startsWith('fixed-in:'))?.slice('fixed-in:'.length).trim() || null;
  if (issue.state === 'closed') {
    return names.includes('fixed') || fixedIn ? { status: 'fixed', fixedIn } : { status: 'closed', fixedIn: null };
  }
  return { status: names.includes('planned') ? 'planned' : 'received', fixedIn: null };
}

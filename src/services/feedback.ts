import { kv } from './kv';

import { API_URL } from './config';
import type { Diagnostics } from './diagnostics';

/**
 * Feedback goes to a Cloudflare Worker that opens a GitHub issue.
 * Supabase is never involved. The list of sent reports lives only on this device.
 */

export type FeedbackType = 'bug' | 'idea';
export type ReportStatus = 'received' | 'planned' | 'fixed' | 'closed';

export interface FeedbackReport {
  number: number;
  token: string;
  title: string;
  type: FeedbackType;
  createdAt: string;
  status: ReportStatus;
  fixedIn: string | null;
}

const KEY = 'feedback-reports';

export function feedbackAvailable(): boolean {
  return API_URL !== '';
}

export function loadReports(): FeedbackReport[] {
  try {
    const raw = kv.get(KEY);
    return raw ? (JSON.parse(raw) as FeedbackReport[]) : [];
  } catch {
    return [];
  }
}

function saveReports(reports: FeedbackReport[]): void {
  kv.set(KEY, JSON.stringify(reports));
}

export function reportTitle(text: string): string {
  const firstLine = text.trim().split(/\r?\n/)[0] ?? '';
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

export async function sendFeedback(input: {
  type: FeedbackType;
  text: string;
  email: string | null;
  diagnostics: Diagnostics | null;
  screenshot: { base64: string; mimeType: string } | null;
}): Promise<FeedbackReport> {
  if (!feedbackAvailable()) throw new Error('Feedback is not set up in this build.');
  let res: Response;
  try {
    res = await fetch(`${API_URL}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error("Couldn't send. Check your connection and try again.");
  }
  if (res.status === 429) throw new Error('Too many reports from this network. Try again in an hour.');
  if (!res.ok) throw new Error(`Couldn't send the report (error ${res.status}). Try again later.`);
  const data = (await res.json()) as { number: number; token: string };
  const report: FeedbackReport = {
    number: data.number,
    token: data.token,
    title: reportTitle(input.text),
    type: input.type,
    createdAt: new Date().toISOString(),
    status: 'received',
    fixedIn: null,
  };
  saveReports([report, ...loadReports()]);
  return report;
}

/** Updates each report's status from its GitHub labels, through the Worker. */
export async function refreshReports(): Promise<FeedbackReport[]> {
  const reports = loadReports();
  if (!feedbackAvailable()) return reports;
  const updated = await Promise.all(
    reports.map(async (r) => {
      try {
        const res = await fetch(`${API_URL}/feedback/${encodeURIComponent(r.token)}`, { cache: 'no-store' });
        if (!res.ok) return r;
        const data = (await res.json()) as { status: ReportStatus; fixedIn: string | null };
        return { ...r, status: data.status, fixedIn: data.fixedIn };
      } catch {
        return r;
      }
    }),
  );
  saveReports(updated);
  return updated;
}

import { API_URL } from './config';
import type { Diagnostics } from './diagnostics';
import { fetchWithTimeout } from './http';
import { kv } from './kv';

/**
 * Feedback goes to a Cloudflare Worker that posts it to a Slack channel.
 * Supabase is never involved, and follow-up happens in Slack or by email.
 */

export type FeedbackType = 'bug' | 'idea';
const DRAFT_KEY = 'feedback-draft';

export function feedbackAvailable(): boolean {
  return API_URL !== '';
}

/** What was typed and not sent yet, so a failed or closed form loses nothing. */
export function loadDraft(): string {
  return kv.get(DRAFT_KEY) ?? '';
}

export function saveDraft(text: string): void {
  if (text) kv.set(DRAFT_KEY, text);
  else kv.remove(DRAFT_KEY);
}

/** Returns the report's ID, which Slack shows too. */
export async function sendFeedback(input: {
  type: FeedbackType;
  text: string;
  email: string | null;
  diagnostics: Diagnostics | null;
  /** The show or movie the report is about, like "Severance (tv/95396)". */
  about: string | null;
}): Promise<string> {
  if (!feedbackAvailable()) throw new Error('Feedback is not set up in this build.');
  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_URL}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error("Couldn't send. Check your connection and try again.");
  }
  if (res.status === 429) throw new Error('Too many reports from this network. Wait a minute and try again.');
  if (!res.ok) throw new Error(`Couldn't send the report (error ${res.status}). Try again later.`);
  return ((await res.json()) as { id: string }).id;
}

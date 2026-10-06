/**
 * Calendar-date helpers. TMDB air dates are plain dates (YYYY-MM-DD) with no time zone,
 * so they are compared as strings and only turned into a Date at the person's local time.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** The local calendar date of `d`, as YYYY-MM-DD. */
export function toDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Midnight local time on the given calendar date. */
export function fromDateString(s: string): Date {
  const m = DATE_RE.exec(s);
  if (!m) throw new Error(`Not a date: ${s}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDays(s: string, days: number): string {
  const d = fromDateString(s);
  d.setDate(d.getDate() + days);
  return toDateString(d);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const a = fromDateString(from);
  const b = fromDateString(to);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** Accepts YYYY-MM-DD or a full ISO timestamp and returns the calendar date part, or null. */
export function normalizeDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const head = value.trim().slice(0, 10);
  return isDateString(head) ? head : null;
}

export function yearOf(date: string | null | undefined): number | null {
  if (!date) return null;
  const y = Number(date.slice(0, 4));
  return Number.isInteger(y) && y > 1800 ? y : null;
}

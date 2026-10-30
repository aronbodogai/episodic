import { addDays } from './dates';

/**
 * One calendar entry. Episodes with a TVmaze air time are timed events, in UTC so calendar apps show
 * them at the subscriber's local time. Everything else is all-day on `date`: TMDB dates carry no time.
 */
export interface CalendarItem {
  uid: string;
  date: string;
  title: string;
  description?: string;
  /** ISO timestamp the entry starts at. */
  start?: string;
  /** Length of a timed entry. */
  minutes?: number;
}

/** Timed entries without a known runtime. */
const DEFAULT_MINUTES = 30;

function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function utf8Length(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
}

/** Folds content lines at 75 octets, as RFC 5545 requires. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  for (const ch of line) {
    const len = utf8Length(ch);
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (octets + len > limit) {
      parts.push(current);
      current = '';
      octets = 0;
    }
    current += ch;
    octets += len;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function compactDate(date: string): string {
  return date.replace(/-/g, '');
}

function stampOf(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Links that open a calendar app's "subscribe to this calendar" screen for a feed URL. */
export function subscribeLinks(feedUrl: string): { apple: string; google: string; outlook: string } {
  const webcal = feedUrl.replace(/^https?:/, 'webcal:');
  return {
    apple: webcal,
    google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`,
    outlook: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feedUrl)}&name=Episodic`,
  };
}

export function buildIcs(items: readonly CalendarItem[], now: Date, calendarName = 'Episodic'): string {
  const stamp = stampOf(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Episodic//Upcoming//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
  ];
  // TVmaze's data is CC BY-SA, which asks for credit wherever its air times go.
  if (items.some((item) => item.start)) {
    lines.push(`X-WR-CALDESC:${escapeText('Air times from TVmaze (https://www.tvmaze.com), CC BY-SA 4.0.')}`);
  }
  for (const item of items) {
    const start = item.start ? new Date(item.start) : null;
    const timed = start !== null && !Number.isNaN(start.getTime());
    lines.push('BEGIN:VEVENT', `UID:${item.uid}@episodic.app`, `DTSTAMP:${stamp}`);
    if (timed) {
      const end = new Date(start.getTime() + (item.minutes || DEFAULT_MINUTES) * 60_000);
      lines.push(`DTSTART:${stampOf(start)}`, `DTEND:${stampOf(end)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(item.date)}`, `DTEND;VALUE=DATE:${compactDate(addDays(item.date, 1))}`);
    }
    lines.push(`SUMMARY:${escapeText(item.title)}`);
    if (item.description) lines.push(`DESCRIPTION:${escapeText(item.description)}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

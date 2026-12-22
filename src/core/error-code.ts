/**
 * A short code for an error, the same each time it happens. Numbers are left out first, because
 * they're often an ID or a size that differs between two reports of one bug.
 */
export function errorCode(error: Error): string {
  let hash = 5381;
  for (const c of `${error.name}:${error.message.replace(/\d+/g, '#')}`) hash = ((hash * 33) ^ c.codePointAt(0)!) >>> 0;
  return `E-${hash.toString(36).toUpperCase().padStart(7, '0')}`;
}

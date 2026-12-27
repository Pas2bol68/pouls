export const DAY = 86400;

/** `YYYY-MM-DD` of a Unix timestamp, in UTC. */
export function dayOf(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

/** Unix timestamp of 00:00 UTC of `day`. */
export function dayStart(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / 1000;
}

export function addDays(day: string, n: number): string {
  return dayOf(dayStart(day) + n * DAY);
}

/** Seconds of [start, end) that fall inside [from, to). */
export function overlapSeconds(start: number, end: number, from: number, to: number): number {
  return Math.max(0, Math.min(end, to) - Math.max(start, from));
}

/** Challenge days are calendar days in the challenge's own time zone, whatever the viewer's clock says. */

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Calendar date (YYYY-MM-DD) at `at` in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Hour of the day, 0 to 23, at `at` in `timeZone`. */
export function localHour(at: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(at));
}

const asUtc = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return new Date(asUtc(date) + days * DAY).toISOString().slice(0, 10);
}

/** Day 1 is the start date. Zero or less means the challenge has not started. */
export function dayNumber(startDate: string, timeZone: string, now: Date): number {
  return Math.round((asUtc(localDate(now, timeZone)) - asUtc(startDate)) / DAY) + 1;
}

/** The instant a calendar date begins in a time zone. Correct across daylight saving changes. */
export function startOfDay(date: string, timeZone: string): Date {
  const target = asUtc(date);
  let guess = target;
  // The offset at the guess can differ from the offset at the answer, so refine twice.
  for (let i = 0; i < 2; i++) guess = target - offsetAt(new Date(guess), timeZone);
  return new Date(guess);
}

function offsetAt(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

export function endsAt(c: { startDate: string; lengthDays: number; timeZone: string }): Date {
  return startOfDay(addDays(c.startDate, c.lengthDays), c.timeZone);
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(asUtc(value))) return false;
  return addDays(value, 0) === value;
}

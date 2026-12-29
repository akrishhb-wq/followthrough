export function money(cents: number): string {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
}

export function shortDate(date: string): string {
  return new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

export function dateTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }).format(at);
}

/** For emails, where the reader can't tell whose clock is meant. */
export function deadline(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(at);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;
}

/** For emails, where a line break in someone's title could pass for our own words. */
export const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/** Shortens text for a space that can't grow. */
export function cut(value: string, max: number): string {
  const letters = Array.from(oneLine(value));
  return letters.length <= max ? letters.join("") : `${letters.slice(0, max - 1).join("").trimEnd()}…`;
}

export function percent(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "–";
}

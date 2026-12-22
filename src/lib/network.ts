/**
 * The part of an internet address that identifies one connection, for rate limits.
 * One home or server usually holds a whole IPv6 /64, so counting full addresses would limit nobody.
 */
export function networkOf(raw: string): string {
  const ip = raw.trim().toLowerCase().replace(/%.*$/, "");
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (v4) return v4[1]!;
  if (!/^[0-9a-f:.]+$/.test(ip) || !ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const start = groups(head);
  const end = groups(tail);
  const all = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return `${all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

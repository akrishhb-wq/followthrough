import Link from "next/link";
import type { Paged } from "@/lib/paging";

/** Back and next for a long list. Shows nothing when it all fits on one page. */
export function Pages({ of, name, label, at, query = {} }: { of: Paged; /** The name in the address. */ name: string; label: string; /** The id of the section to land on. */ at: string; /** Everything else in the address, so other lists keep their place. */ query?: Record<string, string | string[] | undefined> }) {
  if (of.pages === 1) return null;
  const to = (page: number) => {
    const kept = Object.entries(query).filter((q): q is [string, string] => q[0] !== name && typeof q[1] === "string");
    return `?${new URLSearchParams([...kept, [name, String(page)]])}#${at}`;
  };
  const n = (x: number) => x.toLocaleString("en-AU");
  return (
    <nav aria-label={`${label} pages`} className="row">
      {of.page > 1 && <Link href={to(of.page - 1)}>Previous</Link>}
      <span className="soft">{n(of.skip + 1)} to {n(Math.min(of.skip + of.size, of.total))} of {n(of.total)}</span>
      {of.page < of.pages && <Link href={to(of.page + 1)}>Next</Link>}
    </nav>
  );
}

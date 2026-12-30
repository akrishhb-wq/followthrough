import Link from "next/link";
import { money, plural, shortDate } from "@/lib/format";
import type { Challenge } from "@/server/schema";

export function rewardText(c: Pick<Challenge, "cashBackCents" | "reward">): string {
  const parts = [c.cashBackCents ? `${money(c.cashBackCents)} back` : "", c.reward].filter(Boolean);
  return parts.join(". ") || "Points";
}

const placesText = (left: number) => (left ? `${plural(left, "place")} left` : "Full");

export function ChallengeList({ rows }: { rows: { challenge: Challenge; creator: string; joined: number; left: number | null }[] }) {
  return (
    <ul className="list">
      {rows.map(({ challenge: c, creator, joined, left }) => (
        <li key={c.id} className="stack tight">
          <div className="row between">
            <Link className="title" href={`/c/${c.slug}`}>{c.title}</Link>
            <strong>{c.priceCents ? money(c.priceCents) : "Free"}</strong>
          </div>
          <p>With {creator}. {plural(c.lengthDays, "day")} from {shortDate(c.startDate)}.{joined > 0 && ` ${plural(joined, "person", "people")} in.`}{left !== null && ` ${placesText(left)}.`}</p>
          <p className="soft">Finishers get: {rewardText(c)}</p>
        </li>
      ))}
    </ul>
  );
}

import { and, eq } from "drizzle-orm";
import { csv } from "@/lib/csv";
import { localDate } from "@/lib/time";
import { ownedChallenge } from "./challenges";
import type { Ctx } from "./context";
import { standings, type Standing } from "./enrolments";
import { enrolments, ledger, type User } from "./schema";

/** A final result wins over the days: someone can do every day and still fail a check by hand. */
export const standingWord = (p: Pick<Standing, "finished" | "onTrack" | "outcome">) =>
  p.outcome === "finished" || (!p.outcome && p.finished) ? "Finished" : p.onTrack && !p.outcome ? "On track" : "Dropped off";

const HEADINGS = ["Name", "Joined", "Standing", "Days done", "Streak", "Points", "Result final", "Cash back (AUD)", "Cash back sent", "Reward"];

/**
 * The people on a creator's dashboard, as a spreadsheet. Only what the creator can already see: no
 * emails, card details or reasons for checks. Cash back stays empty until a result is final.
 */
export async function peopleCsv(ctx: Ctx, user: User, challengeId: string): Promise<{ name: string; body: string }> {
  const challenge = await ownedChallenge(ctx, user, challengeId);
  const [people, places, sent] = await Promise.all([
    standings(ctx, challenge),
    ctx.db.select({ id: enrolments.id, joinedAt: enrolments.joinedAt, settledAt: enrolments.settledAt }).from(enrolments).where(eq(enrolments.challengeId, challenge.id)),
    ctx.db.select({ id: ledger.enrolmentId, cents: ledger.amountCents, doneAt: ledger.doneAt }).from(ledger).innerJoin(enrolments, eq(enrolments.id, ledger.enrolmentId)).where(and(eq(enrolments.challengeId, challenge.id), eq(ledger.kind, "cash_back"))),
  ]);
  const placeOf = new Map(places.map((p) => [p.id, p]));
  const cashBackOf = new Map(sent.map((s) => [s.id, s]));
  const day = (at: Date | null | undefined) => (at ? localDate(at, challenge.timeZone) : null);
  const rows = people.map((p) => {
    const place = placeOf.get(p.enrolmentId);
    const cashBack = cashBackOf.get(p.enrolmentId);
    return [
      p.name,
      day(place?.joinedAt),
      standingWord(p),
      p.daysDone,
      p.streak,
      p.points,
      p.outcome ? day(place?.settledAt) : null,
      p.outcome ? (cashBack?.cents ?? 0) / 100 : null,
      day(cashBack?.doneAt),
      p.outcome === "finished" ? challenge.reward : null,
    ];
  });
  return { name: `${challenge.slug}-${localDate(ctx.now(), challenge.timeZone)}.csv`, body: csv([HEADINGS, ...rows]) };
}

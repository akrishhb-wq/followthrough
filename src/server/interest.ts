import { and, count, eq, isNull } from "drizzle-orm";
import { stillHere } from "./auth";
import { joinable, placesLeft } from "./challenges";
import type { Ctx } from "./context";
import { need } from "./errors";
import { challenges, interests, users, type User } from "./schema";

/** Puts someone on the list to hear when a challenge that has started, filled up or finished runs again. */
export async function askToHear(ctx: Ctx, user: User, challengeId: string): Promise<void> {
  need(user.name, "Add your name first.");
  await ctx.db.transaction(async (tx) => {
    await stillHere(tx, user);
    // Running it again takes this row first, so nobody can join the list just after it was emailed.
    const [row] = await tx.select({ challenge: challenges }).from(challenges).innerJoin(users, eq(users.id, challenges.creatorId)).where(and(eq(challenges.id, challengeId), isNull(users.deletedAt))).for("share", { of: challenges });
    need(row, "This challenge won't run again.");
    need(row.challenge.creatorId !== user.id, "You're running this one.");
    need(!joinable(ctx, row.challenge) || (await placesLeft(ctx, tx, row.challenge, user.id)) === 0, "You can still join this one.");
    await tx.insert(interests).values({ challengeId, userId: user.id, createdAt: ctx.now() }).onConflictDoNothing();
  });
}

export async function stopAsking(ctx: Ctx, user: User, challengeId: string): Promise<void> {
  await ctx.db.delete(interests).where(and(eq(interests.challengeId, challengeId), eq(interests.userId, user.id)));
}

export async function isInterested(ctx: Ctx, user: User, challengeId: string): Promise<boolean> {
  const rows = await ctx.db.select({ id: interests.userId }).from(interests).where(and(eq(interests.challengeId, challengeId), eq(interests.userId, user.id)));
  return rows.length > 0;
}

/** Creators see how many, never who. */
export async function interestCount(ctx: Ctx, challengeId: string): Promise<number> {
  const [row] = await ctx.db.select({ n: count() }).from(interests).where(eq(interests.challengeId, challengeId));
  return row!.n;
}

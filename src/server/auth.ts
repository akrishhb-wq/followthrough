import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { networkOf } from "@/lib/network";
import { HOUR } from "@/lib/time";
import type { Ctx } from "./context";
import type { Db } from "./db";
import { need } from "./errors";
import { loginCodes, sessions, users, type User } from "./schema";

const CODE_MINUTES = 10;
const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 5;
/** In any hour. */
const CODES_PER_EMAIL = 5;
const CODES_PER_ADDRESS = 30;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const codeHash = (ctx: Ctx, email: string, code: string) => createHmac("sha256", ctx.env.secret).update(`${email}:${code}`).digest("hex");

export const cleanEmail = (raw: string) => raw.trim().toLowerCase();

/** Emails a six digit code. Returns it only in demo mode, where it's shown on screen. */
export async function requestCode(ctx: Ctx, rawEmail: string, ip: string): Promise<string | null> {
  const email = cleanEmail(rawEmail);
  need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254, "Enter a valid email address.");
  const now = ctx.now();
  const ipHash = hash(`${ctx.env.secret}:${networkOf(ip)}`);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const id = await ctx.db.transaction(async (tx) => {
    // Requests for the same email or address wait their turn here, so ones sent together can't all pass the count.
    // Always email first, then address: a fixed order can't deadlock.
    await tx.execute(sql`select pg_advisory_xact_lock(1, hashtext(${email}))`);
    await tx.execute(sql`select pg_advisory_xact_lock(2, hashtext(${ipHash}))`);
    const waits = [];
    for (const [match, limit] of [[eq(loginCodes.email, email), CODES_PER_EMAIL], [eq(loginCodes.ipHash, ipHash), CODES_PER_ADDRESS]] as const) {
      // The oldest request that still fills the limit. Once it's an hour old, there's room again.
      const [blocking] = await tx
        .select({ at: loginCodes.createdAt })
        .from(loginCodes)
        .where(and(match, gt(loginCodes.createdAt, new Date(now.getTime() - HOUR))))
        .orderBy(desc(loginCodes.createdAt))
        .offset(limit - 1)
        .limit(1);
      if (blocking) waits.push(blocking.at.getTime() + HOUR - now.getTime());
    }
    const minutes = Math.ceil(Math.max(0, ...waits) / 60_000);
    need(!waits.length, `Too many codes requested. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`);
    const [row] = await tx
      .insert(loginCodes)
      .values({ email, ipHash, codeHash: codeHash(ctx, email, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000), createdAt: now })
      .returning({ id: loginCodes.id });
    return row!.id;
  });
  await ctx.mail({ to: email, subject: `${code} is your Followthrough code`, text: `Your sign in code is ${code}. It works for ${CODE_MINUTES} minutes.\n\nIf you didn't ask for this, ignore it.`, key: `login:${id}` });
  return ctx.env.demo ? code : null;
}

export async function verifyCode(ctx: Ctx, rawEmail: string, code: string): Promise<{ token: string; user: User; expiresAt: Date }> {
  const email = cleanEmail(rawEmail);
  const now = ctx.now();
  const [latest] = await ctx.db.select().from(loginCodes).where(eq(loginCodes.email, email)).orderBy(desc(loginCodes.createdAt)).limit(1);
  const stale = "That code has expired. Ask for a new one.";
  need(latest && !latest.usedAt && latest.expiresAt > now, stale);
  // Count the attempt before checking it, so parallel guesses can't slip past the limit.
  const [counted] = await ctx.db
    .update(loginCodes)
    .set({ attempts: sql`${loginCodes.attempts} + 1` })
    .where(and(eq(loginCodes.id, latest.id), lt(loginCodes.attempts, MAX_ATTEMPTS)))
    .returning({ id: loginCodes.id });
  need(counted, stale);
  need(timingSafeEqual(Buffer.from(latest.codeHash, "hex"), Buffer.from(codeHash(ctx, email, code.trim()), "hex")), "That code isn't right. Check the email and try again.");
  const [used] = await ctx.db
    .update(loginCodes)
    .set({ usedAt: now })
    .where(and(eq(loginCodes.id, latest.id), isNull(loginCodes.usedAt)))
    .returning({ id: loginCodes.id });
  need(used, stale);
  await ctx.db.insert(users).values({ email }).onConflictDoNothing();
  const [user] = await ctx.db.select().from(users).where(eq(users.email, email));
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * HOUR);
  await ctx.db.insert(sessions).values({ tokenHash: hash(token), userId: user!.id, expiresAt });
  return { token, user: user!, expiresAt };
}

export async function userForToken(ctx: Ctx, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [row] = await ctx.db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, ctx.now()), isNull(users.deletedAt)));
  return row?.user ?? null;
}

/** Call before writing something new for a person, in the same transaction, so it can't land on an account being deleted in another tab. */
export async function stillHere(tx: Db, user: User): Promise<void> {
  const [row] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, user.id), isNull(users.deletedAt))).for("key share");
  need(row, "This account has been deleted.");
}

export async function endSession(ctx: Ctx, token: string): Promise<void> {
  await ctx.db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
}

export const isAdmin = (ctx: Ctx, user: User) => ctx.env.adminEmails.includes(user.email);

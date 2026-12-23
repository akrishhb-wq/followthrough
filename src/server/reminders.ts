import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { deadline } from "@/lib/format";
import { addDays, dayNumber, isTimeZone, localDate, localHour, startOfDay } from "@/lib/time";
import { MAX_ATTEMPTS_PER_DAY } from "./checkins";
import type { Ctx } from "./context";
import { challenges, checkins, enrolments, tasks, users, type User } from "./schema";

/** Reminders go out from 6 pm where the person is. Later hours are only for ones that failed or were missed. */
const FROM_HOUR = 18;
const UNTIL_HOUR = 21;
/** Stop in time for the job's own limit. The next hour picks up anyone left. */
const MAX_RUN_MS = 240_000;

const mac = (ctx: Ctx, userId: string) => createHmac("sha256", ctx.env.secret).update(`stop-reminders:${userId}`).digest();
export const stopToken = (ctx: Ctx, userId: string) => `${userId}.${mac(ctx, userId).toString("base64url")}`;

/** Who a stop link belongs to, or null if we didn't make it. */
export async function userForStopToken(ctx: Ctx, token: string): Promise<User | null> {
  const [userId = "", signature = ""] = token.split(".");
  const given = Buffer.from(signature, "base64url");
  const expected = mac(ctx, userId);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
  return user ?? null;
}

export async function stopByToken(ctx: Ctx, token: string): Promise<boolean> {
  const user = await userForStopToken(ctx, token);
  if (user) await setReminders(ctx, user, false);
  return Boolean(user);
}

export async function setReminders(ctx: Ctx, user: User, on: boolean): Promise<void> {
  await ctx.db.update(users).set({ reminders: on }).where(eq(users.id, user.id));
}

export async function saveTimeZone(ctx: Ctx, user: User, timeZone: unknown): Promise<void> {
  if (typeof timeZone !== "string" || timeZone.length > 64 || !isTimeZone(timeZone) || timeZone === user.timeZone) return;
  await ctx.db.update(users).set({ timeZone }).where(eq(users.id, user.id));
}

interface Due {
  title: string;
  day: number;
  lengthDays: number;
  tasks: string[];
  closes: Date;
  link: string;
}

/** Everyone who can still send proof for the challenge day that's running now. */
async function peopleDue(ctx: Ctx): Promise<Map<string, { user: User; zone: string; due: Due[] }>> {
  const now = ctx.now();
  const people = new Map<string, { user: User; zone: string; due: Due[] }>();
  const open = await ctx.db
    .select()
    .from(challenges)
    // A day of slack, because it's already tomorrow in some places.
    .where(and(eq(challenges.status, "open"), lte(challenges.startDate, addDays(localDate(now, "UTC"), 1))))
    .orderBy(asc(challenges.startDate), asc(challenges.id));
  for (const challenge of open) {
    const day = dayNumber(challenge.startDate, challenge.timeZone, now);
    if (day < 1 || day > challenge.lengthDays) continue;
    const [taskRows, rows, sent] = await Promise.all([
      ctx.db.select({ id: tasks.id, title: tasks.title }).from(tasks).where(eq(tasks.challengeId, challenge.id)).orderBy(asc(tasks.position)),
      ctx.db
        .select({ enrolmentId: enrolments.id, user: users })
        .from(enrolments)
        .innerJoin(users, eq(users.id, enrolments.userId))
        .where(and(eq(enrolments.challengeId, challenge.id), eq(enrolments.status, "active"), isNull(enrolments.outcome), eq(users.reminders, true))),
      ctx.db
        .select({ enrolmentId: checkins.enrolmentId, taskId: checkins.taskId, status: checkins.status, attempts: checkins.attempts })
        .from(checkins)
        .where(and(eq(checkins.day, day), inArray(checkins.taskId, ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.challengeId, challenge.id))))),
    ]);
    // Rejected proof can be sent again until the tries run out.
    const closed = new Set(sent.filter((s) => s.status !== "rejected" || s.attempts >= MAX_ATTEMPTS_PER_DAY).map((s) => `${s.enrolmentId}:${s.taskId}`));
    for (const { enrolmentId, user } of rows) {
      const left = taskRows.filter((t) => !closed.has(`${enrolmentId}:${t.id}`));
      if (!left.length) continue;
      const person = people.get(user.id) ?? { user, zone: user.timeZone ?? challenge.timeZone, due: [] };
      person.due.push({
        title: challenge.title,
        day,
        lengthDays: challenge.lengthDays,
        tasks: left.map((t) => t.title),
        closes: startOfDay(addDays(challenge.startDate, day), challenge.timeZone),
        link: `${ctx.env.appUrl}/e/${enrolmentId}`,
      });
      people.set(user.id, person);
    }
  }
  return people;
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

function compose(ctx: Ctx, user: User, zone: string, due: Due[]) {
  const token = stopToken(ctx, user.id);
  const blocks = due.map((d) =>
    [
      `${oneLine(d.title)}, day ${d.day} of ${d.lengthDays}`,
      `Still to send: ${d.tasks.map(oneLine).join(", ")}`,
      // The last minute of the day. "12:00 am" leaves people guessing which night.
      `Closes: ${deadline(new Date(d.closes.getTime() - 60_000), zone)}`,
      d.link,
    ].join("\n"),
  );
  return {
    subject: due.length === 1 ? `Day ${due[0]!.day}: ${oneLine(due[0]!.title)}` : `${due.length} challenges still need today's proof`,
    text: [`Hi ${oneLine(user.name)},`, ...blocks, `Stop these reminders: ${ctx.env.appUrl}/stop/${token}`].join("\n\n"),
    // Mail apps turn these into their own unsubscribe button, which works in one tap.
    headers: { "List-Unsubscribe": `<${ctx.env.appUrl}/api/stop/${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

/** The hourly job. One email a day at most, however many challenges someone is in. */
export async function sendReminders(ctx: Ctx): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const started = Date.now();
  for (const { user, zone, due } of (await peopleDue(ctx)).values()) {
    if (Date.now() - started > MAX_RUN_MS) break;
    const hour = localHour(ctx.now(), zone);
    if (hour < FROM_HOUR || hour >= UNTIL_HOUR) continue;
    const today = localDate(ctx.now(), zone);
    // Claim the day before sending, so two runs at once can't both email someone.
    const [claimed] = await ctx.db
      .update(users)
      .set({ remindedOn: today })
      .where(and(eq(users.id, user.id), eq(users.reminders, true), or(isNull(users.remindedOn), lt(users.remindedOn, today))))
      .returning({ id: users.id });
    if (!claimed) continue;
    try {
      await ctx.mail({ to: user.email, key: `reminder:${user.id}:${today}`, ...compose(ctx, user, zone, due) });
      result.sent++;
    } catch (error) {
      console.error(`Reminder for ${user.id} failed and will be retried: ${error instanceof Error ? error.message : String(error)}`);
      await ctx.db.update(users).set({ remindedOn: user.remindedOn }).where(and(eq(users.id, user.id), eq(users.remindedOn, today)));
      result.failed++;
    }
  }
  return result;
}

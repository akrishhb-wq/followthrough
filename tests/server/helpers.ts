import sharp from "sharp";
import { eq } from "drizzle-orm";
import { requestCode, verifyCode } from "@/server/auth";
import { createChallenge, type ChallengeInput } from "@/server/challenges";
import type { Ctx } from "@/server/context";
import { openDb, type Db } from "@/server/db";
import { confirmPayment, join } from "@/server/enrolments";
import { readEnv } from "@/server/env";
import type { Mailer } from "@/server/mail";
import { demoPayments, type Payments } from "@/server/payments";
import { tasks, users, type Challenge, type User } from "@/server/schema";
import { HOUR } from "@/lib/time";

export type Moves = { kind: "refund" | "transfer"; key: string; amountCents: number }[];

export async function world(options: { demo?: boolean; db?: Db } = {}) {
  let clock = new Date("2027-01-31T00:00:00Z").getTime(); // Sunday 11am in Sydney
  const moves: Moves = [];
  const mail: Parameters<Mailer>[0][] = [];
  let failing = false;
  const guard = () => {
    if (failing) throw new Error("Stripe is down");
  };
  const payments: Payments = {
    ...demoPayments(),
    refund: async ({ key, amountCents }) => {
      guard();
      moves.push({ kind: "refund", key, amountCents });
      return `re_${key}`;
    },
    payCreator: async ({ key, amountCents }) => {
      guard();
      moves.push({ kind: "transfer", key, amountCents });
      return `tr_${key}`;
    },
  };
  const ctx: Ctx = {
    db: options.db ?? (await openDb(undefined, "memory://")),
    env: readEnv({ NODE_ENV: "test", DEMO: options.demo === false ? "0" : "1", ADMIN_EMAILS: "admin@example.com" }),
    payments,
    judge: null,
    mail: async (m) => void mail.push(m),
    now: () => new Date(clock),
  };

  const person = async (name: string, extra: Partial<User> = {}): Promise<User> => {
    const [user] = await ctx.db.insert(users).values({ email: `${name.toLowerCase()}@example.com`, name, ...extra }).returning();
    return user!;
  };
  const creator = await person("Creator", { payoutsReady: true, stripeAccountId: "acct_1" });
  const admin = await person("Admin");

  const challenge = async (over: Partial<ChallengeInput> = {}): Promise<Challenge> =>
    createChallenge(ctx, creator, {
      title: "Read 20 pages a day",
      summary: "Twenty pages, every day.",
      lengthDays: 7,
      startDate: "2027-02-01",
      timeZone: "Australia/Sydney",
      priceCents: 4000,
      cashBackCents: 2000,
      places: null,
      reward: "A group call",
      rewardDetail: "https://example.com/call",
      tasks: [{ title: "Read 20 pages", proof: "note", guide: "What did you read?" }],
      perks: [],
      ...over,
    } satisfies ChallengeInput);

  const joinAs = async (user: User, c: Challenge, invite?: string) => {
    const { enrolment, checkoutUrl } = await join(ctx, user, { challengeId: c.id, acceptedRules: true, adult: true, invite });
    if (checkoutUrl) await confirmPayment(ctx, (await payments.paid(new URL(checkoutUrl).searchParams.get("session")!))!);
    return enrolment;
  };
  const taskOf = async (c: Challenge) => (await ctx.db.select().from(tasks).where(eq(tasks.challengeId, c.id)))[0]!.id;

  return {
    ctx, moves, mail, creator, admin, person, challenge, joinAs, taskOf,
    at: (iso: string) => void (clock = new Date(iso).getTime()),
    /** Noon in Sydney on a given day of a challenge that starts on 1 February 2027. */
    day: (n: number) => void (clock = Date.parse("2027-02-01T01:00:00Z") + (n - 1) * 24 * HOUR),
    breakPayments: (value: boolean) => void (failing = value),
    signIn: async (email: string) => {
      await requestCode(ctx, email, "1.1.1.1");
      return verifyCode(ctx, email, /\d{6}/.exec(mail.at(-1)!.text)![0]);
    },
  };
}

let counter = 0;
export const note = (seed = "") => `Read chapter ${++counter} ${seed} today, about how the lighthouse keeper mends the radio and finally hears a voice answer.`;

/** A photo-like image: smooth shapes, different for each seed. */
export async function picture(seed: number, quality = 90): Promise<Buffer> {
  const random = (n: number) => Math.abs(Math.sin(seed * 999 + n * 77) * 10_000) % 1;
  const shapes = Array.from({ length: 14 }, (_, i) => `<circle cx="${random(i) * 640}" cy="${random(i + 50) * 480}" r="${30 + random(i + 100) * 110}" fill="hsl(${random(i + 150) * 360} 60% ${random(i + 200) * 90}%)"/>`).join("");
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#888"/>${shapes}</svg>`)).jpeg({ quality }).toBuffer();
}

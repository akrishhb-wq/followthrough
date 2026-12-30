/** Fills an empty local database with made-up people, by running them through the real app code. */
import sharp from "sharp";
import { addDays, HOUR, localDate, startOfDay } from "@/lib/time";
import { createChallenge, postNudge } from "@/server/challenges";
import { submitProof } from "@/server/checkins";
import type { Ctx } from "@/server/context";
import { openDb } from "@/server/db";
import { confirmPayment, join } from "@/server/enrolments";
import { readEnv } from "@/server/env";
import { demoPayments } from "@/server/payments";
import { tasks, users, type Challenge, type Enrolment, type User } from "@/server/schema";
import { eq } from "drizzle-orm";

const env = readEnv(process.env);
if (!env.demo || env.databaseUrl) throw new Error("The seed only runs in demo mode on the embedded database.");
const ZONE = "Australia/Sydney";
let clock = Date.now();
const ctx: Ctx = { db: await openDb(undefined), env, payments: demoPayments(), judge: null, mail: async () => {}, now: () => new Date(clock) };
if ((await ctx.db.select().from(users).limit(1)).length) {
  console.log("There's already data here. Delete the .data folder first if you want to start again.");
  process.exit(0);
}

const today = localDate(new Date(), ZONE);
const noon = (date: string) => startOfDay(date, ZONE).getTime() + 12 * HOUR;
const person = async (name: string, payoutsReady = false): Promise<User> =>
  (await ctx.db.insert(users).values({ name, email: `${name.toLowerCase()}@example.com`, payoutsReady, stripeAccountId: payoutsReady ? `demo_acct_${name}` : null }).returning())[0]!;

const drawing = async (n: number, words: string): Promise<Buffer> => {
  const hue = (n * 47) % 360;
  const lines = Array.from({ length: 11 }, (_, i) => `<rect x="${150 + (n % 5) * 9}" y="${120 + i * 26}" width="${170 + ((n * 31 + i * 53) % 60)}" height="7" fill="#777"/><rect x="${430 + (n % 5) * 9}" y="${120 + i * 26}" width="${150 + ((n * 17 + i * 41) % 80)}" height="7" fill="#777"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="hsl(${hue} 35% ${38 + (n % 4) * 9}%)"/><g transform="rotate(${(n % 9) - 4} 400 300)"><rect x="120" y="80" width="280" height="370" fill="#f7f3ea"/><rect x="404" y="80" width="280" height="370" fill="#efe9dc"/>${lines}</g><rect x="${120 + ((n * 67) % 260)}" y="${430 + (n % 3) * 20}" width="330" height="100" fill="#fff"/><text x="${140 + ((n * 67) % 260)}" y="${492 + (n % 3) * 20}" font-size="38" font-family="Helvetica" fill="#1b2a6b">${words}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
};

const maya = await person("Maya", true);
const theo = await person("Theo", true);
const names = ["Sam", "Priya", "Jordan", "Lena", "Omar", "Chloe", "Kai", "Ines", "Noah", "Ruby", "Tom", "Anika"];
const people = await Promise.all(names.map((n) => person(n)));

const enter = async (user: User, challenge: Challenge, invite?: string) => {
  const { enrolment, checkoutUrl } = await join(ctx, user, { challengeId: challenge.id, acceptedRules: true, adult: true, invite });
  if (checkoutUrl) await confirmPayment(ctx, (await ctx.payments!.paid(new URL(checkoutUrl).searchParams.get("session")!))!);
  return enrolment;
};

// A paid challenge on day 11 of 21.
const DAY = 11;
const start = addDays(today, 1 - DAY);
clock = noon(addDays(start, -5));
const reading = await createChallenge(ctx, maya, {
  title: "Read 20 pages a day", summary: "Twenty pages of any book, every day, with a group doing the same.", lengthDays: 21, startDate: start, timeZone: ZONE,
  priceCents: 4000, cashBackCents: 2000, reward: "A live group call with Maya", rewardDetail: "https://example.com/group-call",
  tasks: [{ title: "Read 20 pages", proof: "photo", guide: "Your open book with today's code words on paper beside it." }],
  perks: [{ title: "Maya's reading list", points: 90, detail: "https://example.com/reading-list" }, { title: "10% off the course", points: 250, detail: "READ10" }],
});
const joined: Enrolment[] = [];
for (const [i, user] of people.entries()) joined.push(await enter(user, reading, i === 1 ? joined[0]!.inviteCode : undefined));
const [task] = await ctx.db.select().from(tasks).where(eq(tasks.challengeId, reading.id));
const misses: Record<string, number[]> = { Priya: [5], Jordan: [3, 9], Lena: [6], Omar: [4, 5, 6, 7, 8, 9, 10], Kai: [7], Noah: [8, 9, 10], Tom: [8, 9, 10], Ines: [2] };
for (let day = 1; day <= DAY; day++) {
  clock = noon(addDays(start, day - 1));
  if (day === DAY) clock = Math.min(clock, Date.now());
  if (day === 7) await postNudge(ctx, maya, reading.id, "One week in. If you missed a day, that's what the day off is for. Pick the book back up tonight.", "https://example.com/week-one");
  for (const [i, user] of people.entries()) {
    if (misses[user.name]?.includes(day) || (day === DAY && i % 3 === 0)) continue;
    // Most proof is clear. Some goes to people, like it would for real.
    ctx.judge = async () => (day >= DAY - 1 && i % 4 === 1 ? null : { approve: true, confidence: 0.93, reason: "Open book with both code words in view." });
    const { todaysCode } = await import("@/server/checkins");
    await submitProof(ctx, user, { enrolmentId: joined[i]!.id, taskId: task!.id, day, photo: await drawing(day * 13 + i * 7, todaysCode(ctx, joined[i]!.id, day)) });
  }
}

// Two that are still open to join.
clock = Date.now();
await createChallenge(ctx, theo, {
  title: "One focused hour", summary: "One hour of study a day with your phone in another room.", lengthDays: 14, startDate: addDays(today, 6), timeZone: ZONE,
  priceCents: 2500, cashBackCents: 1000, places: 30, reward: "", rewardDetail: "",
  tasks: [{ title: "Study for one hour", proof: "photo", guide: "Your desk and notes, with today's code words written on the page." }, { title: "Write what you learned", proof: "note", guide: "Two or three sentences in your own words." }],
  perks: [],
});
const mornings = await createChallenge(ctx, maya, {
  title: "No phone before 9", summary: "Start the day without a screen, then write down what you did instead.", lengthDays: 7, startDate: addDays(today, 1), timeZone: ZONE,
  priceCents: 0, cashBackCents: 0, reward: "", rewardDetail: "",
  tasks: [{ title: "Keep your phone away until 9", proof: "note", guide: "What did you do with the time? Two or three sentences." }],
  perks: [{ title: "Private Q and A", points: 60, detail: "https://example.com/q-and-a" }],
});
for (const user of people.slice(0, 5)) await enter(user, mornings);

console.log("Done. Sign in as sam@example.com (participant), maya@example.com (creator) or set ADMIN_EMAILS to use the admin page.");
process.exit(0);

"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { RULES } from "@/lib/rules";
import { deleteAccount } from "@/server/account";
import { appealProof, decideAppeal, decideAudit, requestRefund } from "@/server/appeals";
import { endSession, requestCode, verifyCode } from "@/server/auth";
import { cancelChallenge, createChallenge, editWords, postNudge } from "@/server/challenges";
import { saveTimeZone, setReminders, stopByToken } from "@/server/reminders";
import { creatorVerdict, peerVerdict, submitProof } from "@/server/checkins";
import type { Ctx } from "@/server/context";
import { sendEmails } from "@/server/emails";
import { join, leave, setShared } from "@/server/enrolments";
import { askToHear, stopAsking } from "@/server/interest";
import { need, UserError } from "@/server/errors";
import { users, type User } from "@/server/schema";
import { ctx, currentUser, safePath, SESSION_COOKIE } from "@/server/session";

export type ActionResult = { ok?: true; error?: string; code?: string } | null;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};
const cents = (form: FormData, name: string) => Math.round(Number(text(form, name) || 0) * 100);

/** Runs a change. Problems the person can fix come back as text. Anything else is logged and kept vague. */
async function attempt(work: () => Promise<ActionResult | void>): Promise<ActionResult> {
  try {
    return (await work()) ?? { ok: true };
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong on our side. Try again in a minute." };
  }
}

async function asUser(work: (c: Ctx, user: User) => Promise<void>): Promise<ActionResult> {
  const result = await attempt(async () => {
    const user = await currentUser();
    need(user, "You've been signed out. Sign in and try again.");
    await work(await ctx(), user);
  });
  if (result?.ok) revalidatePath("/", "layout");
  return result;
}

export async function sendCode(form: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const code = await requestCode(await ctx(), text(form, "email"), ip);
    return { ok: true, ...(code ? { code } : {}) };
  });
}

export async function signIn(form: FormData): Promise<ActionResult> {
  let to = safePath(text(form, "next"));
  const result = await attempt(async () => {
    const c = await ctx();
    const { token, user, expiresAt } = await verifyCode(c, text(form, "email"), text(form, "code"));
    (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: c.env.appUrl.startsWith("https"), path: "/", expires: expiresAt });
    if (!user.name) to = `/welcome?next=${encodeURIComponent(to)}`;
  });
  if (result?.ok) redirect(to);
  return result;
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await endSession(await ctx(), token);
  jar.delete(SESSION_COOKIE);
  redirect("/");
}

export async function saveName(form: FormData): Promise<ActionResult> {
  const result = await asUser(async (c, user) => {
    const name = text(form, "name").trim();
    need(name.length >= 2 && name.length <= 40, "Use a name of 2 to 40 characters.");
    await c.db.update(users).set({ name }).where(eq(users.id, user.id));
  });
  if (result?.ok) redirect(safePath(text(form, "next")));
  return result;
}

export async function removeAccount(form: FormData): Promise<ActionResult> {
  const result = await asUser(async (c, user) => {
    await deleteAccount(c, user, text(form, "email"));
    (await cookies()).delete(SESSION_COOKIE);
  });
  if (result?.ok) redirect("/delete?done=1");
  return result;
}

/** Runs quietly in the background, so there's nothing to redraw. */
export async function rememberTimeZone(timeZone: string): Promise<void> {
  await attempt(async () => {
    const user = await currentUser();
    if (user) await saveTimeZone(await ctx(), user, timeZone);
  });
}

export const reminders = async (form: FormData) => asUser((c, user) => setReminders(c, user, text(form, "on") === "1"));

/** Works without signing in. The link in the email is the proof. */
export async function stopReminders(form: FormData): Promise<ActionResult> {
  const result = await attempt(async () => {
    need(await stopByToken(await ctx(), text(form, "token")), "That link doesn't work. Sign in to turn reminders off.");
  });
  if (result?.ok) revalidatePath("/", "layout");
  return result;
}

export async function joinChallenge(form: FormData): Promise<ActionResult> {
  let to = "";
  const result = await asUser(async (c, user) => {
    const { enrolment, checkoutUrl } = await join(c, user, { challengeId: text(form, "challengeId"), acceptedRules: form.has("rules"), adult: form.has("adult"), invite: text(form, "invite") || undefined, version: text(form, "version") });
    to = checkoutUrl ?? `/e/${enrolment.id}`;
  });
  if (result?.ok) redirect(to);
  return result;
}

export const interest = async (form: FormData) => asUser((c, user) => (text(form, "on") === "1" ? askToHear : stopAsking)(c, user, text(form, "id")));

export async function sendProof(form: FormData): Promise<ActionResult> {
  return asUser(async (c, user) => {
    const photo = form.get("photo");
    await submitProof(c, user, {
      enrolmentId: text(form, "enrolmentId"),
      taskId: text(form, "taskId"),
      day: Number(text(form, "day")),
      note: text(form, "note"),
      photo: photo instanceof File ? Buffer.from(await photo.arrayBuffer()) : undefined,
    });
  });
}

/** A decision someone else is waiting to hear about. They're emailed once the page has answered. */
const decide = async (work: (c: Ctx, user: User) => Promise<void>) =>
  asUser(async (c, user) => {
    await work(c, user);
    after(() => sendEmails(c, Date.now() + 20_000));
  });

const verdict = (form: FormData) => {
  const value = text(form, "verdict");
  need(value === "approve" || value === "reject", "Pick yes or no.");
  return value;
};
export const reviewPeer = async (form: FormData) => decide((c, user) => peerVerdict(c, user, text(form, "id"), verdict(form)));
export const reviewAsCreator = async (form: FormData) => decide((c, user) => creatorVerdict(c, user, text(form, "id"), verdict(form), text(form, "reason")));
export const appeal = async (form: FormData) => asUser((c, user) => appealProof(c, user, text(form, "id"), text(form, "reason")));
export const askRefund = async (form: FormData) => asUser((c, user) => requestRefund(c, user, text(form, "id"), text(form, "reason")));
export const leaveChallenge = async (form: FormData) => asUser((c, user) => leave(c, user, text(form, "id")));
export const share = async (form: FormData) => asUser((c, user) => setShared(c, user, text(form, "id"), text(form, "on") === "1"));
export const nudge = async (form: FormData) => asUser((c, user) => postNudge(c, user, text(form, "id"), text(form, "body"), text(form, "video")));
export const cancel = async (form: FormData) => asUser((c, user) => cancelChallenge(c, user, text(form, "id")));
export const ruleOnAppeal = async (form: FormData) => decide((c, user) => decideAppeal(c, user, text(form, "id"), verdict(form) === "approve", text(form, "note")));
export const ruleOnAudit = async (form: FormData) => asUser((c, user) => decideAudit(c, user, text(form, "id"), verdict(form) === "approve", text(form, "note")));

export async function publish(form: FormData): Promise<ActionResult> {
  let to = "";
  const result = await asUser(async (c, user) => {
    const items = <T,>(count: number, read: (i: number) => T | null) => Array.from({ length: count }, (_, i) => read(i)).filter((x): x is NonNullable<typeof x> => x !== null);
    const challenge = await createChallenge(c, user, {
      title: text(form, "title"),
      summary: text(form, "summary"),
      lengthDays: Number(text(form, "lengthDays")),
      startDate: text(form, "startDate"),
      timeZone: text(form, "timeZone"),
      priceCents: cents(form, "price"),
      cashBackCents: cents(form, "cashBack"),
      places: text(form, "places").trim() ? Number(text(form, "places")) : null,
      reward: text(form, "reward"),
      rewardDetail: text(form, "rewardDetail"),
      tasks: items(RULES.maxTasks, (i) => (text(form, `task${i}`).trim() ? { title: text(form, `task${i}`), proof: text(form, `proof${i}`), guide: text(form, `guide${i}`) } : null)),
      perks: items(RULES.maxPerks, (i) => (text(form, `perk${i}`).trim() ? { title: text(form, `perk${i}`), points: Number(text(form, `points${i}`)), detail: text(form, `detail${i}`) } : null)),
    }, text(form, "from") || undefined);
    after(() => sendEmails(c, Date.now() + 20_000));
    to = `/creator/${challenge.id}`;
  });
  if (result?.ok) redirect(to);
  return result;
}

export async function saveWords(form: FormData): Promise<ActionResult> {
  const id = text(form, "id");
  const result = await asUser((c, user) => {
    const all = (name: string) => form.getAll(name).map(String);
    const [taskTitles, guides, perkTitles, details] = [all("taskTitle"), all("guide"), all("perkTitle"), all("detail")];
    return editWords(c, user, id, {
      title: text(form, "title"),
      summary: text(form, "summary"),
      reward: text(form, "reward"),
      rewardDetail: text(form, "rewardDetail"),
      tasks: all("taskId").map((taskId, i) => ({ id: taskId, title: taskTitles[i], guide: guides[i] })),
      perks: all("perkId").map((perkId, i) => ({ id: perkId, title: perkTitles[i], detail: details[i] })),
    });
  });
  if (result?.ok) redirect(`/creator/${id}`);
  return result;
}

export async function setUpPayouts(): Promise<ActionResult> {
  let to = "";
  const result = await asUser(async (c, user) => {
    need(c.payments, "Paid challenges aren't open yet.");
    let account = user.stripeAccountId;
    if (!account) {
      account = await c.payments.createAccount(user.email);
      await c.db.update(users).set({ stripeAccountId: account }).where(eq(users.id, user.id));
    }
    to = await c.payments.onboardingUrl(account, `${c.env.appUrl}/creator?payouts=1`);
  });
  if (result?.ok) redirect(to);
  return result;
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { creatorVerdict, submitProof } from "@/server/checkins";
import { cronAllowed } from "@/server/cron";
import { leave } from "@/server/enrolments";
import { readEnv } from "@/server/env";
import { mailerFor } from "@/server/mail";
import { saveTimeZone, sendReminders, setReminders, stopByToken, stopToken, userForStopToken } from "@/server/reminders";
import { users, type User } from "@/server/schema";
import { note, world } from "./helpers";

/** A free challenge from 1 February 2027 in Sydney, with one person in it. */
async function started(timeZone: string | null = null) {
  const w = await world();
  const c = await w.challenge({ priceCents: 0, cashBackCents: 0 });
  const ann = await w.person("Ann", { timeZone });
  const enrolment = await w.joinAs(ann, c);
  const send = async (day: number) => submitProof(w.ctx, ann, { enrolmentId: enrolment.id, taskId: await w.taskOf(c), day, note: note() });
  return { w, c, ann, enrolment, send };
}
const row = async (w: Awaited<ReturnType<typeof world>>, user: User) => (await w.ctx.db.select().from(users).where(eq(users.id, user.id)))[0]!;

describe("daily reminders", () => {
  it("emails once a day in the evening, only while proof is missing", async () => {
    const { w, enrolment, send } = await started();
    w.at("2027-01-31T07:00:00Z"); // 6 pm the day before it starts
    expect(await sendReminders(w.ctx)).toEqual({ sent: 0, failed: 0 });
    w.at("2027-02-01T06:59:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 0, failed: 0 });
    w.at("2027-02-01T07:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 1, failed: 0 });
    const [mail] = w.mail;
    expect(mail).toMatchObject({ to: "ann@example.com", subject: "Day 1: Read 20 pages a day" });
    expect(mail!.text).toContain("day 1 of 7\nStill to send: Read 20 pages\nCloses: Mon");
    expect(mail!.text).toMatch(/1 Feb.*11:59\s?pm AEDT/);
    expect(mail!.text).toContain(`http://localhost:3000/e/${enrolment.id}`);
    w.at("2027-02-01T08:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 0, failed: 0 });

    w.day(2);
    await send(2);
    w.at("2027-02-02T07:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 0, failed: 0 });
    w.at("2027-02-07T07:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 1, failed: 0 });
    w.at("2027-02-08T07:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 0, failed: 0 });
  });

  it("uses the person's own evening and clock", async () => {
    const { w } = await started("Europe/London");
    w.at("2027-02-01T07:00:00Z"); // 6 pm in Sydney, 7 am in London
    expect((await sendReminders(w.ctx)).sent).toBe(0);
    w.at("2027-02-01T18:00:00Z"); // 6 pm in London, already day 2 in Sydney
    expect((await sendReminders(w.ctx)).sent).toBe(1);
    expect(w.mail[0]!.text).toContain("day 2 of 7");
    expect(w.mail[0]!.text).toMatch(/2 Feb.*12:59\s?pm GMT/);
  });

  it("doesn't email late at night if the job was down all evening", async () => {
    const { w } = await started();
    w.at("2027-02-01T10:00:00Z"); // 9 pm
    expect((await sendReminders(w.ctx)).sent).toBe(0);
  });

  it("sends one email for several challenges, naming only what's left", async () => {
    const { w, ann, send } = await started();
    const two = await w.challenge({
      title: "Study\nhour", priceCents: 0, cashBackCents: 0,
      tasks: [{ title: "Study", proof: "note", guide: "What?" }, { title: "Write it up", proof: "note", guide: "How?" }],
    });
    const other = await w.joinAs(ann, two);
    w.day(1);
    await submitProof(w.ctx, ann, { enrolmentId: other.id, taskId: await w.taskOf(two), day: 1, note: note() });
    w.at("2027-02-01T07:00:00Z");
    expect((await sendReminders(w.ctx)).sent).toBe(1);
    expect(w.mail[0]!.subject).toBe("2 challenges still need today's proof");
    expect(w.mail[0]!.text).toContain("Study hour, day 1 of 7\nStill to send: Write it up\n");
    w.day(2);
    await send(2);
    w.at("2027-02-02T07:00:00Z");
    await sendReminders(w.ctx);
    expect(w.mail[1]!.subject).toBe("Day 2: Study hour");
  });

  it("reminds people whose proof was rejected, until their tries run out", async () => {
    const { w, send } = await started();
    w.day(1);
    const reject = async () => creatorVerdict(w.ctx, w.creator, (await send(1)).id, "reject", "Not about a book");
    await reject();
    w.at("2027-02-01T07:00:00Z");
    expect((await sendReminders(w.ctx)).sent).toBe(1);
    w.day(2);
    for (let i = 0; i < 3; i++) await creatorVerdict(w.ctx, w.creator, (await send(2)).id, "reject", "Not about a book");
    w.at("2027-02-02T07:00:00Z");
    expect((await sendReminders(w.ctx)).sent).toBe(0);
  });

  it("leaves out people who left", async () => {
    const { w, ann, enrolment } = await started();
    await leave(w.ctx, ann, enrolment.id);
    w.at("2027-02-01T07:00:00Z");
    expect((await sendReminders(w.ctx)).sent).toBe(0);
  });

  it("tries again next hour if the email failed, without stopping the others", async () => {
    const { w, c } = await started();
    await w.joinAs(await w.person("Bob"), c);
    const deliver = w.ctx.mail;
    vi.spyOn(console, "error").mockImplementation(() => {});
    w.ctx.mail = async (m) => (m.to.startsWith("ann") ? Promise.reject(new Error("down")) : deliver(m));
    w.at("2027-02-01T07:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 1, failed: 1 });
    w.ctx.mail = deliver;
    w.at("2027-02-01T08:00:00Z");
    expect(await sendReminders(w.ctx)).toEqual({ sent: 1, failed: 0 });
    expect(w.mail.map((m) => m.to).sort()).toEqual(["ann@example.com", "bob@example.com"]);
  });
});

describe("stopping reminders", () => {
  it("works from the email without signing in, and can be undone", async () => {
    const { w, ann } = await started();
    w.at("2027-02-01T07:00:00Z");
    await sendReminders(w.ctx);
    const token = /\/stop\/(\S+)/.exec(w.mail[0]!.text)![1]!;
    expect(w.mail[0]!.headers).toEqual({ "List-Unsubscribe": `<http://localhost:3000/api/stop/${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    // Looking changes nothing, because mail scanners open links.
    expect((await userForStopToken(w.ctx, token))?.id).toBe(ann.id);
    expect((await row(w, ann)).reminders).toBe(true);
    expect(await stopByToken(w.ctx, token)).toBe(true);
    w.at("2027-02-02T07:00:00Z");
    expect((await sendReminders(w.ctx)).sent).toBe(0);
    await setReminders(w.ctx, ann, true);
    expect((await sendReminders(w.ctx)).sent).toBe(1);
  });

  it("refuses links we didn't make", async () => {
    const { w, ann } = await started();
    const signature = stopToken(w.ctx, w.creator.id).split(".")[1];
    for (const bad of ["", ".", ann.id, `${ann.id}.`, `${ann.id}.${signature}`, `${ann.id}.%%%`]) expect(await stopByToken(w.ctx, bad), bad).toBe(false);
    expect((await row(w, ann)).reminders).toBe(true);
  });
});

it("saves only real time zones", async () => {
  const w = await world();
  const ann = await w.person("Ann");
  for (const bad of ["Mars/Base", "", 5, "x".repeat(100)]) await saveTimeZone(w.ctx, ann, bad);
  expect((await row(w, ann)).timeZone).toBeNull();
  await saveTimeZone(w.ctx, ann, "Europe/London");
  expect((await row(w, ann)).timeZone).toBe("Europe/London");
});

it("runs scheduled jobs only with the right secret", async () => {
  const w = await world();
  const asks = (authorization?: string) => cronAllowed(w.ctx, new Request("http://localhost/api/cron", { headers: authorization ? { authorization } : {} }));
  expect(asks("Bearer undefined")).toBe(false);
  w.ctx.env.cronSecret = "s3cret";
  expect([asks(), asks("Bearer nope"), asks("Bearer s3cret")]).toEqual([false, false, true]);
});

describe("sending through Resend", () => {
  afterEach(() => vi.unstubAllGlobals());
  const mail = mailerFor(readEnv({ NODE_ENV: "test", RESEND_API_KEY: "test", EMAIL_FROM: "a@example.com" }));
  const message = { to: "b@example.com", subject: "Hi", text: "Hello", key: "k1", headers: { "List-Unsubscribe": "<x>" } };
  it("waits and repeats the same request when told to slow down", async () => {
    const calls = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "0.01" } })).mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", calls);
    await mail(message);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls.mock.calls[1]![1]!.headers).toMatchObject({ "idempotency-key": "k1" });
    expect(JSON.parse(String(calls.mock.calls[1]![1]!.body))).toMatchObject({ to: "b@example.com", headers: { "List-Unsubscribe": "<x>" } });
  });
  it("gives up after three tries, and at once on other errors", async () => {
    const calls = vi.fn<typeof fetch>().mockImplementation(async () => new Response("", { status: 429, headers: { "retry-after": "0.01" } }));
    vi.stubGlobal("fetch", calls);
    await expect(mail(message)).rejects.toThrow("429");
    expect(calls).toHaveBeenCalledTimes(3);
    calls.mockReset().mockResolvedValue(new Response("", { status: 422 }));
    await expect(mail(message)).rejects.toThrow("422");
    expect(calls).toHaveBeenCalledTimes(1);
  });
});

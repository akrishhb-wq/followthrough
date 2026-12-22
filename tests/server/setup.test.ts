import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { requestCode, userForToken, verifyCode } from "@/server/auth";
import { createChallenge } from "@/server/challenges";
import { readEnv } from "@/server/env";
import { toVerdict } from "@/server/judge";
import { hashDistance, preparePhoto, SAME_PHOTO_BITS } from "@/server/photos";
import { picture, world } from "./helpers";

describe("sign in", () => {
  it("works once per code and expires", async () => {
    const w = await world({ demo: false });
    const { token, user } = await w.signIn("New@Example.com ");
    expect(user.email).toBe("new@example.com");
    expect((await userForToken(w.ctx, token))?.id).toBe(user.id);
    expect(await userForToken(w.ctx, `${token}x`)).toBeNull();
    const code = /\d{6}/.exec(w.mail.at(-1)!.text)![0];
    await expect(verifyCode(w.ctx, "new@example.com", code)).rejects.toThrow(/expired/);
    w.at("2027-04-01T00:00:00Z");
    expect(await userForToken(w.ctx, token)).toBeNull();
  });
  it("locks a code after five wrong guesses", async () => {
    const w = await world({ demo: false });
    expect(await requestCode(w.ctx, "a@example.com", "1.1.1.1")).toBeNull();
    const code = /\d{6}/.exec(w.mail.at(-1)!.text)![0];
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) await expect(verifyCode(w.ctx, "a@example.com", wrong)).rejects.toThrow(/isn't right/);
    await expect(verifyCode(w.ctx, "a@example.com", code)).rejects.toThrow(/expired/);
  });
  it("limits codes per email and says when to try again", async () => {
    const w = await world();
    await requestCode(w.ctx, "a@example.com", "1.1.1.1");
    w.at("2027-01-31T00:20:00Z");
    for (let i = 0; i < 4; i++) await requestCode(w.ctx, "a@example.com", `1.1.1.${i}`);
    await expect(requestCode(w.ctx, " A@example.com", "2.2.2.2")).rejects.toThrow("Too many codes requested. Try again in 40 minutes.");
    expect(w.mail).toHaveLength(5);
    await requestCode(w.ctx, "b@example.com", "1.1.1.1");
    w.at("2027-01-31T01:00:00Z");
    await requestCode(w.ctx, "a@example.com", "2.2.2.2");
    await expect(requestCode(w.ctx, "a@example.com", "2.2.2.2")).rejects.toThrow("in 20 minutes.");
  });
  it("limits codes per internet connection, however many addresses it has", async () => {
    const w = await world();
    for (let i = 0; i < 30; i++) await requestCode(w.ctx, `p${i}@example.com`, `2001:db8:1:2::${i.toString(16)}`);
    await expect(requestCode(w.ctx, "late@example.com", "2001:db8:1:2:ffff::1")).rejects.toThrow(/Too many/);
    await requestCode(w.ctx, "late@example.com", "2001:db8:1:3::1");
  });
});

describe("publishing", () => {
  it("refuses banned topics anywhere in the text", async () => {
    const w = await world();
    await expect(w.challenge({ summary: "Lose 5kg while reading" })).rejects.toThrow(/weight/);
    await expect(w.challenge({ rewardDetail: "You're in the prize draw" })).rejects.toThrow(/prize draw/);
  });
  it("refuses bad dates, unaffordable rewards and paid challenges without payouts", async () => {
    const w = await world();
    await expect(w.challenge({ startDate: "2027-01-31" })).rejects.toThrow(/tomorrow/);
    await expect(w.challenge({ cashBackCents: 3900 })).rejects.toThrow(/most you can give back/);
    await expect(w.challenge({ cashBackCents: 0, reward: "" })).rejects.toThrow(/finisher reward/);
    await expect(createChallenge(w.ctx, { ...w.creator, payoutsReady: false }, { ...(await w.challenge()), tasks: [{ title: "Read", proof: "note", guide: "Go" }], perks: [] })).rejects.toThrow(/payouts/);
    w.ctx.payments = null;
    await expect(w.challenge()).rejects.toThrow(/aren't open/);
  });
  it("has a database rule behind the reward limit too", async () => {
    const w = await world();
    const c = await w.challenge();
    await expect(w.ctx.db.execute(sql`update challenges set cash_back_cents = 3521 where id = ${c.id}`)).rejects.toThrow();
  });
});

describe("settings", () => {
  const live = { NODE_ENV: "production", APP_SECRET: "x".repeat(32), APP_URL: "https://example.com" };
  it("keeps payments off until someone turns them on", () => {
    expect(readEnv(live)).toMatchObject({ payments: "off", demo: false });
    expect(readEnv({ ...live, STRIPE_SECRET_KEY: "k", STRIPE_WEBHOOK_SECRET: "w" }).payments).toBe("off");
    expect(readEnv({ ...live, PAYMENTS_ENABLED: "1", STRIPE_SECRET_KEY: "k", STRIPE_WEBHOOK_SECRET: "w" }).payments).toBe("stripe");
  });
  it("refuses unsafe combinations", () => {
    expect(() => readEnv({ ...live, APP_SECRET: "short" })).toThrow(/APP_SECRET/);
    expect(() => readEnv({ ...live, PAYMENTS_ENABLED: "1" })).toThrow(/STRIPE/);
    expect(() => readEnv({ ...live, DEMO: "1", PAYMENTS_ENABLED: "1" })).toThrow(/both/);
  });
});

describe("photo check", () => {
  const good = { shows_task: true, code_words_visible: true, looks_reproduced: false, confidence: 0.9, reason: "Open book" };
  it("approves only when everything lines up", () => {
    expect(toVerdict(good, true)?.approve).toBe(true);
    expect(toVerdict({ ...good, confidence: 0.79 }, true)?.approve).toBe(false);
    expect(toVerdict({ ...good, code_words_visible: false }, true)?.approve).toBe(false);
    expect(toVerdict({ ...good, looks_reproduced: true }, true)?.approve).toBe(false);
    expect(toVerdict({ approve: true }, true)).toBeNull();
  });
  it("matches copies, tells different photos apart and strips camera data", async () => {
    const hashes = await Promise.all([1, 2, 3, 4, 5].map(async (s) => (await preparePhoto(await picture(s))).hash));
    const copy = (await preparePhoto(await picture(1, 40))).hash;
    expect(hashDistance(hashes[0]!, copy)).toBeLessThanOrEqual(SAME_PHOTO_BITS);
    for (let i = 1; i < 5; i++) expect(hashDistance(hashes[0]!, hashes[i]!)).toBeGreaterThan(SAME_PHOTO_BITS * 2);
    const sharp = (await import("sharp")).default;
    const tagged = await sharp(await picture(6)).withExif({ IFD0: { Copyright: "me" } }).jpeg().toBuffer();
    expect((await sharp((await preparePhoto(tagged)).jpeg).metadata()).exif).toBeUndefined();
  });
});

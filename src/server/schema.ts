import { sql } from "drizzle-orm";
import { boolean, check, customType, date, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (value) => Buffer.from(value),
});
const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  stripeAccountId: text("stripe_account_id"),
  payoutsReady: boolean("payouts_ready").notNull().default(false),
  /** From their browser. Empty until they first open a page. */
  timeZone: text("time_zone"),
  reminders: boolean("reminders").notNull().default(true),
  /** The last date, where they are, that we emailed a reminder. */
  remindedOn: date("reminded_on", { mode: "string" }),
  /** Set when someone deletes their account. The row stays, without personal details, for payment records to point to. */
  deletedAt: at("deleted_at"),
  createdAt: createdAt(),
});

export const loginCodes = pgTable(
  "login_codes",
  {
    id: id(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    ipHash: text("ip_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("login_codes_email").on(t.email, t.createdAt), index("login_codes_ip").on(t.ipHash, t.createdAt)],
);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
});

export const challenges = pgTable(
  "challenges",
  {
    id: id(),
    slug: text("slug").notNull().unique(),
    creatorId: text("creator_id").notNull().references(() => users.id),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    lengthDays: integer("length_days").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    timeZone: text("time_zone").notNull(),
    priceCents: integer("price_cents").notNull().default(0),
    feeBps: integer("fee_bps").notNull(),
    cashBackCents: integer("cash_back_cents").notNull().default(0),
    /** Shown to everyone before they join. */
    reward: text("reward").notNull().default(""),
    /** Link or code shown only to finishers. */
    rewardDetail: text("reward_detail").notNull().default(""),
    /** The most people who can be in it. Empty means no limit. */
    places: integer("places"),
    status: text("status", { enum: ["open", "cancelled", "settled"] }).notNull().default("open"),
    /** When the words last changed. Someone joining has to have seen this version. */
    editedAt: at("edited_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("challenges_creator").on(t.creatorId),
    // The database refuses a reward the creator's own share can't cover.
    check("reward_from_creator_share", sql`${t.cashBackCents} >= 0 and ${t.cashBackCents} <= ${t.priceCents} - round(${t.priceCents} * ${t.feeBps} / 10000.0)`),
    check("places_positive", sql`${t.places} > 0`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    challengeId: text("challenge_id").notNull().references(() => challenges.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    proof: text("proof", { enum: ["photo", "note"] }).notNull(),
    guide: text("guide").notNull(),
  },
  (t) => [unique("tasks_position").on(t.challengeId, t.position)],
);

export const perks = pgTable("perks", {
  id: id(),
  challengeId: text("challenge_id").notNull().references(() => challenges.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  points: integer("points").notNull(),
  detail: text("detail").notNull(),
});

export const enrolments = pgTable(
  "enrolments",
  {
    id: id(),
    challengeId: text("challenge_id").notNull().references(() => challenges.id),
    userId: text("user_id").notNull().references(() => users.id),
    status: text("status", { enum: ["pending_payment", "active", "refunded"] }).notNull(),
    /** People who joined from the same link. They see each other's streaks and can't review each other. */
    crew: text("crew").notNull(),
    inviteCode: text("invite_code").notNull().unique(),
    rulesAcceptedAt: at("rules_accepted_at").notNull(),
    adultConfirmedAt: at("adult_confirmed_at"),
    checkoutId: text("checkout_id"),
    paymentIntentId: text("payment_intent_id"),
    chargeId: text("charge_id"),
    cardFingerprint: text("card_fingerprint"),
    joinedAt: at("joined_at"),
    outcome: text("outcome", { enum: ["finished", "missed"] }),
    settledAt: at("settled_at"),
    auditReason: text("audit_reason"),
    auditResult: text("audit_result", { enum: ["passed", "failed"] }),
    auditNote: text("audit_note"),
    shared: boolean("shared").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique("enrolments_person").on(t.challengeId, t.userId),
    index("enrolments_user").on(t.userId),
    index("enrolments_unsettled").on(t.challengeId).where(sql`${t.outcome} is null`),
  ],
);

/** People who asked to hear when a challenge runs again. Gone once they've been told. */
export const interests = pgTable(
  "interests",
  {
    challengeId: text("challenge_id").notNull().references(() => challenges.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.challengeId, t.userId] }), index("interests_user").on(t.userId)],
);

export const checkins = pgTable(
  "checkins",
  {
    id: id(),
    enrolmentId: text("enrolment_id").notNull().references(() => enrolments.id, { onDelete: "cascade" }),
    taskId: text("task_id").notNull().references(() => tasks.id),
    day: integer("day").notNull(),
    codeWord: text("code_word").notNull(),
    note: text("note"),
    photo: bytea("photo"),
    photoHash: text("photo_hash"),
    status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull(),
    /** Who is expected to decide, or who did. */
    route: text("route", { enum: ["ai", "peers", "creator", "appeal", "timeout"] }).notNull(),
    flags: text("flags").array().notNull().default(sql`'{}'::text[]`),
    aiConfidence: real("ai_confidence"),
    reason: text("reason").notNull().default(""),
    attempts: integer("attempts").notNull().default(1),
    decidedAt: at("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [unique("checkins_once").on(t.enrolmentId, t.taskId, t.day), index("checkins_pending").on(t.status, t.route)],
);

export const reviews = pgTable(
  "reviews",
  {
    checkinId: text("checkin_id").notNull().references(() => checkins.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id").notNull().references(() => users.id),
    verdict: text("verdict", { enum: ["approve", "reject"] }),
    /** Whether the verdict matched the final decision. */
    agreed: boolean("agreed"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.checkinId, t.reviewerId] }), index("reviews_reviewer").on(t.reviewerId)],
);

export const nudges = pgTable("nudges", {
  id: id(),
  challengeId: text("challenge_id").notNull().references(() => challenges.id, { onDelete: "cascade" }),
  day: integer("day").notNull(),
  body: text("body").notNull(),
  videoUrl: text("video_url"),
  createdAt: createdAt(),
});

export const appeals = pgTable(
  "appeals",
  {
    id: id(),
    enrolmentId: text("enrolment_id").notNull().references(() => enrolments.id, { onDelete: "cascade" }),
    checkinId: text("checkin_id").references(() => checkins.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["checkin", "refund"] }).notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["open", "upheld", "declined"] }).notNull().default("open"),
    decision: text("decision"),
    decidedAt: at("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("appeals_one_per_checkin").on(t.checkinId), index("appeals_open").on(t.status)],
);

/** Every movement of money. Rows are written first and carried out second, so a crash can't lose or repeat one. */
export const ledger = pgTable(
  "ledger",
  {
    key: text("key").primaryKey(),
    enrolmentId: text("enrolment_id").notNull().references(() => enrolments.id),
    kind: text("kind", { enum: ["sale", "cash_back", "creator_payout", "refund"] }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status", { enum: ["pending", "done"] }).notNull(),
    reference: text("reference"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: createdAt(),
    doneAt: at("done_at"),
  },
  (t) => [index("ledger_enrolment").on(t.enrolmentId), index("ledger_pending").on(t.status), check("ledger_positive", sql`${t.amountCents} >= 0`)],
);

/** Emails about results, and challenges running again. Written with the decision and sent afterwards, so a mail outage can't lose one or block a decision. */
export const emails = pgTable(
  "emails",
  {
    key: text("key").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    text: text("text").notNull(),
    attempts: integer("attempts").notNull().default(0),
    sendAfter: at("send_after").notNull(),
    sentAt: at("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [index("emails_waiting").on(t.sendAfter).where(sql`${t.sentAt} is null`)],
);

/** Decisions people made about other people's results or money. Never updated or deleted. */
export const auditLog = pgTable("audit_log", {
  id: id(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  subjectId: text("subject_id").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export type User = typeof users.$inferSelect;
export type Challenge = typeof challenges.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Enrolment = typeof enrolments.$inferSelect;
export type Checkin = typeof checkins.$inferSelect;

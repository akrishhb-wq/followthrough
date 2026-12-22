import { z } from "zod";

const optional = z.string().trim().transform((v) => v || undefined).optional();
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  APP_URL: optional,
  APP_SECRET: optional,
  DATABASE_URL: optional,
  DEMO: optional,
  PAYMENTS_ENABLED: optional,
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  ANTHROPIC_API_KEY: optional,
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,
  SUPPORT_EMAIL: optional,
  ADMIN_EMAILS: optional,
  CRON_SECRET: optional,
  PLATFORM_FEE_BPS: z.coerce.number().int().min(1000).max(1500).default(1200),
});

export interface Env {
  production: boolean;
  /** Pretend payments and on-screen login codes. Never for real people or money. */
  demo: boolean;
  appUrl: string;
  secret: string;
  databaseUrl?: string;
  payments: "off" | "demo" | "stripe";
  stripeKey?: string;
  stripeWebhookSecret?: string;
  anthropicKey?: string;
  resendKey?: string;
  emailFrom?: string;
  supportEmail?: string;
  adminEmails: string[];
  cronSecret?: string;
  feeBps: number;
}

export function readEnv(source: Record<string, string | undefined>): Env {
  const e = schema.parse(source);
  const production = e.NODE_ENV === "production";
  const demo = e.DEMO ? e.DEMO === "1" : !production;
  if (demo && e.PAYMENTS_ENABLED === "1") throw new Error("DEMO and PAYMENTS_ENABLED can't both be on.");
  if (production && (!e.APP_SECRET || e.APP_SECRET.length < 32)) throw new Error("Set APP_SECRET to at least 32 random characters.");
  if (production && !e.APP_URL) throw new Error("Set APP_URL to the public address of the site.");
  if (e.PAYMENTS_ENABLED === "1" && !(e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET)) {
    throw new Error("PAYMENTS_ENABLED needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.");
  }
  return {
    production,
    demo,
    appUrl: (e.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
    secret: e.APP_SECRET ?? "development-only-secret-not-for-production",
    databaseUrl: e.DATABASE_URL,
    payments: demo ? "demo" : e.PAYMENTS_ENABLED === "1" ? "stripe" : "off",
    stripeKey: e.STRIPE_SECRET_KEY,
    stripeWebhookSecret: e.STRIPE_WEBHOOK_SECRET,
    anthropicKey: e.ANTHROPIC_API_KEY,
    resendKey: e.RESEND_API_KEY,
    emailFrom: e.EMAIL_FROM,
    supportEmail: e.SUPPORT_EMAIL,
    adminEmails: (e.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    cronSecret: e.CRON_SECRET,
    feeBps: e.PLATFORM_FEE_BPS,
  };
}

let cached: Env | undefined;
export const env = () => (cached ??= readEnv(process.env));

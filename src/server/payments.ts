import Stripe from "stripe";
import type { Env } from "./env";

export interface PaidCheckout {
  enrolmentId: string;
  amountCents: number;
  paymentIntentId: string;
  chargeId: string;
  cardFingerprint: string | null;
}

export interface Payments {
  checkout(input: { enrolmentId: string; title: string; amountCents: number; email: string; returnUrl: string; cancelUrl: string }): Promise<{ id: string; url: string }>;
  /** Null until the checkout has really been paid. */
  paid(checkoutId: string): Promise<PaidCheckout | null>;
  /** `key` makes a repeat call return the first result instead of moving money again. */
  refund(input: { key: string; paymentIntentId: string; amountCents: number }): Promise<string>;
  payCreator(input: { key: string; enrolmentId: string; accountId: string; chargeId: string; amountCents: number }): Promise<string>;
  createAccount(email: string): Promise<string>;
  onboardingUrl(accountId: string, returnUrl: string): Promise<string>;
  accountReady(accountId: string): Promise<boolean>;
}

/** Sales land on the platform's Stripe balance and stay there until results are final. */
export function stripePayments(stripe: Stripe): Payments {
  return {
    async checkout({ enrolmentId, title, amountCents, email, returnUrl, cancelUrl }) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          // Cards only: a refund back to the card is how cash back is paid.
          allowed_payment_method_types: ["card"],
          customer_email: email,
          line_items: [{ quantity: 1, price_data: { currency: "aud", unit_amount: amountCents, product_data: { name: title } } }],
          metadata: { enrolmentId },
          payment_intent_data: { metadata: { enrolmentId }, transfer_group: enrolmentId },
          success_url: returnUrl,
          cancel_url: cancelUrl,
          expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        },
      );
      if (!session.url) throw new Error("Stripe returned no checkout address");
      return { id: session.id, url: session.url };
    },
    async paid(checkoutId) {
      const session = await stripe.checkout.sessions.retrieve(checkoutId, { expand: ["payment_intent.latest_charge"] });
      const intent = session.payment_intent;
      const enrolmentId = session.metadata?.enrolmentId;
      if (session.payment_status !== "paid" || !enrolmentId || !intent || typeof intent === "string") return null;
      const charge = intent.latest_charge;
      if (!charge || typeof charge === "string") return null;
      return {
        enrolmentId,
        amountCents: session.amount_total ?? 0,
        paymentIntentId: intent.id,
        chargeId: charge.id,
        cardFingerprint: charge.payment_method_details?.card?.fingerprint ?? null,
      };
    },
    async refund({ key, paymentIntentId, amountCents }) {
      // Idempotency keys expire, so look for an earlier refund with this key first.
      for await (const refund of stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 })) {
        if (refund.metadata?.key === key && refund.status !== "failed" && refund.status !== "canceled") return refund.id;
      }
      const refund = await stripe.refunds.create(
        { payment_intent: paymentIntentId, amount: amountCents, metadata: { key } },
        { idempotencyKey: key },
      );
      return refund.id;
    },
    async payCreator({ key, enrolmentId, accountId, chargeId, amountCents }) {
      for await (const transfer of stripe.transfers.list({ transfer_group: enrolmentId, limit: 100 })) {
        if (transfer.metadata?.key === key) return transfer.id;
      }
      const transfer = await stripe.transfers.create(
        { amount: amountCents, currency: "aud", destination: accountId, source_transaction: chargeId, transfer_group: enrolmentId, metadata: { key } },
        { idempotencyKey: key },
      );
      return transfer.id;
    },
    async createAccount(email) {
      const account = await stripe.accounts.create({ type: "express", country: "AU", email, capabilities: { transfers: { requested: true } } });
      return account.id;
    },
    async onboardingUrl(accountId, returnUrl) {
      const link = await stripe.accountLinks.create({ account: accountId, type: "account_onboarding", return_url: returnUrl, refresh_url: returnUrl });
      return link.url;
    },
    async accountReady(accountId) {
      const account = await stripe.accounts.retrieve(accountId);
      return Boolean(account.payouts_enabled && account.capabilities?.transfers === "active");
    },
  };
}

/** Moves nothing. Lets the whole flow be tried without a Stripe account. */
export function demoPayments(): Payments {
  return {
    async checkout({ enrolmentId, amountCents, returnUrl }) {
      const id = `demo_${enrolmentId}_${amountCents}`;
      return { id, url: returnUrl.replace("{CHECKOUT_SESSION_ID}", id) };
    },
    async paid(checkoutId) {
      const match = /^demo_(.+)_(\d+)$/.exec(checkoutId);
      if (!match) return null;
      const enrolmentId = match[1]!;
      return { enrolmentId, amountCents: Number(match[2]), paymentIntentId: `demo_pi_${enrolmentId}`, chargeId: `demo_ch_${enrolmentId}`, cardFingerprint: `demo_card_${enrolmentId}` };
    },
    refund: async ({ key }) => `demo_${key}`,
    payCreator: async ({ key }) => `demo_${key}`,
    createAccount: async (email) => `demo_acct_${email}`,
    onboardingUrl: async (_account, returnUrl) => returnUrl,
    accountReady: async () => true,
  };
}

let client: Stripe | undefined;
export const stripeClient = (env: Env) => (client ??= new Stripe(env.stripeKey!, { maxNetworkRetries: 2, timeout: 20_000 }));

export function paymentsFor(env: Env): Payments | null {
  if (env.payments === "demo") return demoPayments();
  return env.payments === "stripe" ? stripePayments(stripeClient(env)) : null;
}

import type Stripe from "stripe";
import { eq } from "drizzle-orm";
import { context } from "@/server/context";
import { chargeDisputed, confirmPayment } from "@/server/enrolments";
import { stripeClient } from "@/server/payments";
import { users } from "@/server/schema";

/** Every handler is safe to repeat. A failure returns 500, so Stripe sends the event again. */
export async function POST(request: Request) {
  const c = await context();
  if (c.env.payments !== "stripe" || !c.payments) return new Response("Payments are off", { status: 404 });
  let event: Stripe.Event;
  try {
    event = await stripeClient(c.env).webhooks.constructEventAsync(await request.text(), request.headers.get("stripe-signature") ?? "", c.env.stripeWebhookSecret!);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }
  switch (event.type) {
    case "checkout.session.completed": {
      const paid = await c.payments.paid(event.data.object.id);
      if (paid) await confirmPayment(c, paid);
      break;
    }
    case "charge.dispute.created": {
      const { charge } = event.data.object;
      await chargeDisputed(c, typeof charge === "string" ? charge : charge.id);
      break;
    }
    case "account.updated": {
      const { id } = event.data.object;
      await c.db.update(users).set({ payoutsReady: await c.payments.accountReady(id) }).where(eq(users.stripeAccountId, id));
      break;
    }
  }
  return Response.json({ received: true });
}

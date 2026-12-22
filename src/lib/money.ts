import { RULES } from "./rules";

export interface Pricing {
  priceCents: number;
  feeBps: number;
  cashBackCents: number;
}

export interface Split {
  platformCents: number;
  cashBackCents: number;
  creatorCents: number;
}

export const feeCents = (priceCents: number, feeBps: number) => Math.round((priceCents * feeBps) / 10_000);

/** The largest cash back a creator can offer at this price: their whole share, up to the cap. */
export function maxCashBack(priceCents: number, feeBps: number): number {
  return Math.max(0, Math.min(priceCents - feeCents(priceCents, feeBps), RULES.maxCashBackCents));
}

/**
 * Where one person's payment goes. The arguments are that person's own payment and
 * whether they finished. There is deliberately no way to pass in other people, a
 * total, or a count of finishers. Do not add one: that would make this a money pool.
 */
export function split(p: Pricing, finished: boolean): Split {
  const platformCents = feeCents(p.priceCents, p.feeBps);
  const cashBackCents = finished ? p.cashBackCents : 0;
  if (cashBackCents > maxCashBack(p.priceCents, p.feeBps)) {
    throw new Error("Cash back is larger than the creator's share or the cap");
  }
  return { platformCents, cashBackCents, creatorCents: p.priceCents - platformCents - cashBackCents };
}

export function pricingProblem(p: Pricing): string | null {
  if (![p.priceCents, p.feeBps, p.cashBackCents].every(Number.isInteger)) return "Use whole cents.";
  if (p.feeBps < RULES.minFeeBps || p.feeBps > RULES.maxFeeBps) return "The platform fee must be 10 to 15 percent.";
  if (p.priceCents === 0) return p.cashBackCents ? "A free challenge can't offer cash back." : null;
  if (p.priceCents < RULES.minPriceCents || p.priceCents > RULES.maxPriceCents) {
    return `Set a price from $${RULES.minPriceCents / 100} to $${RULES.maxPriceCents / 100}, or make it free.`;
  }
  if (p.cashBackCents < 0) return "Cash back can't be negative.";
  const max = maxCashBack(p.priceCents, p.feeBps);
  if (p.cashBackCents > max) return `At this price the most you can give back is $${(max / 100).toFixed(2)}.`;
  return null;
}

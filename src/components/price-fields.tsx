"use client";

import { useState } from "react";
import { money } from "@/lib/format";
import { feeCents, maxCashBack, pricingProblem } from "@/lib/money";

const cents = (value: string) => Math.round((Number(value) || 0) * 100);

/** Price and cash back, with the creator's own numbers worked out as they type. */
export function PriceFields({ feeBps, paidOpen, start = { priceCents: 4000, cashBackCents: 2000 } }: { feeBps: number; paidOpen: boolean; start?: { priceCents: number; cashBackCents: number } }) {
  const [price, setPrice] = useState(paidOpen ? String(start.priceCents / 100) : "0");
  const [back, setBack] = useState(paidOpen ? String(start.cashBackCents / 100) : "0");
  const pricing = { priceCents: cents(price), cashBackCents: cents(back), feeBps };
  const problem = pricingProblem(pricing);
  const fee = feeCents(pricing.priceCents, feeBps);
  return (
    <>
      <div className="cols">
        <label className="field">
          Price (A$)
          <input name="price" inputMode="decimal" type="number" min="0" max="500" step="0.01" value={price} readOnly={!paidOpen} onChange={(e) => setPrice(e.target.value)} />
          <span className="hint">{paidOpen ? "Use 0 to run it free, with points only." : "Paid challenges aren't open yet, so this one is free."}</span>
        </label>
        <label className="field">
          Cash back for each finisher (A$)
          <input name="cashBack" inputMode="decimal" type="number" min="0" step="0.01" value={back} readOnly={!paidOpen} onChange={(e) => setBack(e.target.value)} />
          {pricing.priceCents > 0 && <span className="hint">Up to {money(maxCashBack(pricing.priceCents, feeBps))} at this price.</span>}
        </label>
      </div>
      <div aria-live="polite">
        {problem ? (
          <p className="error">{problem}</p>
        ) : pricing.priceCents > 0 ? (
          <dl className="facts">
            <div><dt>Platform fee</dt><dd>{money(fee)} ({feeBps / 100}%)</dd></div>
            <div><dt>You keep, per finisher</dt><dd>{money(pricing.priceCents - fee - pricing.cashBackCents)}</dd></div>
            <div><dt>You keep, otherwise</dt><dd>{money(pricing.priceCents - fee)}</dd></div>
          </dl>
        ) : null}
      </div>
    </>
  );
}

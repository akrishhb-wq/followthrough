import { HOUR } from "./time";
import { RULES } from "./rules";

export type SettleDecision =
  | { ready: false; reason: "running" | "review_window" | "flagged_proof" | "appeal_open" | "appeal_window" | "audit" }
  | { ready: true; finished: boolean };

/** Whether one person's result is final yet. Any doubt means wait, never pay or refuse early. */
export function settleDecision(input: {
  now: Date;
  endsAt: Date;
  finished: boolean;
  flaggedPending: number;
  openAppeals: number;
  lastRejectionAt: Date | null;
  auditPending: boolean;
}): SettleDecision {
  const now = input.now.getTime();
  if (now < input.endsAt.getTime()) return { ready: false, reason: "running" };
  if (now < input.endsAt.getTime() + RULES.reviewWindowHours * HOUR) return { ready: false, reason: "review_window" };
  if (input.flaggedPending > 0) return { ready: false, reason: "flagged_proof" };
  if (input.openAppeals > 0) return { ready: false, reason: "appeal_open" };
  if (!input.finished && input.lastRejectionAt && now < input.lastRejectionAt.getTime() + RULES.appealWindowHours * HOUR) {
    return { ready: false, reason: "appeal_window" };
  }
  if (input.finished && input.auditPending) return { ready: false, reason: "audit" };
  return { ready: true, finished: input.finished };
}

/** Every number a participant or creator is promised lives here, so the app, the rules page and the tests agree. */
export const RULES = {
  lengths: [7, 14, 21, 30],
  maxTasks: 3,
  maxPerks: 3,
  maxPlaces: 10_000,
  /** How long a checkout keeps a place. A little longer than Stripe lets one stay open. */
  holdMinutes: 35,
  /** Misses allowed in each block of seven days. */
  gracePerWeek: 1,
  reviewWindowHours: 72,
  appealWindowHours: 72,
  /** Share of cash back finishers checked by hand before money moves. */
  auditRate: 0.05,
  minPriceCents: 500,
  maxPriceCents: 50_000,
  /** The most cash back one person can get from one challenge. */
  maxCashBackCents: 10_000,
  minFeeBps: 1000,
  maxFeeBps: 1500,
  peerReviewers: 3,
  /** The photo check may approve above this. It can never reject. */
  aiApproveConfidence: 0.8,
  minNoteLength: 80,
  photoRetentionDays: 30,
  /** How long someone stays on the list to hear when a challenge runs again. */
  interestDays: 365,
} as const;

export const POINTS = { day: 10, weekStreak: 20, finish: 100, review: 2 } as const;

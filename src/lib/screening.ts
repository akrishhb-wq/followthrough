/**
 * Blocks challenges and claims that are out of bounds. A blunt first pass by design:
 * it stops the obvious cases before publishing and explains why.
 */
export interface ScreeningIssue {
  topic: "weight" | "diet" | "extreme" | "claims" | "gambling";
  match: string;
  message: string;
}

const MESSAGES: Record<ScreeningIssue["topic"], string> = {
  weight: "Challenges can't be about losing weight or changing body size.",
  diet: "Challenges can't involve fasting, dieting or cutting calories.",
  extreme: "This exercise target is too extreme. Keep it safe for a beginner, with room to rest.",
  claims: "Don't promise health, weight or income results. Say what people will do, not what will happen to them.",
  gambling: "Rewards are fixed and paid by you. Pots, prize draws and bets aren't allowed.",
};

const PATTERNS: [ScreeningIssue["topic"], RegExp][] = [
  ["weight", /\b(weight[\s-]?loss|los(e|ing) (some |the |your )?(weight|fat|inches|belly)|fat[\s-]?loss|burn(ing)? fat|body[\s-]?fat|slim(ming)?( down)?|get (skinny|shredded|lean)|skinny|bikini body|drop (a )?dress size|goal weight|weigh[\s-]?ins?|bmi)\b/],
  ["weight", /\b(lose|drop|shed) \d+\s?(kg|kgs|kilos?|lbs?|pounds?|stone)\b/],
  ["diet", /\b(fasting|intermittent fast|(water|juice|\d+[\s-]?(hour|hr|h|day)) fast|fast for|omad|calorie deficit|(count|cut|restrict)(ing)? (calories|carbs)|keto|detox (tea|diet|cleanse)|juice cleanse|skip(ping)? (meals?|breakfast|lunch|dinner))\b/],
  ["diet", /(?<!\b(digital|media|information|news) )\bdiet(s|ing)?\b/],
  ["extreme", /\b(75 hard|no rest days?|(two|2|three|3) (workouts|sessions) (a|per) day|train to failure|(marathon|ironman) (every|a) day|sleep deprivation|cold plunge for \d+|push through (the )?(pain|injury))\b/],
  ["claims", /\b(guaranteed?|cures?|heals?|treats?) (your )?(results?|income|anxiety|depression|adhd|insomnia|disease|illness|pain|returns?)\b/],
  ["claims", /\b(get rich|passive income|financial freedom|quit your job|(make|earn) (me |you |yourself )?\$?\d[\d,]*k?( a| per|\/| every)? ?(day|week|month|year)|six figures?|6 figures?)\b/],
  ["gambling", /\b(jackpot|prize pool|money pool|split the pot|win the pot|the pot|raffle|lucky draw|prize draw|random (draw|winner)|lottery|place (a |your )?bets?|betting|wager)\b/],
];

export function screen(...texts: (string | null | undefined)[]): ScreeningIssue[] {
  const text = texts
    .filter(Boolean)
    .join(" \n ")
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .toLowerCase()
    .replace(/[^\S\n]+/g, " ");
  const issues = new Map<string, ScreeningIssue>();
  const add = (topic: ScreeningIssue["topic"], match: string) => {
    if (!issues.has(topic)) issues.set(topic, { topic, match: match.trim(), message: MESSAGES[topic] });
  };
  for (const [topic, pattern] of PATTERNS) {
    const hit = text.match(pattern);
    if (hit) add(topic, hit[0]);
  }
  for (const hit of text.matchAll(/\b(\d+(?:\.\d+)?)\s?(km|k|kilometres?|kilometers?|miles?|mi)\b[^\n.]{0,20}?\b(a day|per day|daily|every day|each day)\b/g)) {
    const km = Number(hit[1]) * (hit[2]!.startsWith("mi") ? 1.609 : 1);
    if (km > 10) add("extreme", hit[0]);
  }
  for (const hit of text.matchAll(/\b(\d+)\s?(?:hours?|hrs?)\b[^\n.]{0,20}?\b(run(?:ning)?|exercise|gym|workouts?|training|cardio)\b/g)) {
    if (Number(hit[1]) >= 2) add("extreme", hit[0]);
  }
  return [...issues.values()];
}

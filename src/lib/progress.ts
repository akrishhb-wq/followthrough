import { POINTS, RULES } from "./rules";

export type CheckinStatus = "pending" | "approved" | "rejected";
export type DayState = "done" | "waiting" | "grace" | "missed" | "today" | "ahead";
export interface CheckinLike {
  day: number;
  taskId: string;
  status: CheckinStatus;
}
export interface Progress {
  days: DayState[];
  daysDone: number;
  streak: number;
  /** Still able to earn the finisher reward. */
  onTrack: boolean;
  /** Misses left in the current seven day block. */
  graceLeft: number;
  finished: boolean;
  points: number;
}

/**
 * One person's standing. It depends only on their own check ins: no input here
 * carries anyone else's result, which is what keeps this from being a pool.
 */
export function progress(input: {
  lengthDays: number;
  taskCount: number;
  checkins: CheckinLike[];
  /** Day number right now. Above lengthDays once the challenge is over. */
  today: number;
}): Progress {
  const { lengthDays, taskCount, checkins, today } = input;
  const approved = new Map<number, Set<string>>();
  const sent = new Map<number, Set<string>>();
  const add = (map: Map<number, Set<string>>, c: CheckinLike) => {
    const set = map.get(c.day) ?? new Set<string>();
    set.add(c.taskId);
    map.set(c.day, set);
  };
  for (const c of checkins) {
    if (c.status === "approved") add(approved, c);
    if (c.status !== "rejected") add(sent, c);
  }

  const days: DayState[] = [];
  let missesThisWeek = 0;
  for (let day = 1; day <= lengthDays; day++) {
    if ((day - 1) % 7 === 0) missesThisWeek = 0;
    if ((approved.get(day)?.size ?? 0) >= taskCount) days.push("done");
    else if ((sent.get(day)?.size ?? 0) >= taskCount) days.push("waiting");
    else if (day === today) days.push("today");
    else if (day > today) days.push("ahead");
    else days.push(++missesThisWeek <= RULES.gracePerWeek ? "grace" : "missed");
  }

  let streak = 0;
  let longestCredit = 0;
  let run = 0;
  for (const state of days) {
    if (state === "done" || state === "waiting") {
      run++;
      if (state === "done" && run % 7 === 0) longestCredit++;
    } else if (state === "missed") run = 0;
    else if (state === "today" || state === "ahead") break;
    streak = run;
  }

  const onTrack = !days.includes("missed");
  const over = today > lengthDays;
  const finished = over && onTrack && !days.includes("waiting");
  const weekStart = Math.floor((Math.min(Math.max(today, 1), lengthDays) - 1) / 7) * 7;
  const used = days.slice(weekStart, weekStart + 7).filter((d) => d === "grace" || d === "missed").length;
  const daysDone = days.filter((d) => d === "done").length;

  return {
    days,
    daysDone,
    streak,
    onTrack,
    graceLeft: Math.max(0, RULES.gracePerWeek - used),
    finished,
    points: daysDone * POINTS.day + longestCredit * POINTS.weekStreak + (finished ? POINTS.finish : 0),
  };
}

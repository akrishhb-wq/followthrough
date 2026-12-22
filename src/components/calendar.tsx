import type { DayState } from "@/lib/progress";

const LABEL: Record<DayState, string> = { done: "done", waiting: "sent, being checked", grace: "missed, covered by a grace day", missed: "missed", today: "today", ahead: "to come" };
// Hand-drawn crosses, so no two neighbours look stamped.
const MARKS = ["M4 5 28 27M27 4 5 28", "M5 4 27 28M28 6 4 26", "M3 6 29 26M26 3 6 29", "M6 5 27 27M28 4 4 28"];

export function Calendar({ days, title, side }: { days: DayState[]; title: string; side: string }) {
  const filler = (7 - (days.length % 7)) % 7;
  return (
    <section className="calendar" aria-label={title}>
      <header>
        <span>{title}</span>
        <span>{side}</span>
      </header>
      <ol>
        {days.map((state, i) => (
          <li key={i} className={state} style={{ "--i": i } as React.CSSProperties}>
            <span className="sr">Day </span>
            {i + 1}
            <span className="sr">, {LABEL[state]}</span>
            {(state === "done" || state === "waiting") && (
              <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke={state === "done" ? "#161412" : "#a39b94"} strokeWidth={state === "done" ? 4.5 : 3} strokeLinecap="round">
                <path d={MARKS[(i * 3) % MARKS.length]} />
              </svg>
            )}
            {(state === "grace" || state === "missed") && <em aria-hidden="true">{state === "grace" ? "Grace" : "Miss"}</em>}
          </li>
        ))}
        {Array.from({ length: filler }, (_, i) => (
          <li key={`f${i}`} className="filler" aria-hidden="true" />
        ))}
      </ol>
    </section>
  );
}

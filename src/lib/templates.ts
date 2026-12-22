import type { RULES } from "./rules";

export interface Template {
  key: string;
  title: string;
  summary: string;
  lengthDays: (typeof RULES.lengths)[number];
  tasks: { title: string; proof: "photo" | "note"; guide: string }[];
}

export const TEMPLATES: Template[] = [
  {
    key: "reading",
    title: "Read 20 pages a day",
    summary: "Twenty pages of any book, every day, with a group doing the same.",
    lengthDays: 21,
    tasks: [{ title: "Read 20 pages", proof: "photo", guide: "Your open book with today's code words on paper beside it." }],
  },
  {
    key: "study",
    title: "One focused hour",
    summary: "One hour of study a day with your phone in another room.",
    lengthDays: 14,
    tasks: [
      { title: "Study for one hour", proof: "photo", guide: "Your desk and notes, with today's code words written on the page." },
      { title: "Write what you learned", proof: "note", guide: "Two or three sentences in your own words." },
    ],
  },
  {
    key: "running",
    title: "Move for 20 minutes",
    summary: "An easy run or walk each day. Slow is fine.",
    lengthDays: 14,
    tasks: [{ title: "Run or walk for 20 minutes", proof: "photo", guide: "Your watch or tracker showing today's activity, beside the code words." }],
  },
  {
    key: "mornings",
    title: "No phone before 9",
    summary: "Start the day without a screen, then write down what you did instead.",
    lengthDays: 7,
    tasks: [{ title: "Keep your phone away until 9", proof: "note", guide: "What did you do with the time? Two or three sentences." }],
  },
];

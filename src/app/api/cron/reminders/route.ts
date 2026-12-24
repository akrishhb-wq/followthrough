import { context } from "@/server/context";
import { cronAllowed } from "@/server/cron";
import { JOB_MS, sendEmails } from "@/server/emails";
import { sendReminders } from "@/server/reminders";

export const maxDuration = 300;

/** Runs every hour, because it's 6 pm somewhere. Also sends any result emails still waiting. */
export async function GET(request: Request) {
  const c = await context();
  if (!cronAllowed(c, request)) return new Response("Not allowed", { status: 401 });
  const stopAt = Date.now() + JOB_MS;
  const reminders = await sendReminders(c, stopAt);
  const emails = await sendEmails(c, stopAt);
  return Response.json({ reminders, emails }, { status: reminders.failed || emails.failed ? 500 : 200 });
}

import { context } from "@/server/context";
import { cronAllowed } from "@/server/cron";
import { sendReminders } from "@/server/reminders";

export const maxDuration = 300;

/** Runs every hour, because it's 6 pm somewhere. */
export async function GET(request: Request) {
  const c = await context();
  if (!cronAllowed(c, request)) return new Response("Not allowed", { status: 401 });
  const result = await sendReminders(c);
  return Response.json(result, { status: result.failed ? 500 : 200 });
}

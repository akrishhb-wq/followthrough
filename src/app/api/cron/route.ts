import { context } from "@/server/context";
import { cronAllowed } from "@/server/cron";
import { JOB_MS, sendEmails } from "@/server/emails";
import { settleDue } from "@/server/settlement";

export const maxDuration = 300;

/** Runs every day. Settles finished challenges, retries any money that didn't move, and emails the results. */
export async function GET(request: Request) {
  const c = await context();
  if (!cronAllowed(c, request)) return new Response("Not allowed", { status: 401 });
  const stopAt = Date.now() + JOB_MS;
  const result = await settleDue(c);
  const emails = await sendEmails(c, stopAt);
  return Response.json({ ...result, emails }, { status: result.failed || emails.failed ? 500 : 200 });
}

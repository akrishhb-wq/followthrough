import { context } from "@/server/context";
import { cronAllowed } from "@/server/cron";
import { settleDue } from "@/server/settlement";

export const maxDuration = 300;

/** Runs on a schedule. Settles finished challenges and retries any money that didn't move. */
export async function GET(request: Request) {
  const c = await context();
  if (!cronAllowed(c, request)) return new Response("Not allowed", { status: 401 });
  const result = await settleDue(c);
  return Response.json(result, { status: result.failed ? 500 : 200 });
}

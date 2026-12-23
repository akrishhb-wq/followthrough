import { context } from "@/server/context";
import { stopByToken } from "@/server/reminders";

type Params = { params: Promise<{ token: string }> };

/** The unsubscribe button in mail apps posts here (RFC 8058). */
export async function POST(_: Request, { params }: Params) {
  const stopped = await stopByToken(await context(), (await params).token);
  return new Response(stopped ? "Reminders stopped" : "Not found", { status: stopped ? 200 : 404 });
}

/** Older mail apps open the address instead. Only show the page, because link scanners open it too. */
export async function GET(_: Request, { params }: Params) {
  const { env } = await context();
  return Response.redirect(`${env.appUrl}/stop/${encodeURIComponent((await params).token)}`, 303);
}

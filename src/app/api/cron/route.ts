import { createHash, timingSafeEqual } from "node:crypto";
import { context } from "@/server/context";
import { settleDue } from "@/server/settlement";

export const maxDuration = 300;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Runs on a schedule. Settles finished challenges and retries any money that didn't move. */
export async function GET(request: Request) {
  const c = await context();
  const expected = c.env.cronSecret;
  if (!expected || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${expected}`))) {
    return new Response("Not allowed", { status: 401 });
  }
  const result = await settleDue(c);
  return Response.json(result, { status: result.failed ? 500 : 200 });
}

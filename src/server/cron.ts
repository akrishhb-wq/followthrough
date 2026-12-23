import { createHash, timingSafeEqual } from "node:crypto";
import type { Ctx } from "./context";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Scheduled jobs carry a shared secret. With none set, nobody can run them. */
export function cronAllowed(ctx: Ctx, request: Request): boolean {
  const expected = ctx.env.cronSecret;
  return Boolean(expected) && timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${expected}`));
}

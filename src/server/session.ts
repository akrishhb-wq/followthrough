import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { userForToken } from "./auth";
import { context } from "./context";
import type { User } from "./schema";

export const SESSION_COOKIE = "ft_session";
export const ctx = cache(context);
export const currentUser = cache(async (): Promise<User | null> => userForToken(await ctx(), (await cookies()).get(SESSION_COOKIE)?.value));

/** Only ever sends people to a page on this site. */
export const safePath = (path: unknown): string => (typeof path === "string" && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : "/today");

export async function requireUser(returnTo: string): Promise<User> {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  if (!user.name) redirect(`/welcome?next=${encodeURIComponent(returnTo)}`);
  return user;
}

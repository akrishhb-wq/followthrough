import type { MetadataRoute } from "next";
import { context } from "@/server/context";

export const dynamic = "force-dynamic";

/** Private pages send visitors to sign in, so there's nothing there to read. Demo pages carry their own "don't list me" tag. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const { env } = await context();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/creator/", "/delete", "/e/", "/login", "/paid", "/review", "/today", "/welcome"] },
    sitemap: env.demo ? undefined : `${env.appUrl}/sitemap.xml`,
  };
}

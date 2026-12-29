import type { MetadataRoute } from "next";
import { listedChallenges } from "@/server/challenges";
import { context } from "@/server/context";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const ctx = await context();
  return [
    ...["", "/creator", "/rules"].map((path) => ({ url: `${ctx.env.appUrl}${path}` })),
    ...(await listedChallenges(ctx)).map((c) => ({ url: `${ctx.env.appUrl}/c/${c.slug}`, lastModified: c.editedAt ?? c.createdAt })),
  ];
}

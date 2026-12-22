import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { shareCard } from "@/server/enrolments";
import { ctx } from "@/server/session";

export async function generateMetadata({ params }: PageProps<"/s/[id]">): Promise<Metadata> {
  const card = await shareCard(await ctx(), (await params).id);
  return card ? { title: `${card.name} finished ${card.title}`, robots: { index: false } } : {};
}

export default async function Share({ params }: PageProps<"/s/[id]">) {
  const { id } = await params;
  const card = await shareCard(await ctx(), id);
  if (!card) notFound();
  return (
    <main className="narrow stack" style={{ gap: 24 }}>
      <h1>{card.name} finished {card.title}</h1>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      <img src={`/s/${id}/opengraph-image`} alt={`Finisher card: ${card.lengthDays} days done`} width={1200} height={630} style={{ height: "auto", border: "2px solid var(--ink)", borderRadius: 8 }} />
      <div><Link className="button" href="/#open">See open challenges</Link></div>
    </main>
  );
}

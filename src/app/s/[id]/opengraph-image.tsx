import { ImageResponse } from "next/og";
import { shareCard } from "@/server/enrolments";
import { ctx } from "@/server/session";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Finisher card";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const card = await shareCard(await ctx(), (await params).id);
  if (!card) return new Response("Not found", { status: 404 });
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#fff", color: "#161412" }}>
        <div style={{ display: "flex", justifyContent: "space-between", background: "#d3271c", color: "#fff", padding: "26px 56px", fontSize: 34 }}>
          <span>Followthrough</span>
          <span>{`${card.lengthDays} days`}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", padding: "40px 56px 0", gap: 6 }}>
          <span style={{ fontSize: 38 }}>{`${card.name} finished`}</span>
          <span style={{ fontSize: card.title.length > 36 ? 48 : 64 }}>{card.title}</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", padding: "28px 56px", gap: 8 }}>
          {Array.from({ length: card.lengthDays }, (_, i) => (
            <svg key={i} width="88" height="88" viewBox="0 0 32 32" style={{ border: "2px solid #d9d4cf" }}>
              <path d={i % 2 ? "M7 7 25 26M26 6 6 25" : "M6 8 26 24M24 6 8 26"} stroke="#161412" strokeWidth="4" strokeLinecap="round" />
            </svg>
          ))}
        </div>
      </div>
    ),
    size,
  );
}

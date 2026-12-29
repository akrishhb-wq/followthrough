import { ImageResponse } from "next/og";
import { rewardText } from "@/components/challenge-list";
import { cut, money, shortDate } from "@/lib/format";
import { challengeBySlug } from "@/server/challenges";
import { ctx } from "@/server/session";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "The challenge on a wall calendar";

/** What people see when the link is shared: a blank calendar, ready to fill in. */
export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const found = await challengeBySlug(await ctx(), (await params).slug);
  if (!found) return new Response("Not found", { status: 404 });
  const { challenge: c, creator } = found;
  const facts = [c.priceCents ? money(c.priceCents) : "Free", `Starts ${shortDate(c.startDate)}`, `With ${creator}`].join(". ");
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#fff", color: "#161412" }}>
        <div style={{ display: "flex", justifyContent: "space-between", background: "#d3271c", color: "#fff", padding: "26px 56px", fontSize: 34 }}>
          <span>Followthrough</span>
          <span>{`${c.lengthDays} days`}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", padding: "36px 56px 0", gap: 10 }}>
          <span style={{ display: "block", lineClamp: 2, fontSize: c.title.length > 36 ? 48 : 64, lineHeight: 1.1 }}>{c.title}</span>
          <span style={{ fontSize: 32 }}>{facts}</span>
          <span style={{ fontSize: 32, color: "#5d5752" }}>{`Finishers get: ${cut(rewardText(c), 44)}`}</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", padding: "28px 56px", gap: 8 }}>
          {Array.from({ length: c.lengthDays }, (_, i) => (
            <div key={i} style={{ width: 88, height: 74, display: "flex", padding: "6px 10px", fontSize: 24, border: "2px solid #d9d4cf" }}>{i + 1}</div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}

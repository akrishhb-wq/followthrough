import { sql } from "drizzle-orm";
import { ctx } from "@/server/session";

export async function GET() {
  try {
    await (await ctx()).db.execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ ok: false }, { status: 503 });
  }
}

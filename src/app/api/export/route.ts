import { exportZip } from "@/server/export";
import { ctx, requireUser } from "@/server/session";

export async function GET() {
  // Signing in leads to the page with the link, because a sign in form can't end in a download.
  const user = await requireUser("/today");
  const c = await ctx();
  return new Response(await exportZip(c, user), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="followthrough-${c.now().toISOString().slice(0, 10)}.zip"`,
      "cache-control": "private, no-store",
    },
  });
}

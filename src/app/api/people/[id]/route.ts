import { UserError } from "@/server/errors";
import { peopleCsv } from "@/server/people";
import { ctx, requireUser } from "@/server/session";

export async function GET(_request: Request, { params }: RouteContext<"/api/people/[id]">) {
  const { id } = await params;
  // Signing in leads to the page with the link, because a sign in form can't end in a download.
  const user = await requireUser(`/creator/${encodeURIComponent(id)}`);
  const file = await peopleCsv(await ctx(), user, id).catch((error: unknown) => {
    if (error instanceof UserError) return null;
    throw error;
  });
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "cache-control": "private, no-store",
    },
  });
}

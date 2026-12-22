import { photoFor } from "@/server/checkins";
import { ctx, currentUser } from "@/server/session";

export async function GET(_request: Request, { params }: RouteContext<"/api/photo/[id]">) {
  const user = await currentUser();
  const photo = user && (await photoFor(await ctx(), user, (await params).id));
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo), { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store" } });
}

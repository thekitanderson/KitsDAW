import { logged } from "@/server/http";
import { unauthorized, userFrom, validId } from "@/server/auth";
import { audioPath } from "@/server/projects";
import { mode, readStream, writeLocalStream } from "@/server/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export const GET = logged("/api/audio/[id]", async (req: Request, ctx: Ctx) => {
  if (!(await userFrom(req))) return unauthorized();
  const { id } = await ctx.params;
  if (!validId(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  const f = await readStream(audioPath(id));
  if (!f) return Response.json({ error: "Not found" }, { status: 404 });
  const headers: Record<string, string> = {
    "Content-Type": f.type,
    "X-Content-Type-Options": "nosniff",
    // Audio for an id never changes; the browser keeps its own copy in IndexedDB anyway.
    "Cache-Control": "private, max-age=31536000, immutable",
  };
  if (f.size != null) headers["Content-Length"] = String(f.size);
  return new Response(f.body, { headers });
});

/** Local development only. On Vercel the browser uploads straight to Blob (see /api/blob). */
export const PUT = logged("/api/audio/[id]", async (req: Request, ctx: Ctx) => {
  if (!(await userFrom(req))) return unauthorized();
  if (mode() !== "local") return Response.json({ error: "Upload through /api/blob" }, { status: 400 });
  const { id } = await ctx.params;
  if (!validId(id) || !req.body) return Response.json({ error: "Bad request" }, { status: 400 });
  await writeLocalStream(audioPath(id), req.body, req.headers.get("content-type") ?? "application/octet-stream");
  return Response.json({ ok: true });
});

import { logged } from "@/server/http";
import type { Project } from "@/lib/types";
import { unauthorized, userFrom, validId } from "@/server/auth";
import { deleteProject, loadProject, saveProject } from "@/server/projects";
import { mode } from "@/server/storage";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function guard(req: Request, ctx: Ctx): Promise<Response | string> {
  if (!(await userFrom(req))) return unauthorized();
  if (mode() === "none") return Response.json({ error: "Cloud storage is not set up" }, { status: 503 });
  const { id } = await ctx.params;
  return validId(id) ? id : Response.json({ error: "Bad id" }, { status: 400 });
}

export const GET = logged("/api/projects/[id]", async (req: Request, ctx: Ctx) => {
  const id = await guard(req, ctx);
  if (typeof id !== "string") return id;
  const p = await loadProject(id);
  return p ? Response.json(p, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Not found" }, { status: 404 });
});

/** Body: { project, base: cloud updatedAt the client last saw (or null), force?: true } */
export const PUT = logged("/api/projects/[id]", async (req: Request, ctx: Ctx) => {
  const id = await guard(req, ctx);
  if (typeof id !== "string") return id;
  let body: { project?: Project; base?: number | null; force?: boolean };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Bad JSON" }, { status: 400 });
  }
  const p = body.project;
  if (!p || p.id !== id || typeof p.updatedAt !== "number" || !Array.isArray(p.clips) || typeof p.assets !== "object") {
    return Response.json({ error: "Not a project" }, { status: 400 });
  }
  const r = await saveProject(p, body.base ?? null, body.force === true);
  return r.ok ? Response.json({ ok: true, updatedAt: p.updatedAt }) : Response.json({ error: "conflict", cloudUpdatedAt: r.cloudUpdatedAt }, { status: 409 });
});

export const DELETE = logged("/api/projects/[id]", async (req: Request, ctx: Ctx) => {
  const id = await guard(req, ctx);
  if (typeof id !== "string") return id;
  await deleteProject(id);
  return new Response(null, { status: 204 });
});

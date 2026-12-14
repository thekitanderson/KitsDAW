import { logged } from "@/server/http";
import { unauthorized, userFrom } from "@/server/auth";
import { getJob } from "@/server/jobs";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = logged("/api/jobs/[id]", async (req: Request, ctx: Ctx) => {
  if (!(await userFrom(req))) return unauthorized();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  const job = await getJob(id);
  return job ? Response.json(job, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Not found" }, { status: 404 });
});

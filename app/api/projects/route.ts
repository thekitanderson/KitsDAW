import { unauthorized, userFrom } from "@/server/auth";
import { listProjects } from "@/server/projects";
import { mode } from "@/server/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await userFrom(req))) return unauthorized();
  if (mode() === "none") return Response.json({ error: "Cloud storage is not set up" }, { status: 503 });
  return Response.json(await listProjects(), { headers: { "Cache-Control": "no-store" } });
}

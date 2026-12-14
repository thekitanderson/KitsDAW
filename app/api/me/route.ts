import { authConfigured, userFrom } from "@/server/auth";
import { mode } from "@/server/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await userFrom(req);
  return Response.json({ configured: authConfigured(), cloudReady: mode() !== "none", user, storage: user ? mode() : null }, { headers: { "Cache-Control": "no-store" } });
}

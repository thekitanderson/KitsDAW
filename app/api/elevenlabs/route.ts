import { logged } from "@/server/http";
import { unauthorized, userFrom } from "@/server/auth";
import { credits, elevenConfigured, outputFormat } from "@/server/elevenlabs";

export const dynamic = "force-dynamic";

/** Is ElevenLabs set up, which output format is requested, and how many credits are left. */
export const GET = logged("/api/elevenlabs", async (req: Request) => {
  if (!(await userFrom(req))) return unauthorized();
  if (!elevenConfigured()) return Response.json({ configured: false });
  let c = null;
  let error = null;
  try {
    c = await credits();
  } catch (e) {
    error = (e as Error).message;
  }
  return Response.json({ configured: true, format: outputFormat(), credits: c, error }, { headers: { "Cache-Control": "no-store" } });
});

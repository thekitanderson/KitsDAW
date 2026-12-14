import { after } from "next/server";
import { logged } from "@/server/http";
import { unauthorized, userFrom, validId } from "@/server/auth";
import { elevenConfigured } from "@/server/elevenlabs";
import { createJob, runJob, type JobInput } from "@/server/jobs";
import { mode } from "@/server/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const STEMS = new Set(["vocals", "drums", "bass", "guitar", "piano", "other"]);

function parse(b: Record<string, unknown>): JobInput | string {
  if (b.kind === "split") {
    if (typeof b.assetId !== "string" || !validId(b.assetId)) return "Bad asset";
    const variation = b.variation === "two_stems_v1" ? "two_stems_v1" : "six_stems_v1";
    const fileName = typeof b.fileName === "string" && b.fileName.length < 200 ? b.fileName : "audio.wav";
    return { kind: "split", assetId: b.assetId, fileName, variation };
  }
  if (b.kind === "generate") {
    const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
    if (!prompt || prompt.length > 2000) return "Prompt must be 1–2000 characters";
    const lengthMs = Math.round(Number(b.lengthMs));
    if (!(lengthMs >= 3000 && lengthMs <= 600000)) return "Length must be 3 s to 10 min";
    const isolate = typeof b.isolate === "string" && STEMS.has(b.isolate) ? b.isolate : null;
    return { kind: "generate", prompt, lengthMs, instrumental: b.instrumental !== false, isolate };
  }
  return "Unknown job kind";
}

/** Start a job. Returns immediately; the work continues after the response. */
export const POST = logged("/api/jobs", async (req: Request) => {
  if (!(await userFrom(req))) return unauthorized();
  if (!elevenConfigured()) return Response.json({ error: "ElevenLabs isn't set up (ELEVENLABS_API_KEY)" }, { status: 503 });
  if (mode() === "none") return Response.json({ error: "Cloud storage is not set up" }, { status: 503 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Bad JSON" }, { status: 400 });
  }
  const input = parse(body);
  if (typeof input === "string") return Response.json({ error: input }, { status: 400 });
  const job = await createJob(input);
  after(() => runJob(job.id));
  return Response.json(job, { status: 202 });
});

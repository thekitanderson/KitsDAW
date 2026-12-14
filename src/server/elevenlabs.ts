/**
 * ElevenLabs Music API, server-side only (the key never reaches the browser).
 * Endpoints and fields taken from ElevenLabs' official SDK (@elevenlabs/elevenlabs-js):
 *   POST /v1/music                    JSON { prompt, music_length_ms, force_instrumental, model_id }  -> audio
 *   POST /v1/music/stem-separation    multipart { file, stem_variation_id }                            -> ZIP of stems
 *   GET  /v1/user/subscription        { tier, character_count, character_limit, next_character_count_reset_unix }
 * Output format goes in the output_format query parameter. On Creator the best is mp3_44100_192;
 * PCM (lossless) needs Pro.
 */
const BASE = () => (process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io").replace(/\/$/, "");
const KEY = () => process.env.ELEVENLABS_API_KEY ?? "";
export const elevenConfigured = () => !!KEY();
export const outputFormat = () => process.env.ELEVENLABS_OUTPUT_FORMAT || "mp3_44100_192";

// Stay under the 5-minute function limit so a slow call fails cleanly instead of being killed.
const TIMEOUT_MS = 270_000;

async function call(path: string, init: RequestInit): Promise<Response> {
  if (!KEY()) throw new Error("ELEVENLABS_API_KEY is not set");
  const r = await fetch(`${BASE()}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), "xi-api-key": KEY() },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) {
    let detail = "";
    try {
      const j = (await r.json()) as { detail?: unknown };
      detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch {}
    throw new Error(`ElevenLabs ${r.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }
  return r;
}

export async function compose(opts: { prompt: string; lengthMs: number; instrumental: boolean }): Promise<{ data: Uint8Array; type: string }> {
  const r = await call(`/v1/music?output_format=${encodeURIComponent(outputFormat())}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: opts.prompt, music_length_ms: opts.lengthMs, force_instrumental: opts.instrumental }),
  });
  return { data: new Uint8Array(await r.arrayBuffer()), type: r.headers.get("content-type") || "audio/mpeg" };
}

export async function separateStems(file: Uint8Array, fileName: string, type: string, variation: "six_stems_v1" | "two_stems_v1"): Promise<Uint8Array> {
  const form = new FormData();
  form.append("file", new Blob([file as Uint8Array<ArrayBuffer>], { type }), fileName);
  form.append("stem_variation_id", variation);
  const r = await call(`/v1/music/stem-separation?output_format=${encodeURIComponent(outputFormat())}`, { method: "POST", body: form });
  return new Uint8Array(await r.arrayBuffer());
}

export type Credits = { tier: string; used: number; limit: number; resetsAt: number | null };

export async function credits(): Promise<Credits> {
  const r = await call("/v1/user/subscription", { method: "GET" });
  const j = (await r.json()) as { tier?: string; character_count?: number; character_limit?: number; next_character_count_reset_unix?: number };
  return {
    tier: j.tier ?? "unknown",
    used: j.character_count ?? 0,
    limit: j.character_limit ?? 0,
    resetsAt: j.next_character_count_reset_unix ? j.next_character_count_reset_unix * 1000 : null,
  };
}

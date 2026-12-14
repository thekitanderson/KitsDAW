import { zipSync } from "fflate";
import type { Project } from "@/lib/types";
import { projectEnd } from "@/lib/clipOps";
import type { Clip } from "@/lib/types";
import { createMaster, createTrackChannel, LIMITER_LOOKAHEAD_SEC, LIMITER_URL, scheduleClips } from "./graph";
import { encodeWav, type BitDepth } from "./wav";

export type ExportOptions = { sampleRate: 44100 | 48000; bitDepth: BitDepth; tail: number };

export type Rendered = { channels: Float32Array[]; peakDb: number };

async function offline(frames: number, sampleRate: number) {
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.max(1, frames), sampleRate });
  await ctx.audioWorklet.addModule(LIMITER_URL);
  return ctx;
}

function peakDb(chs: Float32Array[]): number {
  let p = 0;
  for (const ch of chs) for (let i = 0; i < ch.length; i++) {
    const v = Math.abs(ch[i]);
    if (v > p) p = v;
  }
  return 20 * Math.log10(p || 1e-9);
}

/** Every export spans bar 1 to the end of the last clip plus the tail, so files line up. */
export const exportLength = (p: Project, o: ExportOptions) => projectEnd(p) + o.tail;

export type BufferFor = (c: Clip) => AudioBuffer | undefined;

export async function renderMix(p: Project, buffers: BufferFor, o: ExportOptions): Promise<Rendered> {
  const frames = Math.ceil(exportLength(p, o) * o.sampleRate);
  // The master limiter delays by its lookahead; render extra and trim it off the front.
  const la = Math.round(o.sampleRate * LIMITER_LOOKAHEAD_SEC);
  const ctx = await offline(frames + la, o.sampleRate);
  const master = createMaster(ctx, p.master, p.bpm, false);
  master.output.connect(ctx.destination);
  const solo = p.tracks.some((t) => t.solo);
  const inputs = new Map<string, AudioNode>();
  for (const t of p.tracks) {
    const ch = createTrackChannel(ctx, t, solo, p.bpm);
    ch.output.connect(master.input);
    inputs.set(t.id, ch.input);
  }
  scheduleClips(ctx, p.clips, buffers, inputs, 0, 0);
  const out = await ctx.startRendering();
  const channels = [0, 1].map((c) => out.getChannelData(c).slice(la, la + frames));
  return { channels, peakDb: peakDb(channels) };
}

/** One track through its own inserts, volume and pan. No master bus. Mute/solo ignored. */
export async function renderStem(p: Project, trackId: string, buffers: BufferFor, o: ExportOptions): Promise<Rendered> {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) throw new Error("Track not found");
  const frames = Math.ceil(exportLength(p, o) * o.sampleRate);
  const ctx = await offline(frames, o.sampleRate);
  const ch = createTrackChannel(ctx, { ...t, mute: false, solo: false }, false, p.bpm);
  ch.output.connect(ctx.destination);
  scheduleClips(ctx, p.clips.filter((c) => c.trackId === trackId), buffers, new Map([[trackId, ch.input]]), 0, 0);
  const out = await ctx.startRendering();
  const channels = [0, 1].map((c) => out.getChannelData(c).slice(0, frames));
  return { channels, peakDb: peakDb(channels) };
}

export const toWav = (r: Rendered, o: ExportOptions) => encodeWav(r.channels, o.sampleRate, o.bitDepth);

const safe = (s: string) => s.replace(/[^\w\- .]+/g, "_").trim() || "untitled";

export function download(data: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ExportResult = { clipped: string[] };

export async function exportProject(
  p: Project,
  buffers: BufferFor,
  o: ExportOptions,
  what: { mix: boolean; stems: boolean },
  onProgress: (msg: string) => void,
): Promise<ExportResult> {
  const clipped: string[] = [];
  const name = safe(p.name);
  if (what.mix) {
    onProgress("Rendering mix…");
    const r = await renderMix(p, buffers, o);
    if (r.peakDb > 0.001 && o.bitDepth !== 32) clipped.push("Mix");
    download(toWav(r, o), `${name} - mix.wav`, "audio/wav");
  }
  if (what.stems) {
    const tracks = p.tracks.filter((t) => !t.mute && p.clips.some((c) => c.trackId === t.id));
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      onProgress(`Rendering stem ${i + 1}/${tracks.length}: ${t.name}`);
      const r = await renderStem(p, t.id, buffers, o);
      if (r.peakDb > 0.001 && o.bitDepth !== 32) clipped.push(t.name);
      const fname = `${String(i + 1).padStart(2, "0")} ${safe(t.name)}.wav`;
      files[fname] = new Uint8Array(toWav(r, o));
    }
    onProgress("Zipping stems…");
    const zip = zipSync(files, { level: 0 });
    download(zip as Uint8Array<ArrayBuffer>, `${name} - stems.zip`, "application/zip");
  }
  return { clipped };
}

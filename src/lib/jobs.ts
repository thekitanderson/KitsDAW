/**
 * ElevenLabs jobs in the editor: start them, follow them, and place their results.
 * A started job is remembered on the project (project.jobs) so a reload, or another device,
 * picks it up; its result is placed once, as one undoable step.
 */
import { useProject, useUi, type ElevenInfo } from "./store";
import type { Asset, Clip, PendingJob, Project } from "./types";
import { newTrack, uid } from "./defaults";
import { analyzeAsset } from "./actions";
import { engine } from "@/audio/engine";
import { decodeAudio } from "@/audio/decode";
import * as cloud from "@/storage/cloud";
import type { Job, StemVariation } from "@/server/jobs";

const P = () => useProject.getState();
const ui = () => useUi.getState();
const POLL_MS = 4000;

export const STEM_CHOICES = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;

export async function refreshEleven(): Promise<ElevenInfo | null> {
  if (!cloud.signedIn()) return null;
  try {
    const r = await cloud.call("/api/elevenlabs");
    if (!r.ok) await cloud.failed(r);
    const info = (await r.json()) as ElevenInfo;
    ui().set({ eleven: info });
    return info;
  } catch {
    return null;
  }
}

async function start(body: Record<string, unknown>): Promise<Job> {
  const r = await cloud.call("/api/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) await cloud.failed(r);
  return r.json();
}

function remember(j: PendingJob) {
  P().silent((d) => {
    d.jobs = [...(d.jobs ?? []), j];
  });
  ui().set({ jobSteps: { ...ui().jobSteps, [j.id]: "Starting" } });
  poll();
}

function forgetJob(id: string) {
  P().silent((d) => {
    d.jobs = (d.jobs ?? []).filter((j) => j.id !== id);
  });
  const steps = { ...ui().jobSteps };
  delete steps[id];
  ui().set({ jobSteps: steps });
}

export async function splitClip(clipId: string, variation: StemVariation) {
  const p = P().project!;
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) return;
  const a = p.assets[c.assetId];
  try {
    ui().set({ busy: "Sending audio to the cloud…" });
    await cloud.ensureUploaded(a.id);
    const job = await start({ kind: "split", assetId: a.id, fileName: a.fileName, variation });
    remember({ id: job.id, kind: "split", label: `Split ${a.name}`, clipId, trackId: c.trackId, startedAt: Date.now() });
  } catch (e) {
    ui().toast(`Couldn't start the stem split: ${(e as Error).message}`, "error");
  } finally {
    ui().set({ busy: null });
  }
}

export async function generate(opts: { prompt: string; lengthMs: number; instrumental: boolean; isolate: string | null }, at: number) {
  try {
    const job = await start({ kind: "generate", ...opts });
    const label = opts.prompt.length > 30 ? `${opts.prompt.slice(0, 30)}…` : opts.prompt;
    remember({ id: job.id, kind: "generate", label: `Generate "${label}"`, at, startedAt: Date.now() });
  } catch (e) {
    ui().toast(`Couldn't start generation: ${(e as Error).message}`, "error");
  }
}

/** Bring a job's audio into this browser and the engine; returns the new assets. */
async function fetchOutputs(job: Job): Promise<Asset[]> {
  await engine.init();
  const assets: Asset[] = [];
  for (const o of job.outputs) {
    const blob = await cloud.downloadAsset(o.assetId, o.mime);
    if (!blob) throw new Error(`Result audio ${o.name} is missing`);
    const buf = await decodeAudio(engine.ctx!, await blob.arrayBuffer(), o.fileName);
    engine.addBuffer(o.assetId, buf);
    assets.push({ id: o.assetId, name: o.name, fileName: o.fileName, mime: o.mime, duration: buf.duration, channels: buf.numberOfChannels });
  }
  return assets;
}

const blankClip = (trackId: string, a: Asset, start: number): Clip => ({
  id: uid(),
  trackId,
  assetId: a.id,
  name: a.name,
  start,
  offset: 0,
  length: a.duration,
  duration: a.duration,
  loop: false,
  phase: 0,
  fadeIn: 0,
  fadeOut: 0,
  gain: 0,
  sourceBpm: null,
  sourceKey: null,
  warp: false,
  keyLock: false,
  transpose: 0,
  rate: 1,
  pitch: 0,
});

function place(pj: PendingJob, job: Job, assets: Asset[]) {
  const p = P().project!;
  const src = pj.clipId ? p.clips.find((c) => c.id === pj.clipId) : undefined;
  let muted = false;
  const newClips: string[] = [];
  P().apply(pj.kind === "split" ? "Split to stems" : "Generate part", (d) => {
    let insertAt = d.tracks.length;
    if (pj.kind === "split" && pj.trackId) {
      const i = d.tracks.findIndex((t) => t.id === pj.trackId);
      if (i >= 0) insertAt = i + 1;
    }
    assets.forEach((a, n) => {
      d.assets[a.id] = a;
      const t = newTrack(a.name, d.tracks.length + n);
      d.tracks.splice(insertAt + n, 0, t);
      // A stem lines up with the clip it came from: same region, position, loop and tempo/key settings.
      const c: Clip = src ? { ...(src as Clip), id: uid(), trackId: t.id, assetId: a.id, name: a.name } : blankClip(t.id, a, pj.at ?? 0);
      d.clips.push(c);
      newClips.push(c.id);
    });
    if (pj.kind === "split" && src) {
      const tr = d.tracks.find((t) => t.id === src.trackId);
      if (tr && !tr.mute) {
        tr.mute = true;
        muted = true;
      }
    }
  });
  ui().set({ selection: newClips });
  for (const a of assets) void analyzeAsset(a.id);
  const what = pj.kind === "split" ? `${assets.length} stems added` : `"${assets[0]?.name}" added`;
  ui().toast(`${what}${muted ? "; the original track is muted" : ""}.${job.note ? ` ${job.note}` : ""}`);
  void refreshEleven();
}

let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;

/** Follow the open project's jobs until none are left. */
export function poll() {
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    if (polling) return poll();
    polling = true;
    try {
      await tick();
    } finally {
      polling = false;
    }
    if (P().project?.jobs?.length && cloud.signedIn()) poll();
  }, POLL_MS);
}

async function tick() {
  const p: Project | null = P().project;
  if (!p?.jobs?.length || !cloud.signedIn()) return;
  for (const pj of [...p.jobs]) {
    let job: Job;
    try {
      const r = await cloud.call(`/api/jobs/${pj.id}`);
      if (r.status === 404) {
        forgetJob(pj.id);
        ui().toast(`${pj.label}: the job record is gone.`, "error");
        continue;
      }
      if (!r.ok) await cloud.failed(r);
      job = await r.json();
    } catch {
      continue; // offline or server hiccup: try again next tick
    }
    if (P().project?.id !== p.id) return; // switched projects meanwhile
    if (job.status === "failed") {
      forgetJob(pj.id);
      ui().toast(`${pj.label} failed: ${job.error}`, "error");
      void refreshEleven();
    } else if (job.status === "done") {
      try {
        const assets = await fetchOutputs(job);
        if (P().project?.id !== p.id || !P().project?.jobs?.some((j) => j.id === pj.id)) continue;
        forgetJob(pj.id);
        place(pj, job, assets);
      } catch (e) {
        ui().toast(`${pj.label}: couldn't load the result (${(e as Error).message}). Retrying.`, "error");
      }
    } else {
      ui().set({ jobSteps: { ...ui().jobSteps, [pj.id]: job.step } });
    }
  }
}

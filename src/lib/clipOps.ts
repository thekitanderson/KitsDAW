import type { Clip, Project } from "./types";

export const MIN_CLIP = 0.01; // seconds

export const clipEnd = (c: Clip) => c.start + c.duration;

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Source position (seconds) heard at clip-local timeline time tau. */
export function sourceAt(c: Clip, tau: number): number {
  return c.loop ? c.offset + mod(c.phase + tau * c.rate, c.length) : c.offset + tau * c.rate;
}

/** at/dur are timeline seconds; src is source seconds. */
export type Segment = { at: number; src: number; dur: number };

/** The pieces of source audio a clip plays, in timeline order. */
export function segments(c: Clip): Segment[] {
  if (!c.loop) return [{ at: c.start, src: c.offset, dur: c.duration }];
  const out: Segment[] = [];
  let tau = 0;
  let pos = mod(c.phase, c.length);
  while (tau < c.duration - 1e-9) {
    const dur = Math.min((c.length - pos) / c.rate, c.duration - tau);
    out.push({ at: c.start + tau, src: c.offset + pos, dur });
    tau += dur;
    pos = 0;
  }
  return out;
}

/** Equal-power fade envelope at clip-local time tau (excludes clip gain). */
export function envelope(c: Clip, tau: number): number {
  let g = 1;
  if (c.fadeIn > 0 && tau < c.fadeIn) g *= Math.sin((Math.PI / 2) * Math.max(0, tau / c.fadeIn));
  const fromEnd = c.duration - tau;
  if (c.fadeOut > 0 && fromEnd < c.fadeOut) g *= Math.sin((Math.PI / 2) * Math.max(0, fromEnd / c.fadeOut));
  return g;
}

function clampFades(c: Clip): Clip {
  let fadeIn = Math.max(0, Math.min(c.fadeIn, c.duration));
  let fadeOut = Math.max(0, Math.min(c.fadeOut, c.duration));
  if (fadeIn + fadeOut > c.duration) {
    const k = c.duration / (fadeIn + fadeOut);
    fadeIn *= k;
    fadeOut *= k;
  }
  return { ...c, fadeIn, fadeOut };
}

/** Split at timeline time t. Returns null if t is not strictly inside. */
export function splitClip(c: Clip, t: number, newId: string): [Clip, Clip] | null {
  const tau = t - c.start;
  if (tau < MIN_CLIP || tau > c.duration - MIN_CLIP) return null;
  const s = tau * c.rate; // source seconds
  if (!c.loop) {
    const a = clampFades({ ...c, length: s, duration: tau, fadeOut: 0 });
    const b = clampFades({ ...c, id: newId, start: t, offset: c.offset + s, length: c.length - s, duration: c.duration - tau, fadeIn: 0 });
    return [a, b];
  }
  const a = clampFades({ ...c, duration: tau, fadeOut: 0 });
  const b = clampFades({ ...c, id: newId, start: t, duration: c.duration - tau, phase: mod(c.phase + s, c.length), fadeIn: 0 });
  return [a, b];
}

/** Move the left edge to timeline time newStart. */
export function trimLeft(c: Clip, newStart: number): Clip {
  let delta = newStart - c.start;
  delta = Math.min(delta, c.duration - MIN_CLIP);
  delta = Math.max(delta, -c.start);
  if (!c.loop) {
    delta = Math.max(delta, -c.offset / c.rate);
    const s = delta * c.rate;
    return clampFades({ ...c, start: c.start + delta, offset: c.offset + s, length: c.length - s, duration: c.duration - delta });
  }
  return clampFades({ ...c, start: c.start + delta, duration: c.duration - delta, phase: mod(c.phase + delta * c.rate, c.length) });
}

/** Move the right edge to timeline time newEnd. assetDuration (source seconds) bounds non-looping clips. */
export function trimRight(c: Clip, newEnd: number, assetDuration: number): Clip {
  let dur = Math.max(MIN_CLIP, newEnd - c.start);
  if (!c.loop) {
    dur = Math.min(dur, (assetDuration - c.offset) / c.rate);
    return clampFades({ ...c, length: dur * c.rate, duration: dur });
  }
  return clampFades({ ...c, duration: dur });
}

export function setLoop(c: Clip, on: boolean): Clip {
  if (on === c.loop) return c;
  if (on) return { ...c, loop: true, phase: 0, length: c.duration * c.rate };
  // Unroll: keep what plays at the left edge, drop repeats.
  const offset = c.offset + mod(c.phase, c.length);
  const length = c.offset + c.length - offset;
  const duration = Math.min(c.duration, length / c.rate);
  return clampFades({ ...c, loop: false, phase: 0, offset, length: duration * c.rate, duration });
}

export function setFades(c: Clip, fadeIn: number, fadeOut: number): Clip {
  return clampFades({ ...c, fadeIn, fadeOut });
}

/**
 * For clip `id`, set equal-power crossfades over every overlap with
 * clips on the same track. Mutates clips in place (use inside an immer recipe).
 */
export function crossfadeOverlaps(clips: Clip[], id: string): number {
  const c = clips.find((x) => x.id === id);
  if (!c) return 0;
  let n = 0;
  for (const o of clips) {
    if (o.id === c.id || o.trackId !== c.trackId) continue;
    const [first, second] = o.start <= c.start ? [o, c] : [c, o];
    const overlap = Math.min(clipEnd(first), clipEnd(second)) - second.start;
    if (overlap <= 1e-6) continue;
    if (clipEnd(first) >= clipEnd(second)) continue; // fully contained: nothing sensible to fade
    second.fadeIn = Math.min(overlap, second.duration - second.fadeOut);
    first.fadeOut = Math.min(overlap, first.duration - first.fadeIn);
    n++;
  }
  return n;
}

export function projectEnd(p: Project): number {
  return p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
}

// ---- Tempo grid ----

export const secPerBeat = (bpm: number) => 60 / bpm;

export type Grid = "bar" | "1" | "1/2" | "1/4" | "1/8";
export const GRID_BEATS: Record<Grid, (bpb: number) => number> = {
  bar: (bpb) => bpb,
  "1": () => 1,
  "1/2": () => 0.5,
  "1/4": () => 0.25,
  "1/8": () => 0.125,
};

export function gridSeconds(p: Pick<Project, "bpm" | "beatsPerBar">, grid: Grid): number {
  return GRID_BEATS[grid](p.beatsPerBar) * secPerBeat(p.bpm);
}

export function snap(t: number, step: number): number {
  return Math.max(0, Math.round(t / step) * step);
}

/** "bar.beat.sixteenth", 1-based. */
export function formatBars(t: number, bpm: number, bpb: number): string {
  const beats = Math.max(0, t) / secPerBeat(bpm) + 1e-9;
  const bar = Math.floor(beats / bpb) + 1;
  const beat = Math.floor(beats % bpb) + 1;
  const six = Math.floor((beats % 1) * 4) + 1;
  return `${bar}.${beat}.${six}`;
}

export function formatTime(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(2).padStart(5, "0")}`;
}

// ---- Tempo and key ----

const PCS: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export function parseKey(k: string | null | undefined): { pc: number; minor: boolean } | null {
  if (!k) return null;
  const m = /^([A-G](?:#|b)?)\s*(major|minor|maj|min|m)?$/i.exec(k.trim());
  if (!m) return null;
  const pc = PCS[m[1][0].toUpperCase() + m[1].slice(1)];
  if (pc === undefined) return null;
  const q = (m[2] ?? "major").toLowerCase();
  return { pc, minor: q === "minor" || q === "min" || q === "m" };
}

/** Canonical "D minor" form, matching the project key list. */
export function formatKey(pc: number, minor: boolean): string {
  return `${NAMES[mod(pc, 12)]} ${minor ? "minor" : "major"}`;
}

export const shortKey = (k: string | null) => {
  const p = parseKey(k);
  return p ? `${NAMES[p.pc]}${p.minor ? "m" : ""}` : "";
};

/**
 * Semitones to move a clip in key `from` so it fits key `to`, in -5..+6.
 * Relative major/minor count as the same key (same notes): A minor → C major is 0.
 */
export function keyShift(from: string | null, to: string | null): number {
  const a = parseKey(from);
  const b = parseKey(to);
  if (!a || !b) return 0;
  const am = a.minor ? a.pc + 3 : a.pc;
  const bm = b.minor ? b.pc + 3 : b.pc;
  let d = mod(bm - am, 12);
  if (d > 6) d -= 12;
  return d;
}

export const MIN_RATE = 0.5;
export const MAX_RATE = 2;

/** The tempo a clip is treated as having: manual override, else detected. */
export function effectiveSourceBpm(c: Clip, p: Pick<Project, "assets">): number | null {
  return c.sourceBpm ?? p.assets[c.assetId]?.analysis?.bpm ?? null;
}

/**
 * Detectors often lock onto half or double time. Fold detected tempos into
 * 70–180 BPM once, at detection, so behaviour never changes with project tempo.
 */
export function foldBpm(bpm: number): number {
  let b = bpm;
  while (b < 70) b *= 2;
  while (b >= 180) b /= 2;
  return b;
}

export const effectiveSourceKey = (c: Clip, p: Pick<Project, "assets">) => c.sourceKey ?? p.assets[c.assetId]?.analysis?.key ?? null;

export function targetRate(c: Clip, p: Pick<Project, "bpm" | "assets">): number {
  const src = c.warp ? effectiveSourceBpm(c, p) : null;
  if (!src) return 1;
  return Math.min(MAX_RATE, Math.max(MIN_RATE, p.bpm / src));
}

export function targetPitch(c: Clip, p: Pick<Project, "key" | "assets">): number {
  return (c.keyLock ? keyShift(effectiveSourceKey(c, p), p.key) : 0) + c.transpose;
}

/** Fill phase-2 fields missing from older projects. Mutates (immer draft or fresh object). */
export function migrateClip(c: Partial<Clip> & Clip) {
  c.sourceBpm ??= null;
  c.sourceKey ??= null;
  c.warp ??= false;
  c.keyLock ??= false;
  c.transpose ??= 0;
  c.rate ??= 1;
  c.pitch ??= 0;
}

/**
 * Bring every clip's derived rate/pitch in line with the project. A rate
 * change rescales the clip on the timeline (its start stays put). Idempotent;
 * mutates (call inside an immer recipe).
 */
export function normalizeProject(p: Project) {
  for (const c of p.clips) {
    migrateClip(c);
    const rate = targetRate(c, p);
    if (Math.abs(rate - c.rate) > 1e-9) {
      const k = c.rate / rate;
      c.duration = c.loop ? c.duration * k : c.length / rate;
      c.fadeIn *= k;
      c.fadeOut *= k;
      c.rate = rate;
    }
    const pitch = targetPitch(c, p);
    if (pitch !== c.pitch) c.pitch = pitch;
  }
}

/** Change project tempo keeping every clip on its bar. Mutates. */
export function setProjectTempo(p: Project, bpm: number) {
  const k = p.bpm / bpm;
  for (const c of p.clips) c.start *= k;
  p.bpm = bpm;
  normalizeProject(p);
}

/** Round detected tempos: near-integers snap, otherwise one decimal. */
export function tidyBpm(bpm: number): number {
  const r = Math.round(bpm);
  return Math.abs(bpm - r) < 0.25 ? r : Math.round(bpm * 10) / 10;
}

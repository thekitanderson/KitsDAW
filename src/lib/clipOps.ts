import type { Clip, Project } from "./types";

export const MIN_CLIP = 0.01; // seconds

export const clipEnd = (c: Clip) => c.start + c.duration;

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Source position (seconds) heard at clip-local time tau. */
export function sourceAt(c: Clip, tau: number): number {
  return c.loop ? c.offset + mod(c.phase + tau, c.length) : c.offset + tau;
}

export type Segment = { at: number; src: number; dur: number }; // at = timeline seconds

/** The pieces of source audio a clip plays, in timeline order. */
export function segments(c: Clip): Segment[] {
  if (!c.loop) return [{ at: c.start, src: c.offset, dur: c.duration }];
  const out: Segment[] = [];
  let tau = 0;
  let pos = mod(c.phase, c.length);
  while (tau < c.duration - 1e-9) {
    const dur = Math.min(c.length - pos, c.duration - tau);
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
  if (!c.loop) {
    const a = clampFades({ ...c, length: tau, duration: tau, fadeOut: 0 });
    const b = clampFades({ ...c, id: newId, start: t, offset: c.offset + tau, length: c.duration - tau, duration: c.duration - tau, fadeIn: 0 });
    return [a, b];
  }
  const a = clampFades({ ...c, duration: tau, fadeOut: 0 });
  const b = clampFades({ ...c, id: newId, start: t, duration: c.duration - tau, phase: mod(c.phase + tau, c.length), fadeIn: 0 });
  return [a, b];
}

/** Move the left edge to timeline time newStart. */
export function trimLeft(c: Clip, newStart: number): Clip {
  let delta = newStart - c.start;
  delta = Math.min(delta, c.duration - MIN_CLIP);
  delta = Math.max(delta, -c.start);
  if (!c.loop) {
    delta = Math.max(delta, -c.offset);
    return clampFades({ ...c, start: c.start + delta, offset: c.offset + delta, length: c.length - delta, duration: c.duration - delta });
  }
  return clampFades({ ...c, start: c.start + delta, duration: c.duration - delta, phase: mod(c.phase + delta, c.length) });
}

/** Move the right edge to timeline time newEnd. assetDuration bounds non-looping clips. */
export function trimRight(c: Clip, newEnd: number, assetDuration: number): Clip {
  let dur = Math.max(MIN_CLIP, newEnd - c.start);
  if (!c.loop) {
    dur = Math.min(dur, assetDuration - c.offset);
    return clampFades({ ...c, length: dur, duration: dur });
  }
  return clampFades({ ...c, duration: dur });
}

export function setLoop(c: Clip, on: boolean): Clip {
  if (on === c.loop) return c;
  if (on) return { ...c, loop: true, phase: 0, length: c.duration };
  // Unroll: keep what plays at the left edge, drop repeats.
  const offset = c.offset + mod(c.phase, c.length);
  const length = c.offset + c.length - offset;
  const duration = Math.min(c.duration, length);
  return clampFades({ ...c, loop: false, phase: 0, offset, length: duration, duration });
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

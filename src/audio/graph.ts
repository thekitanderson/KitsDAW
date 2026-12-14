/**
 * Audio graph builders shared by live playback (AudioContext) and export
 * (OfflineAudioContext), so what you hear is what you export.
 */
import type { Clip, FxChain, LimiterSettings, Master, Project, Track } from "@/lib/types";
import { envelope, segments } from "@/lib/clipOps";

export const dbToGain = (db: number) => (db <= -80 ? 0 : Math.pow(10, db / 20));

export const LIMITER_URL = "/worklets/limiter.js";
export const LIMITER_LOOKAHEAD_SEC = 0.005; // must match public/worklets/limiter.js

const isLive = (ctx: BaseAudioContext) => !(ctx instanceof OfflineAudioContext);

function setParam(ctx: BaseAudioContext, p: AudioParam, v: number) {
  if (isLive(ctx)) p.setTargetAtTime(v, ctx.currentTime, 0.015);
  else p.value = v;
}

// Deterministic noise so live reverb and exported reverb match exactly.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeImpulse(ctx: BaseAudioContext, decay: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * decay));
  const ir = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const rnd = mulberry32(1234 + c);
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      d[i] = (rnd() * 2 - 1) * Math.exp((-6.9 * t) / decay);
    }
  }
  return ir;
}

export type FxNodes = { input: AudioNode; output: AudioNode; update: (fx: FxChain, bpm: number) => void; dispose: () => void };

/** EQ → compressor → delay → reverb, each switchable without rebuilding. */
export function createFxChain(ctx: BaseAudioContext, fx: FxChain, bpm: number): FxNodes {
  const input = ctx.createGain();

  // EQ: off = all gains at 0 dB (transparent)
  const low = ctx.createBiquadFilter();
  low.type = "lowshelf";
  low.frequency.value = 100;
  const mid = ctx.createBiquadFilter();
  mid.type = "peaking";
  const high = ctx.createBiquadFilter();
  high.type = "highshelf";
  high.frequency.value = 8000;
  input.connect(low).connect(mid).connect(high);

  // Compressor with bypass
  const compIn = ctx.createGain();
  high.connect(compIn);
  const comp = ctx.createDynamicsCompressor();
  const makeup = ctx.createGain();
  const compWet = ctx.createGain();
  const compDry = ctx.createGain();
  const compOut = ctx.createGain();
  compIn.connect(comp).connect(makeup).connect(compWet).connect(compOut);
  compIn.connect(compDry).connect(compOut);

  // Delay: dry always passes; wet path with feedback
  const delay = ctx.createDelay(4);
  const fb = ctx.createGain();
  const delayWet = ctx.createGain();
  const delayOut = ctx.createGain();
  compOut.connect(delayOut);
  compOut.connect(delay);
  delay.connect(fb).connect(delay);
  delay.connect(delayWet).connect(delayOut);

  // Reverb: dry always passes; convolver wet
  const conv = ctx.createConvolver();
  const revWet = ctx.createGain();
  const output = ctx.createGain();
  delayOut.connect(output);
  delayOut.connect(conv).connect(revWet).connect(output);

  let lastDecay = -1;
  const update = (f: FxChain, tempo: number) => {
    const eqOn = f.eq.on;
    setParam(ctx, low.gain, eqOn ? f.eq.lowGain : 0);
    setParam(ctx, mid.gain, eqOn ? f.eq.midGain : 0);
    setParam(ctx, mid.frequency, f.eq.midFreq);
    setParam(ctx, mid.Q, f.eq.midQ);
    setParam(ctx, high.gain, eqOn ? f.eq.highGain : 0);

    comp.threshold.value = f.comp.threshold;
    comp.ratio.value = f.comp.ratio;
    comp.attack.value = f.comp.attack;
    comp.release.value = f.comp.release;
    comp.knee.value = f.comp.knee;
    setParam(ctx, makeup.gain, dbToGain(f.comp.makeup));
    setParam(ctx, compWet.gain, f.comp.on ? 1 : 0);
    setParam(ctx, compDry.gain, f.comp.on ? 0 : 1);

    const dt = Math.min(4, Math.max(0.01, (f.delay.beats * 60) / tempo));
    setParam(ctx, delay.delayTime, dt);
    setParam(ctx, fb.gain, f.delay.on ? Math.min(0.95, f.delay.feedback) : 0);
    setParam(ctx, delayWet.gain, f.delay.on ? f.delay.mix : 0);

    if (f.reverb.on && f.reverb.decay !== lastDecay) {
      conv.buffer = makeImpulse(ctx, f.reverb.decay);
      lastDecay = f.reverb.decay;
    }
    setParam(ctx, revWet.gain, f.reverb.on ? f.reverb.mix : 0);
  };
  update(fx, bpm);

  const nodes: AudioNode[] = [input, low, mid, high, compIn, comp, makeup, compWet, compDry, compOut, delay, fb, delayWet, delayOut, conv, revWet, output];
  return { input, output, update, dispose: () => nodes.forEach((n) => n.disconnect()) };
}

export const trackGainDb = (t: Track, anySolo: boolean) => (t.mute || (anySolo && !t.solo) ? -Infinity : t.volume);

export type TrackChannel = {
  input: GainNode; // clips connect here
  output: AudioNode;
  update: (t: Track, anySolo: boolean, bpm: number) => void;
  dispose: () => void;
};

export function createTrackChannel(ctx: BaseAudioContext, t: Track, anySolo: boolean, bpm: number): TrackChannel {
  const input = ctx.createGain();
  const fx = createFxChain(ctx, t.fx, bpm);
  const vol = ctx.createGain();
  const pan = ctx.createStereoPanner();
  input.connect(fx.input);
  fx.output.connect(vol).connect(pan);
  const update = (tr: Track, solo: boolean, tempo: number) => {
    fx.update(tr.fx, tempo);
    setParam(ctx, vol.gain, dbToGain(trackGainDb(tr, solo)));
    setParam(ctx, pan.pan, tr.pan);
  };
  update(t, anySolo, bpm);
  return {
    input,
    output: pan,
    update,
    dispose: () => {
      fx.dispose();
      [input, vol, pan].forEach((n) => n.disconnect());
    },
  };
}

export type MasterChannel = {
  input: GainNode;
  output: AudioNode;
  analyser: AnalyserNode | null;
  update: (m: Master, bpm: number) => void;
};

function updateLimiter(ctx: BaseAudioContext, node: AudioWorkletNode, l: LimiterSettings) {
  const p = node.parameters;
  p.get("ceiling")!.value = l.ceiling;
  p.get("release")!.value = l.release;
  p.get("enabled")!.value = l.on ? 1 : 0;
}

/** Requires the limiter worklet module to be loaded on ctx. */
export function createMaster(ctx: BaseAudioContext, m: Master, bpm: number, withAnalyser: boolean): MasterChannel {
  const input = ctx.createGain();
  const fx = createFxChain(ctx, m.fx, bpm);
  const vol = ctx.createGain();
  const limiter = new AudioWorkletNode(ctx, "kit-limiter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  input.connect(fx.input);
  fx.output.connect(vol).connect(limiter);
  let analyser: AnalyserNode | null = null;
  if (withAnalyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    limiter.connect(analyser);
  }
  const update = (mm: Master, tempo: number) => {
    fx.update(mm.fx, tempo);
    setParam(ctx, vol.gain, dbToGain(mm.volume));
    updateLimiter(ctx, limiter, mm.limiter);
  };
  update(m, bpm);
  return { input, output: limiter, analyser, update };
}

/**
 * Schedule clips onto channel inputs.
 * timelineFrom: timeline position that maps to ctx time `when`.
 */
export function scheduleClips(
  ctx: BaseAudioContext,
  clips: Clip[],
  bufferFor: (c: Clip) => AudioBuffer | undefined,
  inputs: Map<string, AudioNode>,
  timelineFrom: number,
  when: number,
): AudioScheduledSourceNode[] {
  const sources: AudioScheduledSourceNode[] = [];
  const toCtx = (t: number) => when + (t - timelineFrom);

  for (const c of clips) {
    const buf = bufferFor(c); // time axis: source seconds / c.rate
    const dest = inputs.get(c.trackId);
    if (!buf || !dest) continue;
    if (c.start + c.duration <= timelineFrom) continue;

    const g = ctx.createGain();
    g.connect(dest);
    const clipGain = dbToGain(c.gain);
    const tau0 = Math.max(0, timelineFrom - c.start);
    g.gain.setValueAtTime(envelope(c, tau0) * clipGain, toCtx(c.start + tau0));
    // Breakpoints through the fades (equal-power curves, piecewise linear)
    const pts: number[] = [];
    const STEPS = 32;
    if (c.fadeIn > 0) for (let i = 1; i <= STEPS; i++) pts.push((c.fadeIn * i) / STEPS);
    if (c.fadeOut > 0) for (let i = 0; i <= STEPS; i++) pts.push(c.duration - c.fadeOut + (c.fadeOut * i) / STEPS);
    for (const tau of pts) {
      if (tau <= tau0) continue;
      g.gain.linearRampToValueAtTime(envelope(c, Math.min(tau, c.duration)) * clipGain, toCtx(c.start + tau));
    }

    for (const s of segments(c)) {
      const segEnd = s.at + s.dur;
      if (segEnd <= timelineFrom) continue;
      const cut = Math.max(0, timelineFrom - s.at);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(g);
      const offset = s.src / c.rate + cut;
      const dur = Math.min(s.dur - cut, buf.duration - offset);
      if (dur <= 0) continue;
      src.start(toCtx(s.at + cut), offset, dur);
      sources.push(src);
    }
  }
  return sources;
}

export const anySolo = (p: Project) => p.tracks.some((t) => t.solo);

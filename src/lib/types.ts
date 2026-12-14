export type EqSettings = {
  on: boolean;
  lowGain: number; // dB, low shelf at 100 Hz
  midFreq: number; // Hz
  midGain: number; // dB
  midQ: number;
  highGain: number; // dB, high shelf at 8 kHz
};

export type CompSettings = {
  on: boolean;
  threshold: number; // dB
  ratio: number;
  attack: number; // seconds
  release: number; // seconds
  knee: number; // dB
  makeup: number; // dB
};

export type DelaySettings = {
  on: boolean;
  beats: number; // delay time in beats (tempo-synced)
  feedback: number; // 0..0.95
  mix: number; // 0..1 wet level
};

export type ReverbSettings = {
  on: boolean;
  decay: number; // seconds to -60 dB
  mix: number; // 0..1 wet level
};

export type LimiterSettings = {
  on: boolean;
  ceiling: number; // dBFS
  release: number; // ms
};

export type FxChain = {
  eq: EqSettings;
  comp: CompSettings;
  delay: DelaySettings;
  reverb: ReverbSettings;
};

export type Track = {
  id: string;
  name: string;
  color: string;
  volume: number; // dB
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  fx: FxChain;
};

/**
 * A clip plays the source region [offset, offset + length) of an asset.
 * offset, length and phase are SOURCE seconds; start, duration and fades are TIMELINE seconds.
 * Non-looping: duration === length / rate and phase === 0.
 * Looping: the region repeats to fill `duration`; `phase` is where in the
 * region playback starts at the clip's left edge.
 */
export type Clip = {
  id: string;
  trackId: string;
  assetId: string;
  name: string;
  start: number; // timeline seconds; 0 = bar 1
  offset: number; // seconds into the source
  length: number; // seconds of source region
  duration: number; // seconds on the timeline
  loop: boolean;
  phase: number; // seconds into the region at the clip's left edge
  fadeIn: number; // seconds (timeline)
  fadeOut: number; // seconds (timeline)
  gain: number; // dB

  // ---- Tempo and key (phase 2) ----
  /** Manual override of the clip's own tempo; null = use the asset's detected tempo. */
  sourceBpm: number | null;
  /** Manual override of the clip's own key ("D minor"); null = use detected key. */
  sourceKey: string | null;
  /** Follow project tempo (time-stretch). */
  warp: boolean;
  /** Follow project key (pitch-shift). */
  keyLock: boolean;
  /** Extra manual transpose, semitones. */
  transpose: number;
  /** Derived, kept in sync by normalizeProject: playback speed (timeline = source / rate). */
  rate: number;
  /** Derived: total pitch shift in semitones. */
  pitch: number;
};

export type Analysis = {
  bpm: number | null;
  bpmConfidence: number; // essentia RhythmExtractor2013 confidence, 0..~5.3
  key: string | null; // "D minor"
  keyStrength: number; // 0..1
};

export type Asset = {
  id: string;
  name: string;
  fileName: string;
  mime: string;
  duration: number; // seconds
  channels: number;
  /** Detected tempo/key. Missing = not analysed yet. */
  analysis?: Analysis;
};

export type Master = {
  volume: number; // dB
  fx: FxChain;
  limiter: LimiterSettings;
};

export type Project = {
  id: string;
  name: string;
  bpm: number;
  beatsPerBar: number;
  key: string;
  tracks: Track[];
  clips: Clip[];
  assets: Record<string, Asset>;
  master: Master;
  createdAt: number;
  updatedAt: number;
  /** ElevenLabs jobs started from this project whose results haven't been placed yet (phase 4). */
  jobs?: PendingJob[];
};

/** A server-side ElevenLabs job, as the project remembers it until its result lands. */
export type PendingJob = {
  id: string;
  kind: "split" | "generate";
  label: string;
  /** split: the clip whose audio is being split (stems line up with it). */
  clipId?: string;
  trackId?: string;
  /** generate: where the new clip goes (timeline seconds). */
  at?: number;
  startedAt: number;
};

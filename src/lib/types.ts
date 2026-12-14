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
 * Non-looping: duration === length and phase === 0.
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
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  gain: number; // dB
};

export type Asset = {
  id: string;
  name: string;
  fileName: string;
  mime: string;
  duration: number; // seconds
  channels: number;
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
};

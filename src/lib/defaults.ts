import type { FxChain, Master, Project, Track } from "./types";

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

export const defaultFx = (): FxChain => ({
  eq: { on: false, lowGain: 0, midFreq: 1000, midGain: 0, midQ: 1, highGain: 0 },
  comp: { on: false, threshold: -18, ratio: 3, attack: 0.01, release: 0.2, knee: 6, makeup: 0 },
  delay: { on: false, beats: 0.75, feedback: 0.35, mix: 0.25 },
  reverb: { on: false, decay: 2, mix: 0.2 },
});

export const defaultMaster = (): Master => ({
  volume: 0,
  fx: defaultFx(),
  limiter: { on: true, ceiling: -1, release: 80 },
});

const COLORS = ["#e8a33d", "#5fb3d9", "#8fd16a", "#e0677a", "#b48ee8", "#e8d35f", "#5fd9b8", "#e88a5f"];

export const newTrack = (name: string, index: number): Track => ({
  id: uid(),
  name,
  color: COLORS[index % COLORS.length],
  volume: 0,
  pan: 0,
  mute: false,
  solo: false,
  fx: defaultFx(),
});

export const newProject = (name = "Untitled"): Project => {
  const now = Date.now();
  return {
    id: uid(),
    name,
    bpm: 120,
    beatsPerBar: 4,
    key: "",
    tracks: [],
    clips: [],
    assets: {},
    master: defaultMaster(),
    createdAt: now,
    updatedAt: now,
  };
};

export const KEYS = [
  "",
  ...["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].flatMap((n) => [`${n} major`, `${n} minor`]),
];

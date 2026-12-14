import { describe, expect, it } from "vitest";
import type { Clip } from "@/lib/types";
import { crossfadeOverlaps, envelope, segments, setLoop, sourceAt, splitClip, trimLeft, trimRight, formatBars, snap, keyShift, normalizeProject, setProjectTempo, effectiveSourceBpm, tidyBpm, foldBpm } from "@/lib/clipOps";
import { newProject } from "@/lib/defaults";

const base = (o: Partial<Clip> = {}): Clip => ({
  id: "a", trackId: "t", assetId: "x", name: "c", start: 2, offset: 1, length: 4, duration: 4,
  loop: false, phase: 0, fadeIn: 0, fadeOut: 0, gain: 0,
  sourceBpm: null, sourceKey: null, warp: false, keyLock: false, transpose: 0, rate: 1, pitch: 0, ...o,
});

describe("split", () => {
  it("splits a plain clip into contiguous source regions", () => {
    const [a, b] = splitClip(base(), 3, "b")!;
    expect(a).toMatchObject({ start: 2, offset: 1, duration: 1, length: 1 });
    expect(b).toMatchObject({ id: "b", start: 3, offset: 2, duration: 3, length: 3 });
  });
  it("refuses to split outside the clip", () => {
    expect(splitClip(base(), 2, "b")).toBeNull();
    expect(splitClip(base(), 7, "b")).toBeNull();
  });
  it("keeps loop phase continuous across a split", () => {
    const c = base({ loop: true, length: 1, duration: 4 });
    const [a, b] = splitClip(c, 3.5, "b")!;
    expect(a.duration).toBeCloseTo(1.5);
    expect(sourceAt(b, 0)).toBeCloseTo(sourceAt(c, 1.5));
  });
});

describe("trim", () => {
  it("left trim moves start and offset together", () => {
    const c = trimLeft(base(), 2.5);
    expect(c).toMatchObject({ start: 2.5, offset: 1.5, duration: 3.5 });
  });
  it("left trim cannot reveal audio before the file start", () => {
    expect(trimLeft(base(), 0).offset).toBe(0);
  });
  it("right trim is bounded by the asset", () => {
    expect(trimRight(base(), 100, 6).duration).toBe(5);
  });
  it("right edge of a loop extends duration, not length", () => {
    const c = trimRight(base({ loop: true }), 12, 6);
    expect(c).toMatchObject({ duration: 10, length: 4 });
  });
});

describe("loop", () => {
  it("segments tile the clip", () => {
    const segs = segments(base({ loop: true, length: 1.5, duration: 4, phase: 0.5 }));
    expect(segs.map((s) => s.dur)).toEqual([1, 1.5, 1.5]);
    expect(segs[0].src).toBeCloseTo(1.5);
    expect(segs.reduce((n, s) => n + s.dur, 0)).toBeCloseTo(4);
  });
  it("turning loop off keeps what plays at the left edge", () => {
    const c = setLoop(base({ loop: true, length: 2, duration: 8, phase: 0.5 }), false);
    expect(c).toMatchObject({ loop: false, offset: 1.5, duration: 1.5 });
  });
});

describe("fades", () => {
  it("equal-power envelope", () => {
    const c = base({ fadeIn: 1, fadeOut: 1 });
    expect(envelope(c, 0)).toBe(0);
    expect(envelope(c, 0.5)).toBeCloseTo(Math.SQRT1_2);
    expect(envelope(c, 2)).toBe(1);
    expect(envelope(c, 4)).toBeCloseTo(0);
  });
  it("crossfade sets both fades to the overlap", () => {
    const clips = [base({ id: "a", start: 0, duration: 4, length: 4 }), base({ id: "b", start: 3, duration: 4, length: 4 })];
    expect(crossfadeOverlaps(clips, "b")).toBe(1);
    expect(clips[0].fadeOut).toBeCloseTo(1);
    expect(clips[1].fadeIn).toBeCloseTo(1);
  });
});

describe("grid", () => {
  it("formats bars", () => {
    expect(formatBars(0, 120, 4)).toBe("1.1.1");
    expect(formatBars(2, 120, 4)).toBe("2.1.1");
    expect(formatBars(0.625, 120, 4)).toBe("1.2.2");
  });
  it("snaps", () => {
    expect(snap(0.74, 0.5)).toBe(0.5);
    expect(snap(-1, 0.5)).toBe(0);
  });
});

describe("rate (time-stretch)", () => {
  it("a 2x clip covers half the timeline and reads source twice as fast", () => {
    const c = base({ rate: 2, length: 4, duration: 2 });
    expect(sourceAt(c, 1)).toBeCloseTo(3);
    const [a, b] = splitClip(c, 3, "b")!;
    expect(a).toMatchObject({ duration: 1, length: 2 });
    expect(b).toMatchObject({ start: 3, offset: 3, length: 2, duration: 1 });
  });
  it("trim is bounded by the asset in source time", () => {
    expect(trimRight(base({ rate: 2, length: 4, duration: 2 }), 100, 6).duration).toBeCloseTo(2.5);
  });
  it("loop segments are region length / rate on the timeline", () => {
    const segs = segments(base({ loop: true, rate: 2, length: 2, duration: 3 }));
    expect(segs.map((s) => s.dur)).toEqual([1, 1, 1]);
  });
});

describe("key", () => {
  it("shifts by the nearest interval", () => {
    expect(keyShift("D minor", "E minor")).toBe(2);
    expect(keyShift("C major", "A major")).toBe(-3);
    expect(keyShift("C major", "F# major")).toBe(6);
  });
  it("treats relative major/minor as the same key", () => {
    expect(keyShift("A minor", "C major")).toBe(0);
    expect(keyShift("D minor", "G major")).toBe(2); // F major → G major
  });
  it("is 0 when either key is unknown", () => {
    expect(keyShift(null, "C major")).toBe(0);
  });
});

describe("normalize and tempo", () => {
  const proj = () => {
    const p = newProject();
    p.bpm = 120;
    p.key = "E minor";
    p.assets = { x: { id: "x", name: "x", fileName: "x.wav", mime: "audio/wav", duration: 10, channels: 2, analysis: { bpm: 100, bpmConfidence: 4, key: "D minor", keyStrength: 0.8 } } };
    p.clips = [base({ start: 4, offset: 0, length: 8, duration: 8 })];
    return p;
  };
  it("warp stretches to project tempo and rescales the clip", () => {
    const p = proj();
    p.clips[0].warp = true;
    normalizeProject(p);
    expect(p.clips[0].rate).toBeCloseTo(1.2);
    expect(p.clips[0].duration).toBeCloseTo(8 / 1.2);
  });
  it("keyLock shifts to project key, plus manual transpose", () => {
    const p = proj();
    p.clips[0].keyLock = true;
    p.clips[0].transpose = -12;
    normalizeProject(p);
    expect(p.clips[0].pitch).toBe(2 - 12);
  });
  it("manual tempo override wins over detection", () => {
    const p = proj();
    p.clips[0].warp = true;
    p.clips[0].sourceBpm = 60;
    normalizeProject(p);
    expect(p.clips[0].rate).toBeCloseTo(2);
  });
  it("uses detected tempo unless overridden", () => {
    const p = proj();
    expect(effectiveSourceBpm(p.clips[0], p)).toBe(100);
    p.clips[0].sourceBpm = 90;
    expect(effectiveSourceBpm(p.clips[0], p)).toBe(90);
  });
  it("folds half/double-time detections into 70–180", () => {
    expect(foldBpm(62)).toBe(124);
    expect(foldBpm(190)).toBe(95);
    expect(foldBpm(128)).toBe(128);
  });
  it("tempo change keeps clips on their bar", () => {
    const p = proj();
    p.clips[0].warp = true;
    normalizeProject(p);
    setProjectTempo(p, 60);
    expect(p.clips[0].start).toBeCloseTo(8); // bar 3 at 120 → bar 3 at 60
    expect(p.clips[0].rate).toBeCloseTo(0.6);
    expect(p.clips[0].duration).toBeCloseTo(8 / 0.6);
  });
  it("tidies detected tempos", () => {
    expect(tidyBpm(127.9)).toBe(128);
    expect(tidyBpm(97.47)).toBe(97.5);
  });
});

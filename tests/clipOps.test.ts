import { describe, expect, it } from "vitest";
import type { Clip } from "@/lib/types";
import { crossfadeOverlaps, envelope, segments, setLoop, sourceAt, splitClip, trimLeft, trimRight, formatBars, snap } from "@/lib/clipOps";

const base = (o: Partial<Clip> = {}): Clip => ({
  id: "a", trackId: "t", assetId: "x", name: "c", start: 2, offset: 1, length: 4, duration: 4,
  loop: false, phase: 0, fadeIn: 0, fadeOut: 0, gain: 0, ...o,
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

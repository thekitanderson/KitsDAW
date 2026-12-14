import { describe, expect, it } from "vitest";
import { encodeWav } from "@/audio/wav";
import { parseAiff, isAiff } from "@/audio/aiff";

function writeExtended(v: DataView, o: number, x: number) {
  const exp = Math.floor(Math.log2(x));
  v.setUint16(o, exp + 16383);
  const mant = x / 2 ** exp; // 1..2
  const hi = Math.floor(mant * 2 ** 31);
  v.setUint32(o + 2, hi);
  v.setUint32(o + 6, 0);
}

/** Build a 16-bit big-endian stereo AIFF. */
export function makeAiff(samples: number[][], sr: number): ArrayBuffer {
  const nch = samples.length, frames = samples[0].length;
  const data = frames * nch * 2;
  const buf = new ArrayBuffer(12 + 26 + 16 + data);
  const v = new DataView(buf);
  const s = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, "FORM"); v.setUint32(4, buf.byteLength - 8); s(8, "AIFF");
  s(12, "COMM"); v.setUint32(16, 18); v.setUint16(20, nch); v.setUint32(22, frames); v.setUint16(26, 16); writeExtended(v, 28, sr);
  s(38, "SSND"); v.setUint32(42, 8 + data); v.setUint32(46, 0); v.setUint32(50, 0);
  let o = 54;
  for (let i = 0; i < frames; i++) for (let c = 0; c < nch; c++) { v.setInt16(o, Math.round(samples[c][i] * 32767)); o += 2; }
  return buf;
}

describe("AIFF", () => {
  it("parses 16-bit stereo and sample rate", () => {
    const a = makeAiff([[0, 0.5, -0.5], [0.25, -0.25, 1]], 44100);
    expect(isAiff(a)).toBe(true);
    const p = parseAiff(a);
    expect(p.sampleRate).toBe(44100);
    expect(p.channels.length).toBe(2);
    expect(p.channels[0][1]).toBeCloseTo(0.5, 3);
    expect(p.channels[1][2]).toBeCloseTo(1, 3);
  });
});

describe("WAV", () => {
  it("writes a valid 24-bit header and samples", () => {
    const buf = encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5, 0, 0])], 48000, 24);
    const v = new DataView(buf);
    expect(String.fromCharCode(...new Uint8Array(buf, 0, 4))).toBe("RIFF");
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint16(34, true)).toBe(24);
    expect(v.getUint32(40, true)).toBe(3 * 2 * 3);
    // frame 1, left = +1.0 → 0x7fffff
    const o = 44 + 6;
    expect(v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16)).toBe(0x7fffff);
  });
  it("writes 32-bit float", () => {
    const buf = encodeWav([new Float32Array([0.25])], 44100, 32);
    const v = new DataView(buf);
    expect(v.getUint16(20, true)).toBe(3);
    expect(v.getFloat32(44, true)).toBe(0.25);
  });
});

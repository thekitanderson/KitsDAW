/**
 * Minimal AIFF / AIFF-C reader. Chrome's decoder doesn't handle AIFF.
 * Supports uncompressed PCM (8/16/24/32-bit big-endian), AIFF-C "NONE",
 * "sowt" (little-endian PCM), and "fl32"/"FL32" (32-bit float).
 */
export type PcmData = { sampleRate: number; channels: Float32Array<ArrayBuffer>[] };

function readExtended(v: DataView, o: number): number {
  // 80-bit IEEE 754 extended precision
  const exp = v.getUint16(o) & 0x7fff;
  const sign = v.getUint16(o) & 0x8000 ? -1 : 1;
  const hi = v.getUint32(o + 2);
  const lo = v.getUint32(o + 6);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  return sign * (hi * 2 ** (exp - 16383 - 31) + lo * 2 ** (exp - 16383 - 63));
}

const fourcc = (v: DataView, o: number) =>
  String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

export function isAiff(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 12) return false;
  const v = new DataView(buf);
  const form = fourcc(v, 8);
  return fourcc(v, 0) === "FORM" && (form === "AIFF" || form === "AIFC");
}

export function parseAiff(buf: ArrayBuffer): PcmData {
  const v = new DataView(buf);
  if (!isAiff(buf)) throw new Error("Not an AIFF file");
  const isAifc = fourcc(v, 8) === "AIFC";

  let numChannels = 0;
  let numFrames = 0;
  let bits = 0;
  let sampleRate = 0;
  let compression = "NONE";
  let dataOffset = -1;

  let o = 12;
  while (o + 8 <= buf.byteLength) {
    const id = fourcc(v, o);
    const size = v.getUint32(o + 4);
    const body = o + 8;
    if (id === "COMM") {
      numChannels = v.getUint16(body);
      numFrames = v.getUint32(body + 2);
      bits = v.getUint16(body + 6);
      sampleRate = readExtended(v, body + 8);
      if (isAifc && size >= 22) compression = fourcc(v, body + 18);
    } else if (id === "SSND") {
      const offset = v.getUint32(body);
      dataOffset = body + 8 + offset;
    }
    o = body + size + (size & 1);
  }
  if (!numChannels || !sampleRate || dataOffset < 0) throw new Error("AIFF file is missing COMM or SSND");

  const comp = compression.toLowerCase();
  const isFloat = comp === "fl32";
  const little = comp === "sowt";
  if (!(comp === "none" || little || isFloat)) {
    throw new Error(`Compressed AIFF-C (${compression}) isn't supported. Convert to WAV.`);
  }
  if (isFloat) bits = 32;
  const bytes = Math.ceil(bits / 8);
  const available = Math.floor((buf.byteLength - dataOffset) / (bytes * numChannels));
  const frames = Math.min(numFrames, available);
  const channels = Array.from({ length: numChannels }, () => new Float32Array(frames));

  let p = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      let s: number;
      if (isFloat) s = v.getFloat32(p, little);
      else if (bytes === 1) s = v.getInt8(p) / 128;
      else if (bytes === 2) s = v.getInt16(p, little) / 32768;
      else if (bytes === 3) {
        const b0 = v.getUint8(p), b1 = v.getUint8(p + 1), b2 = v.getUint8(p + 2);
        let x = little ? b0 | (b1 << 8) | (b2 << 16) : (b0 << 16) | (b1 << 8) | b2;
        if (x & 0x800000) x -= 0x1000000;
        s = x / 8388608;
      } else s = v.getInt32(p, little) / 2147483648;
      channels[c][i] = s;
      p += bytes;
    }
  }
  return { sampleRate, channels };
}

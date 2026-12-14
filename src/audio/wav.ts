export type BitDepth = 16 | 24 | 32;

/**
 * Encode planar float channels as a WAV file.
 * 16/24 = integer PCM (TPDF dither on 16-bit), 32 = IEEE float.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number, bitDepth: BitDepth): ArrayBuffer {
  const nch = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytes = bitDepth / 8;
  const isFloat = bitDepth === 32;
  const dataSize = frames * nch * bytes;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, isFloat ? 3 : 1, true);
  v.setUint16(22, nch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nch * bytes, true);
  v.setUint16(32, nch * bytes, true);
  v.setUint16(34, bitDepth, true);
  str(36, "data");
  v.setUint32(40, dataSize, true);

  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const s = channels[c][i];
      if (isFloat) {
        v.setFloat32(o, s, true);
      } else if (bitDepth === 24) {
        const x = Math.max(-8388608, Math.min(8388607, Math.round(s * 8388607)));
        v.setUint8(o, x & 0xff);
        v.setUint8(o + 1, (x >> 8) & 0xff);
        v.setUint8(o + 2, (x >> 16) & 0xff);
      } else {
        const dither = (Math.random() - Math.random()) / 32768;
        const x = Math.max(-32768, Math.min(32767, Math.round((s + dither) * 32767)));
        v.setInt16(o, x, true);
      }
      o += bytes;
    }
  }
  return buf;
}

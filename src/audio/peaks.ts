/** Min/max waveform summaries at two resolutions, merged across channels. */
export type Peaks = { levels: { bin: number; data: Float32Array }[] }; // data = [min0,max0,min1,max1,...]

const BINS = [256, 4096];

export function computePeaks(buffer: AudioBuffer): Peaks {
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const n = buffer.length;
  const fine = BINS[0];
  const count = Math.ceil(n / fine);
  const data = new Float32Array(count * 2);
  for (let b = 0; b < count; b++) {
    let lo = 0, hi = 0;
    const end = Math.min(n, (b + 1) * fine);
    for (const ch of chans) {
      for (let i = b * fine; i < end; i++) {
        const s = ch[i];
        if (s < lo) lo = s;
        if (s > hi) hi = s;
      }
    }
    data[b * 2] = lo;
    data[b * 2 + 1] = hi;
  }
  const levels = [{ bin: fine, data }];
  for (const bin of BINS.slice(1)) {
    const k = bin / fine;
    const c2 = Math.ceil(count / k);
    const d2 = new Float32Array(c2 * 2);
    for (let b = 0; b < c2; b++) {
      let lo = 0, hi = 0;
      for (let j = b * k; j < Math.min(count, (b + 1) * k); j++) {
        if (data[j * 2] < lo) lo = data[j * 2];
        if (data[j * 2 + 1] > hi) hi = data[j * 2 + 1];
      }
      d2[b * 2] = lo;
      d2[b * 2 + 1] = hi;
    }
    levels.push({ bin, data: d2 });
  }
  return { levels };
}

/** Min/max of the source between sample indices [a, b). */
export function rangeMinMax(buffer: AudioBuffer, peaks: Peaks, a: number, b: number): [number, number] {
  const span = b - a;
  let level: { bin: number; data: Float32Array } | null = null;
  for (const l of peaks.levels) if (l.bin <= span) level = l;
  let lo = 0, hi = 0;
  if (!level) {
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = buffer.getChannelData(c);
      const end = Math.min(ch.length, Math.max(b, a + 1));
      for (let i = Math.max(0, a); i < end; i++) {
        if (ch[i] < lo) lo = ch[i];
        if (ch[i] > hi) hi = ch[i];
      }
    }
    return [lo, hi];
  }
  const d = level.data;
  const last = d.length / 2;
  const i0 = Math.max(0, Math.floor(a / level.bin));
  const i1 = Math.min(last, Math.max(i0 + 1, Math.ceil(b / level.bin)));
  for (let i = i0; i < i1; i++) {
    if (d[i * 2] < lo) lo = d[i * 2];
    if (d[i * 2 + 1] > hi) hi = d[i * 2 + 1];
  }
  return [lo, hi];
}

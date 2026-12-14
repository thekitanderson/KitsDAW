// Tempo and key detection with Essentia.js (AGPL-3.0), in a module worker.
// Input: mono Float32Array at 44.1 kHz. Output: raw bpm/key estimates.
import { EssentiaWASM } from "/vendor/essentia/essentia-wasm.es.js";
import Essentia from "/vendor/essentia/essentia.js-core.es.js";

const essentia = new Essentia(EssentiaWASM);

// RhythmExtractor2013's bpm is quantised; a line fit through its beat ticks is
// more precise when the two disagree noticeably (tested on synthetic tracks).
function refineBpm(ticks, bpm0) {
  if (!bpm0 || ticks.length < 8) return bpm0;
  const period0 = 60 / bpm0;
  const idx = ticks.map((x) => Math.round((x - ticks[0]) / period0));
  const n = ticks.length;
  const mx = idx.reduce((a, b) => a + b, 0) / n;
  const my = ticks.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (idx[i] - mx) * (ticks[i] - my);
    den += (idx[i] - mx) ** 2;
  }
  if (!den || !num) return bpm0;
  const fitted = 60 / (num / den);
  return Math.abs(fitted - bpm0) > 0.3 && Math.abs(fitted - bpm0) < 5 ? fitted : bpm0;
}

self.onmessage = (e) => {
  const { id, samples } = e.data;
  let vec;
  try {
    vec = essentia.arrayToVector(samples);
    let bpm = null;
    let bpmConfidence = 0;
    try {
      const r = essentia.RhythmExtractor2013(vec, 208, "multifeature", 40);
      const ticks = Array.from(essentia.vectorToArray(r.ticks));
      const b = refineBpm(ticks, r.bpm);
      if (Number.isFinite(b) && b >= 40 && b <= 250) {
        bpm = b;
        bpmConfidence = r.confidence;
      }
    } catch {}
    let key = null;
    let keyStrength = 0;
    try {
      const k = essentia.KeyExtractor(vec, true, 4096, 4096, 12, 3500, 60, 25, 0.2, "bgate", 44100);
      if (k.key && k.scale) {
        key = `${k.key} ${k.scale}`;
        keyStrength = k.strength;
      }
    } catch {}
    self.postMessage({ id, result: { bpm, bpmConfidence, key, keyStrength } });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message ?? err) });
  } finally {
    try {
      vec?.delete();
    } catch {}
  }
};

/**
 * Tempo/key detection. Audio is downmixed to mono 44.1 kHz on the main thread
 * (OfflineAudioContext, fast), then analysed in a module worker so the UI
 * never blocks. One job at a time.
 */
import type { Analysis } from "@/lib/types";
import { foldBpm, formatKey, parseKey, tidyBpm } from "@/lib/clipOps";

const SR = 44100;
const MAX_SEC = 120; // enough for a stable estimate; long songs are sampled from 10% in

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (a: Analysis) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker("/workers/analyze.mjs", { type: "module" });
  worker.onmessage = (e) => {
    const { id, result, error } = e.data;
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (error) w.reject(new Error(error));
    else w.resolve(result);
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || "Analysis worker failed"));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

async function toMono44k(buf: AudioBuffer): Promise<Float32Array<ArrayBuffer>> {
  const start = buf.duration > 150 ? Math.min(30, buf.duration * 0.1) : 0;
  const dur = Math.min(MAX_SEC, buf.duration - start);
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(dur * SR)), SR);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(0, start, dur);
  const out = await ctx.startRendering();
  return out.getChannelData(0).slice();
}

function tidy(raw: Analysis): Analysis {
  const k = parseKey(raw.key);
  return {
    bpm: raw.bpm ? tidyBpm(foldBpm(raw.bpm)) : null,
    bpmConfidence: Math.round(raw.bpmConfidence * 100) / 100,
    key: k ? formatKey(k.pc, k.minor) : null,
    keyStrength: Math.round(raw.keyStrength * 100) / 100,
  };
}

let chain: Promise<unknown> = Promise.resolve();

export function analyze(buf: AudioBuffer): Promise<Analysis> {
  const job = chain.then(async () => {
    const samples = await toMono44k(buf);
    const id = nextId++;
    const raw = await new Promise<Analysis>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      getWorker().postMessage({ id, samples }, [samples.buffer]);
    });
    return tidy(raw);
  });
  chain = job.catch(() => {});
  return job;
}

/** Below these, the estimate is shown with a "?" and should be checked by ear. */
export const LOW_BPM_CONFIDENCE = 1.5;
export const LOW_KEY_STRENGTH = 0.5;

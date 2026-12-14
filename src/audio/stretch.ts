/**
 * Offline time-stretch / pitch-shift with Signalsmith Stretch (MIT, WASM).
 * Renders a whole asset at a fixed rate and pitch into a new AudioBuffer,
 * whose time axis is source seconds / rate. Faster than realtime and off the
 * main thread (OfflineAudioContext renders on the audio thread).
 */

// The stretcher eats its first ~100 ms while it ramps up. Feed silence first
// and trim it off; output timing is otherwise exact (tested to within 3 ms).
const PREROLL_SEC = 0.5;
// Flush the stretcher's tail past the end of the input.
const TAIL_SEC = 0.5;

export const variantKey = (assetId: string, rate: number, pitch: number) => `${assetId}|${rate.toFixed(6)}|${pitch.toFixed(3)}`;

export const needsVariant = (rate: number, pitch: number) => Math.abs(rate - 1) > 1e-6 || Math.abs(pitch) > 1e-6;

type StretchFactory = typeof import("signalsmith-stretch").default;
let factory: Promise<StretchFactory> | null = null;
// Served as-is from public/vendor (see scripts/vendor.mjs): bundling breaks its worklet.
const loadStretch = () =>
  (factory ??= import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "/vendor/signalsmith/SignalsmithStretch.mjs" as string).then(
    (m: { default: StretchFactory }) => m.default,
  ));

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
}

export async function renderStretched(buf: AudioBuffer, rate: number, semitones: number): Promise<AudioBuffer> {
  const SignalsmithStretch = await loadStretch();
  const sr = buf.sampleRate;
  const nch = buf.numberOfChannels;
  const pre = Math.round(sr * PREROLL_SEC);
  const outFrames = Math.max(1, Math.ceil(buf.length / rate));
  const trim = Math.round(pre / rate);
  const total = trim + outFrames + Math.round(sr * TAIL_SEC);

  const ctx = new OfflineAudioContext({ numberOfChannels: nch, length: total, sampleRate: sr });
  const node = await withTimeout(SignalsmithStretch(ctx, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [nch] }), 15000, "Stretch engine start");
  const input = Array.from({ length: nch }, (_, c) => {
    const a = new Float32Array(pre + buf.length);
    a.set(buf.getChannelData(c), pre);
    return a;
  });
  await withTimeout(node.addBuffers(input), 15000, "Stretch load");
  node.schedule({ output: 0, input: 0, rate, semitones, active: true });
  node.connect(ctx.destination);
  const rendered = await ctx.startRendering();

  const out = new AudioBuffer({ numberOfChannels: nch, length: outFrames, sampleRate: sr });
  for (let c = 0; c < nch; c++) out.copyToChannel(rendered.getChannelData(c).subarray(trim, trim + outFrames), c);
  return out;
}

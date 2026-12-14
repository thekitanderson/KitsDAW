import type { Clip, Project } from "@/lib/types";
import { useUi } from "@/lib/store";
import { needsVariant, renderStretched, variantKey } from "./stretch";
import { anySolo, createMaster, createTrackChannel, LIMITER_URL, scheduleClips, type MasterChannel, type TrackChannel } from "./graph";
import { computePeaks, type Peaks } from "./peaks";

export const ENGINE_SAMPLE_RATE = 48000;
const KEEP_UNUSED_VARIANTS = 4;

/** Live playback engine. One per page. */
class Engine {
  ctx: AudioContext | null = null;
  master: MasterChannel | null = null;
  channels = new Map<string, TrackChannel>();
  buffers = new Map<string, AudioBuffer>();
  peaks = new Map<string, Peaks>();
  /** Stretched/shifted copies of assets, by variantKey. */
  variants = new Map<string, AudioBuffer>();
  private pendingVariants = new Map<string, Promise<AudioBuffer | null>>();
  private renderChain: Promise<unknown> = Promise.resolve();

  private sources: AudioScheduledSourceNode[] = [];
  private playing = false;
  private ctxStart = 0; // ctx time at which timeline position `posStart` plays
  private posStart = 0;
  private lastClips: unknown = null;
  private lastTrackKeys = "";
  private project: Project | null = null;
  private ready: Promise<void> | null = null;

  init(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.ctx = new AudioContext({ sampleRate: ENGINE_SAMPLE_RATE, latencyHint: "interactive" });
      await this.ctx.audioWorklet.addModule(LIMITER_URL);
    })();
    return this.ready;
  }

  addBuffer(assetId: string, buf: AudioBuffer) {
    this.buffers.set(assetId, buf);
    this.peaks.set(assetId, computePeaks(buf));
  }

  /** Decoded audio held in memory, bytes (originals + stretched copies). */
  memoryBytes(): number {
    let n = 0;
    for (const b of [...this.buffers.values(), ...this.variants.values()]) n += b.length * b.numberOfChannels * 4;
    return n;
  }

  /** The buffer a clip plays from (its time axis is source seconds / clip.rate), or undefined if not ready. */
  bufferFor = (c: Clip): AudioBuffer | undefined => {
    if (!needsVariant(c.rate, c.pitch)) return this.buffers.get(c.assetId);
    return this.variants.get(variantKey(c.assetId, c.rate, c.pitch));
  };

  isReady = (c: Clip) => !!this.bufferFor(c);

  /** Start (or join) the render of a clip's stretched copy. Renders run one at a time. */
  ensureVariant(c: Clip): Promise<AudioBuffer | null> {
    const ready = this.bufferFor(c);
    if (ready) return Promise.resolve(ready);
    const key = variantKey(c.assetId, c.rate, c.pitch);
    const pending = this.pendingVariants.get(key);
    if (pending) return pending;
    const src = this.buffers.get(c.assetId);
    if (!src) return Promise.resolve(null);
    const { rate, pitch } = c;
    const ui = useUi.getState();
    ui.set({ stretching: ui.stretching + 1 });
    const job = this.renderChain.then(async () => {
      try {
        const buf = await renderStretched(src, rate, pitch);
        this.variants.set(key, buf);
        return buf;
      } catch (e) {
        useUi.getState().toast(`Stretch failed: ${(e as Error).message}`, "error");
        return null;
      } finally {
        this.pendingVariants.delete(key);
        const u = useUi.getState();
        u.set({ stretching: Math.max(0, u.stretching - 1), audioVersion: u.audioVersion + 1 });
        // Newly ready audio joins playback without stopping it.
        if (this.playing && this.project) this.reschedule(this.position());
      }
    });
    this.renderChain = job.catch(() => {});
    this.pendingVariants.set(key, job);
    return job;
  }

  /** Every stretched copy the project needs, rendered. For export. */
  async ensureAllVariants(p: Project) {
    await Promise.all(p.clips.map((c) => this.ensureVariant(c)));
  }

  private syncVariants(p: Project) {
    const wanted = new Set<string>();
    for (const c of p.clips) {
      if (!needsVariant(c.rate, c.pitch)) continue;
      wanted.add(variantKey(c.assetId, c.rate, c.pitch));
      void this.ensureVariant(c);
    }
    // Keep the few most recent unused copies so undo/redo doesn't re-render; free the rest.
    const unused = [...this.variants.keys()].filter((k) => !wanted.has(k));
    for (const k of unused.slice(0, Math.max(0, unused.length - KEEP_UNUSED_VARIANTS))) this.variants.delete(k);
  }

  /** Bring the graph in line with the project. Cheap; call on every change. */
  sync(p: Project) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.project = p;
    if (!this.master) {
      this.master = createMaster(ctx, p.master, p.bpm, true);
      this.master.output.connect(ctx.destination);
    }
    this.master.update(p.master, p.bpm);

    const solo = anySolo(p);
    const ids = new Set(p.tracks.map((t) => t.id));
    for (const [id, ch] of this.channels) {
      if (!ids.has(id)) {
        ch.dispose();
        this.channels.delete(id);
      }
    }
    for (const t of p.tracks) {
      let ch = this.channels.get(t.id);
      if (!ch) {
        ch = createTrackChannel(ctx, t, solo, p.bpm);
        ch.output.connect(this.master.input);
        this.channels.set(t.id, ch);
      } else ch.update(t, solo, p.bpm);
    }

    // Clip edits while playing: reschedule from the current position.
    const trackKeys = p.tracks.map((t) => t.id).join(",");
    if (this.playing && (p.clips !== this.lastClips || trackKeys !== this.lastTrackKeys)) {
      this.reschedule(this.position());
    }
    this.lastClips = p.clips;
    this.lastTrackKeys = trackKeys;
    if (p.clips !== this.lastVariantClips) {
      this.lastVariantClips = p.clips;
      this.syncVariants(p);
    }
  }
  private lastVariantClips: unknown = null;

  get isPlaying() {
    return this.playing;
  }

  position(): number {
    if (!this.playing || !this.ctx) return this.posStart;
    return Math.max(0, this.posStart + (this.ctx.currentTime - this.ctxStart));
  }

  async play(from: number) {
    await this.init();
    const ctx = this.ctx!;
    if (ctx.state !== "running") await ctx.resume();
    this.playing = true;
    this.reschedule(from);
  }

  private reschedule(from: number) {
    const ctx = this.ctx;
    if (!ctx || !this.project) return;
    this.stopSources();
    const when = ctx.currentTime + 0.05;
    this.ctxStart = when;
    this.posStart = from;
    const inputs = new Map<string, AudioNode>();
    for (const [id, ch] of this.channels) inputs.set(id, ch.input);
    this.sources = scheduleClips(ctx, this.project.clips, this.bufferFor, inputs, from, when);
  }

  pause(): number {
    const pos = this.position();
    this.playing = false;
    this.posStart = pos;
    this.stopSources();
    return pos;
  }

  seek(t: number) {
    if (this.playing) this.reschedule(t);
    else this.posStart = t;
  }

  private stopSources() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
      s.disconnect();
    }
    this.sources = [];
  }

  /** Current master peak level in dBFS (post-limiter). */
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  meterDb(): [number, number] {
    const a = this.master?.analyser;
    if (!a) return [-Infinity, -Infinity];
    if (!this.meterBuf) this.meterBuf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    let sum = 0;
    for (const s of this.meterBuf) {
      const v = Math.abs(s);
      if (v > peak) peak = v;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / this.meterBuf.length);
    return [20 * Math.log10(peak || 1e-9), 20 * Math.log10(rms || 1e-9)];
  }
}

export const engine = new Engine();

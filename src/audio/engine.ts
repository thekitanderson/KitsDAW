import type { Project } from "@/lib/types";
import { anySolo, createMaster, createTrackChannel, LIMITER_URL, scheduleClips, type MasterChannel, type TrackChannel } from "./graph";
import { computePeaks, type Peaks } from "./peaks";

export const ENGINE_SAMPLE_RATE = 48000;

/** Live playback engine. One per page. */
class Engine {
  ctx: AudioContext | null = null;
  master: MasterChannel | null = null;
  channels = new Map<string, TrackChannel>();
  buffers = new Map<string, AudioBuffer>();
  peaks = new Map<string, Peaks>();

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

  /** Decoded audio held in memory, bytes. */
  memoryBytes(): number {
    let n = 0;
    for (const b of this.buffers.values()) n += b.length * b.numberOfChannels * 4;
    return n;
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
  }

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
    this.sources = scheduleClips(ctx, this.project.clips, this.buffers, inputs, from, when);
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

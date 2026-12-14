"use client";
import * as cloud from "@/storage/cloud";
import * as jobs from "@/lib/jobs";
import { Credits } from "./ElevenCredits";
import type { Draft } from "immer";
import { useProject, useUi } from "@/lib/store";
import type { Clip, FxChain, LimiterSettings, Project } from "@/lib/types";
import { defaultFx, defaultMaster } from "@/lib/defaults";
import { effectiveSourceBpm, effectiveSourceKey, formatBars, formatTime, keyShift } from "@/lib/clipOps";
import { KEYS } from "@/lib/defaults";
import { LOW_BPM_CONFIDENCE, LOW_KEY_STRENGTH } from "@/audio/analysis";
import { useEffect, useState } from "react";
import * as actions from "@/lib/actions";
import { Slider, fmtDb, fmtHz, fmtMs, fmtPct } from "./controls";

const DELAY_BEATS: [number, string][] = [
  [0.25, "1/16"],
  [0.5, "1/8"],
  [0.75, "1/8 dotted"],
  [1, "1/4"],
  [1.5, "1/4 dotted"],
  [2, "1/2"],
  [4, "1 bar (4/4)"],
];

function FxEditor({ fx, onChange, keyPrefix }: { fx: FxChain; onChange: (label: string, fn: (f: Draft<FxChain>) => void, key?: string) => void; keyPrefix: string }) {
  const D = defaultFx();
  const sec = (name: string, on: boolean, toggle: () => void, children: React.ReactNode) => (
    <section className={`fx ${on ? "on" : ""}`}>
      <header>
        <button className={on ? "on" : ""} onClick={toggle}>{on ? "ON" : "OFF"}</button>
        <h4>{name}</h4>
      </header>
      <div className="fx-body">{children}</div>
    </section>
  );
  const s = <K extends keyof FxChain>(k: K, field: keyof FxChain[K], label: string) =>
    (v: number) => onChange(label, (f) => void ((f[k] as Record<string, unknown>)[field as string] = v), `${keyPrefix}:${k}:${String(field)}`);

  return (
    <div className="fx-list">
      {sec("EQ", fx.eq.on, () => onChange(fx.eq.on ? "EQ off" : "EQ on", (f) => void (f.eq.on = !f.eq.on)), (
        <>
          <Slider label="Low (100 Hz)" value={fx.eq.lowGain} min={-18} max={18} step={0.1} def={D.eq.lowGain} format={fmtDb} onChange={s("eq", "lowGain", "EQ low")} />
          <Slider label="Mid freq" value={fx.eq.midFreq} min={80} max={12000} step={1} def={D.eq.midFreq} format={fmtHz} log onChange={s("eq", "midFreq", "EQ mid freq")} />
          <Slider label="Mid gain" value={fx.eq.midGain} min={-18} max={18} step={0.1} def={D.eq.midGain} format={fmtDb} onChange={s("eq", "midGain", "EQ mid gain")} />
          <Slider label="Mid Q" value={fx.eq.midQ} min={0.2} max={10} step={0.01} def={D.eq.midQ} log format={(v) => v.toFixed(2)} onChange={s("eq", "midQ", "EQ mid Q")} />
          <Slider label="High (8 kHz)" value={fx.eq.highGain} min={-18} max={18} step={0.1} def={D.eq.highGain} format={fmtDb} onChange={s("eq", "highGain", "EQ high")} />
        </>
      ))}
      {sec("Compressor", fx.comp.on, () => onChange(fx.comp.on ? "Compressor off" : "Compressor on", (f) => void (f.comp.on = !f.comp.on)), (
        <>
          <Slider label="Threshold" value={fx.comp.threshold} min={-60} max={0} step={0.5} def={D.comp.threshold} format={fmtDb} onChange={s("comp", "threshold", "Comp threshold")} />
          <Slider label="Ratio" value={fx.comp.ratio} min={1} max={20} step={0.1} def={D.comp.ratio} format={(v) => `${v.toFixed(1)}:1`} onChange={s("comp", "ratio", "Comp ratio")} />
          <Slider label="Attack" value={fx.comp.attack} min={0.001} max={0.5} step={0.001} def={D.comp.attack} log format={fmtMs} onChange={s("comp", "attack", "Comp attack")} />
          <Slider label="Release" value={fx.comp.release} min={0.02} max={1} step={0.01} def={D.comp.release} log format={fmtMs} onChange={s("comp", "release", "Comp release")} />
          <Slider label="Knee" value={fx.comp.knee} min={0} max={40} step={0.5} def={D.comp.knee} format={(v) => `${v} dB`} onChange={s("comp", "knee", "Comp knee")} />
          <Slider label="Makeup" value={fx.comp.makeup} min={0} max={24} step={0.1} def={D.comp.makeup} format={fmtDb} onChange={s("comp", "makeup", "Comp makeup")} />
        </>
      ))}
      {sec("Delay", fx.delay.on, () => onChange(fx.delay.on ? "Delay off" : "Delay on", (f) => void (f.delay.on = !f.delay.on)), (
        <>
          <label className="slider">
            <span className="slider-label">Time</span>
            <select value={fx.delay.beats} onChange={(e) => onChange("Delay time", (f) => void (f.delay.beats = Number(e.target.value)))}>
              {DELAY_BEATS.map(([b, l]) => (
                <option key={b} value={b}>{l}</option>
              ))}
            </select>
            <span className="slider-value">synced</span>
          </label>
          <Slider label="Feedback" value={fx.delay.feedback} min={0} max={0.95} step={0.01} def={D.delay.feedback} format={fmtPct} onChange={s("delay", "feedback", "Delay feedback")} />
          <Slider label="Mix" value={fx.delay.mix} min={0} max={1} step={0.01} def={D.delay.mix} format={fmtPct} onChange={s("delay", "mix", "Delay mix")} />
        </>
      ))}
      {sec("Reverb", fx.reverb.on, () => onChange(fx.reverb.on ? "Reverb off" : "Reverb on", (f) => void (f.reverb.on = !f.reverb.on)), (
        <>
          <Slider label="Decay" value={fx.reverb.decay} min={0.2} max={10} step={0.1} def={D.reverb.decay} log format={(v) => `${v.toFixed(1)} s`} onChange={s("reverb", "decay", "Reverb decay")} />
          <Slider label="Mix" value={fx.reverb.mix} min={0} max={1} step={0.01} def={D.reverb.mix} format={fmtPct} onChange={s("reverb", "mix", "Reverb mix")} />
        </>
      ))}
    </div>
  );
}

function LimiterEditor({ l }: { l: LimiterSettings }) {
  const apply = useProject((s) => s.apply);
  const D = defaultMaster().limiter;
  const set = (label: string, fn: (x: Draft<LimiterSettings>) => void, key?: string) => apply(label, (d) => fn(d.master.limiter), key);
  return (
    <section className={`fx ${l.on ? "on" : ""}`}>
      <header>
        <button className={l.on ? "on" : ""} onClick={() => set(l.on ? "Limiter off" : "Limiter on", (x) => void (x.on = !x.on))}>{l.on ? "ON" : "OFF"}</button>
        <h4>Limiter</h4>
      </header>
      <div className="fx-body">
        <Slider label="Ceiling" value={l.ceiling} min={-12} max={0} step={0.1} def={D.ceiling} format={(v) => `${v.toFixed(1)} dBFS`} onChange={(v) => set("Limiter ceiling", (x) => void (x.ceiling = v), "lim:ceil")} />
        <Slider label="Release" value={l.release} min={5} max={1000} step={1} def={D.release} log format={(v) => `${Math.round(v)} ms`} onChange={(v) => set("Limiter release", (x) => void (x.release = v), "lim:rel")} />
      </div>
    </section>
  );
}

function BpmField({ value, placeholder, onCommit }: { value: number | null; placeholder: string; onCommit: (v: number | null) => void }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  useEffect(() => setV(value == null ? "" : String(value)), [value]);
  const commit = () => {
    if (v.trim() === "") return value != null && onCommit(null);
    const n = Number(v);
    if (Number.isFinite(n) && n >= 20 && n <= 400) onCommit(Math.round(n * 100) / 100);
    else setV(value == null ? "" : String(value));
  };
  return (
    <input
      className="num"
      style={{ width: 70 }}
      type="number"
      step={0.01}
      placeholder={placeholder}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function MusicEditor({ c }: { c: Clip }) {
  const p = useProject((s) => s.project)!;
  const analyzing = useUi((s) => s.analyzing.includes(c.assetId));
  const a = p.assets[c.assetId]?.analysis;
  const bpm = effectiveSourceBpm(c, p);
  const key = effectiveSourceKey(c, p);
  const ids = [c.id];
  const detected = analyzing
    ? "detecting…"
    : a
      ? `${a.bpm ?? "—"} BPM${a.bpm && a.bpmConfidence < LOW_BPM_CONFIDENCE ? " (unsure)" : ""} · ${a.key ?? "—"}${a.key && a.keyStrength < LOW_KEY_STRENGTH ? " (unsure)" : ""}`
      : "not analysed";
  return (
    <div className="music">
      <h4>Tempo &amp; key</h4>
      <div className="kv">
        <span>Detected</span>
        <b>{detected}</b>
      </div>
      <label className="slider">
        <span className="slider-label">Clip tempo</span>
        <BpmField value={c.sourceBpm} placeholder={a?.bpm ? String(a.bpm) : "BPM"} onCommit={(v) => actions.updateClipsMusic(ids, { sourceBpm: v }, "Clip tempo")} />
        <span className="slider-value">{c.sourceBpm != null ? "typed" : a?.bpm ? "detected" : ""}</span>
      </label>
      <label className="slider">
        <span className="slider-label">Clip key</span>
        <select value={c.sourceKey ?? ""} onChange={(e) => actions.updateClipsMusic(ids, { sourceKey: e.target.value || null }, "Clip key")}>
          <option value="">{a?.key ? `Detected: ${a.key}` : "Unknown"}</option>
          {KEYS.filter(Boolean).map((k) => (
            <option key={k} value={k}>{k}</option>
          ))}
        </select>
        <span className="slider-value">{c.sourceKey ? "typed" : ""}</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={c.warp} disabled={!bpm} onChange={(e) => actions.updateClipsMusic(ids, { warp: e.target.checked }, e.target.checked ? "Follow tempo" : "Unfollow tempo")} />
        Follow project tempo {c.warp && bpm ? `(${bpm} → ${p.bpm} BPM, ×${c.rate.toFixed(3)})` : !bpm ? "(needs a tempo)" : ""}
      </label>
      {c.warp && bpm && Math.abs(p.bpm / bpm - c.rate) > 1e-6 && <p className="hint warn">Stretch limited to ×0.5–×2; this clip can&apos;t reach {p.bpm} BPM.</p>}
      <label className="check">
        <input type="checkbox" checked={c.keyLock} disabled={!key || !p.key} onChange={(e) => actions.updateClipsMusic(ids, { keyLock: e.target.checked }, e.target.checked ? "Follow key" : "Unfollow key")} />
        Follow project key {c.keyLock && key && p.key ? `(${key} → ${p.key}, ${keyShift(key, p.key) >= 0 ? "+" : ""}${keyShift(key, p.key)} st)` : !p.key ? "(set a project key)" : !key ? "(needs a key)" : ""}
      </label>
      <Slider label="Transpose" value={c.transpose} min={-12} max={12} step={1} def={0} format={(v) => `${v > 0 ? "+" : ""}${v} st`} onChange={(v) => actions.updateClipsMusic(ids, { transpose: Math.round(v) }, "Transpose", `tr:${c.id}`)} />
      <div className="clip-actions">
        <button onClick={() => actions.projectFromClip(c.id)} disabled={!bpm && !key} title="Set project tempo and key to this clip's">Use for project</button>
      </div>
    </div>
  );
}

function ClipEditor({ c }: { c: Clip }) {
  const p = useProject((s) => s.project)!;
  const cursor = useUi((s) => s.cursor);
  const maxFade = c.duration;
  return (
    <div className="clip-editor">
      <h3>
        Clip: <span>{c.name}</span>
      </h3>
      <div className="kv">
        <span>Start</span>
        <b>{formatBars(c.start, p.bpm, p.beatsPerBar)} · {formatTime(c.start)}</b>
        <span>Length</span>
        <b>{formatTime(c.duration)}</b>
      </div>
      <Slider label="Gain" value={c.gain} min={-24} max={12} step={0.1} def={0} format={fmtDb} onChange={(v) => actions.updateClip(c.id, { gain: v }, "Clip gain", `cg:${c.id}`)} />
      <Slider label="Fade in" value={c.fadeIn} min={0} max={Math.max(0.001, maxFade - c.fadeOut)} step={0.001} def={0} format={fmtMs} onChange={(v) => actions.updateClip(c.id, { fadeIn: v }, "Fade in", `fi:${c.id}`)} />
      <Slider label="Fade out" value={c.fadeOut} min={0} max={Math.max(0.001, maxFade - c.fadeIn)} step={0.001} def={0} format={fmtMs} onChange={(v) => actions.updateClip(c.id, { fadeOut: v }, "Fade out", `fo:${c.id}`)} />
      <div className="clip-actions">
        <button className={c.loop ? "on" : ""} onClick={actions.toggleLoopSelection} title="L">⟳ Loop</button>
        <button onClick={actions.splitAtPlayhead} disabled={!(cursor > c.start && cursor < c.start + c.duration)} title="S — split at playhead">Split</button>
        <button onClick={actions.duplicateSelection} title="⌘D">Duplicate</button>
        <button onClick={actions.crossfadeSelection} title="X — crossfade with overlapping clips">Crossfade</button>
        <button className="danger" onClick={actions.deleteSelection} title="Delete">Delete</button>
      </div>
      {c.loop && <p className="hint">Drag the clip&apos;s right edge to repeat the loop.</p>}
      <MusicEditor c={c} />
      <StemSplit c={c} />
    </div>
  );
}

function StemSplit({ c }: { c: Clip }) {
  const signedIn = useUi(() => cloud.signedIn());
  const eleven = useUi((s) => s.eleven);
  const running = useProject((s) => s.project?.jobs?.some((j) => j.kind === "split" && j.clipId === c.id));
  const [variation, setVariation] = useState<"six_stems_v1" | "two_stems_v1">("six_stems_v1");
  return (
    <div className="music">
      <h3>Stems (ElevenLabs)</h3>
      {!signedIn ? (
        <p className="hint">Sign in to split clips into stems.</p>
      ) : eleven && !eleven.configured ? (
        <p className="hint">ElevenLabs isn&apos;t set up (ELEVENLABS_API_KEY).</p>
      ) : (
        <>
          <div className="row">
            <select value={variation} onChange={(e) => setVariation(e.target.value as typeof variation)}>
              <option value="six_stems_v1">6 stems: vocals, drums, bass, guitar, piano, other</option>
              <option value="two_stems_v1">2 stems: vocals + accompaniment</option>
            </select>
            <button disabled={running} onClick={() => void jobs.splitClip(c.id, variation)}>
              {running ? "Splitting…" : "Split to stems"}
            </button>
          </div>
          <p className="hint">Splits this clip&apos;s whole file. Each stem gets a track lined up with this clip; this track is muted.</p>
          <Credits />
        </>
      )}
    </div>
  );
}

export default function Inspector() {
  const p = useProject((s) => s.project)!;
  const apply = useProject((s) => s.apply);
  const fxTarget = useUi((s) => s.fxTarget);
  const selection = useUi((s) => s.selection);
  const clip = selection.length === 1 ? p.clips.find((c) => c.id === selection[0]) : undefined;

  let fxPanel: React.ReactNode = <p className="hint">Select a track or the master to edit its effects.</p>;
  if (fxTarget?.kind === "master") {
    fxPanel = (
      <>
        <h3>Master effects</h3>
        <FxEditor fx={p.master.fx} keyPrefix="master" onChange={(label, fn, key) => apply(`Master ${label}`, (d: Draft<Project>) => fn(d.master.fx), key)} />
        <LimiterEditor l={p.master.limiter} />
      </>
    );
  } else if (fxTarget?.kind === "track") {
    const t = p.tracks.find((x) => x.id === fxTarget.id);
    if (t)
      fxPanel = (
        <>
          <h3>
            Effects: <span style={{ color: t.color }}>{t.name}</span>
          </h3>
          <FxEditor
            fx={t.fx}
            keyPrefix={t.id}
            onChange={(label, fn, key) =>
              apply(`${t.name}: ${label}`, (d: Draft<Project>) => {
                const tr = d.tracks.find((x) => x.id === t.id);
                if (tr) fn(tr.fx);
              }, key)
            }
          />
        </>
      );
  }

  return (
    <aside className="inspector">
      {clip && <ClipEditor c={clip} />}
      {selection.length > 1 && (
        <div className="clip-editor">
          <h3>{selection.length} clips selected</h3>
          <div className="clip-actions">
            <button onClick={actions.toggleLoopSelection}>⟳ Loop</button>
            <button onClick={actions.splitAtPlayhead}>Split</button>
            <button onClick={actions.duplicateSelection}>Duplicate</button>
            <button onClick={actions.crossfadeSelection}>Crossfade</button>
            <button className="danger" onClick={actions.deleteSelection}>Delete</button>
          </div>
          <div className="clip-actions">
            <button onClick={() => actions.matchSelection(true)} title="Follow project tempo and key">Match tempo &amp; key</button>
            <button onClick={() => actions.matchSelection(false)}>Unmatch</button>
          </div>
        </div>
      )}
      {fxPanel}
    </aside>
  );
}

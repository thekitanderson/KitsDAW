"use client";
import type { Draft } from "immer";
import { useProject, useUi } from "@/lib/store";
import type { Project, Track } from "@/lib/types";
import { fmtDb, fmtPan } from "./controls";

function Fader({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="fader" onDoubleClick={() => onChange(0)} title="Double-click for 0 dB">
      <input type="range" min={-60} max={12} step={0.1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function Strip({ t }: { t: Track }) {
  const apply = useProject((s) => s.apply);
  const fxTarget = useUi((s) => s.fxTarget);
  const set = useUi((s) => s.set);
  const active = fxTarget?.kind === "track" && fxTarget.id === t.id;
  const upd = (label: string, fn: (tr: Draft<Track>) => void, key?: string) =>
    apply(label, (d: Draft<Project>) => {
      const tr = d.tracks.find((x) => x.id === t.id);
      if (tr) fn(tr);
    }, key);
  const fxOn = Object.values(t.fx).some((f) => f.on);
  return (
    <div className={`strip ${active ? "active" : ""}`} onPointerDown={() => set({ fxTarget: { kind: "track", id: t.id } })}>
      <div className="strip-name" style={{ borderColor: t.color }} title={t.name}>{t.name}</div>
      <input
        className="pan"
        type="range"
        min={-1}
        max={1}
        step={0.01}
        value={t.pan}
        title="Pan (double-click to center)"
        onDoubleClick={() => upd("Pan", (tr) => void (tr.pan = 0))}
        onChange={(e) => upd("Pan", (tr) => void (tr.pan = Number(e.target.value)), `pan:${t.id}`)}
      />
      <div className="strip-val">{fmtPan(t.pan)}</div>
      <Fader value={t.volume} onChange={(v) => upd("Volume", (tr) => void (tr.volume = v), `vol:${t.id}`)} />
      <div className="strip-val">{fmtDb(t.volume)}</div>
      <div className="strip-buttons">
        <button className={t.mute ? "on mute" : ""} onClick={() => upd(t.mute ? "Unmute" : "Mute", (tr) => void (tr.mute = !tr.mute))}>M</button>
        <button className={t.solo ? "on solo" : ""} onClick={() => upd(t.solo ? "Unsolo" : "Solo", (tr) => void (tr.solo = !tr.solo))}>S</button>
      </div>
      <button className={`fx-btn ${active ? "on" : ""} ${fxOn ? "lit" : ""}`} onClick={() => set({ fxTarget: { kind: "track", id: t.id } })}>FX</button>
    </div>
  );
}

function MasterStrip() {
  const m = useProject((s) => s.project!.master);
  const apply = useProject((s) => s.apply);
  const fxTarget = useUi((s) => s.fxTarget);
  const set = useUi((s) => s.set);
  const active = fxTarget?.kind === "master";
  return (
    <div className={`strip master ${active ? "active" : ""}`} onPointerDown={() => set({ fxTarget: { kind: "master" } })}>
      <div className="strip-name">Master</div>
      <div className="strip-val">{m.limiter.on ? `Limit ${m.limiter.ceiling} dB` : "Limiter off"}</div>
      <Fader value={m.volume} onChange={(v) => apply("Master volume", (d) => void (d.master.volume = v), "vol:master")} />
      <div className="strip-val">{fmtDb(m.volume)}</div>
      <button className={`fx-btn ${active ? "on" : ""}`} onClick={() => set({ fxTarget: { kind: "master" } })}>FX</button>
    </div>
  );
}

export default function Mixer() {
  const tracks = useProject((s) => s.project!.tracks);
  return (
    <div className="mixer">
      <div className="strips">
        {tracks.map((t) => (
          <Strip key={t.id} t={t} />
        ))}
        {!tracks.length && <div className="mixer-empty">No tracks yet.</div>}
      </div>
      <MasterStrip />
    </div>
  );
}

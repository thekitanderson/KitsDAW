"use client";
import { useEffect, useRef, useState } from "react";
import { useProject, useUi, type CloudState } from "@/lib/store";
import { KEYS } from "@/lib/defaults";
import { formatBars, formatTime, type Grid } from "@/lib/clipOps";
import * as actions from "@/lib/actions";
import { engine } from "@/audio/engine";
import { usePlayhead } from "./hooks";
import ProjectsDialog from "./ProjectsDialog";
import ExportDialog from "./ExportDialog";
import GenerateDialog from "./GenerateDialog";
import * as cloud from "@/storage/cloud";

function Clock() {
  const t = usePlayhead();
  const p = useProject((s) => s.project)!;
  return (
    <div className="clock" title="bar.beat.16th / minutes:seconds">
      <span>{formatBars(t, p.bpm, p.beatsPerBar)}</span>
      <small>{formatTime(t)}</small>
    </div>
  );
}

function Meter() {
  const ref = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let hold = -Infinity;
    let holdT = 0;
    const tick = () => {
      const [peak, rms] = engine.meterDb();
      const pct = (db: number) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      if (ref.current) {
        ref.current.style.setProperty("--peak", `${pct(peak)}%`);
        ref.current.style.setProperty("--rms", `${pct(rms)}%`);
      }
      const now = performance.now();
      if (peak > hold || now - holdT > 1500) {
        hold = peak;
        holdT = now;
      }
      if (holdRef.current) {
        holdRef.current.textContent = hold > -60 ? hold.toFixed(1) : "-∞";
        holdRef.current.className = hold > -0.1 ? "hot" : "";
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="meter-wrap" title="Master output (post-limiter), dBFS">
      <div className="meter" ref={ref} />
      <span ref={holdRef}>-∞</span>
    </div>
  );
}

function NumberField({ value, min, max, step, onCommit, width = 52, title }: { value: number; min: number; max: number; step: number; onCommit: (v: number) => void; width?: number; title?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= min && n <= max) onCommit(n);
    else setV(String(value));
  };
  return (
    <input
      className="num"
      style={{ width }}
      type="number"
      title={title}
      min={min}
      max={max}
      step={step}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function Jobs() {
  const analyzing = useUi((s) => s.analyzing.length);
  const stretching = useUi((s) => s.stretching);
  const pending = useProject((s) => s.project?.jobs) ?? [];
  const steps = useUi((s) => s.jobSteps);
  if (!analyzing && !stretching && !pending.length) return null;
  const parts = pending.map((j) => `${j.label}: ${steps[j.id] ?? "waiting"}`);
  if (analyzing) parts.push(`Detecting tempo/key (${analyzing})`);
  if (stretching) parts.push(`Stretching (${stretching})`);
  return <span className="jobs">{parts.join(" · ")}…</span>;
}

function SaveStatus({ saveState }: { saveState: "saved" | "saving" | "error" }) {
  const account = useUi((s) => s.account);
  const cloudState = useUi((s) => s.cloud);
  const uploading = useUi((s) => s.uploading);
  const cloudError = useUi((s) => s.cloudError);
  if (saveState === "error") return <span className="save error">Not saved</span>;
  if (cloudState === "off") {
    return (
      <>
        <span className={`save ${saveState}`} title="Saved in this browser only">{saveState === "saving" ? "Saving…" : "Saved in browser"}</span>
        {account?.configured && !account.user && (
          <a className="button signin" href="/api/auth/login" title="Sign in with Google to save projects and audio to the cloud">
            Sign in
          </a>
        )}
      </>
    );
  }
  const text: Record<Exclude<CloudState, "off">, string> = {
    saved: saveState === "saving" ? "Saving…" : "Saved to cloud",
    saving: uploading ? `Uploading ${uploading} file${uploading > 1 ? "s" : ""}…` : "Saving…",
    offline: "Offline · saved in browser",
    error: `Cloud save failed · retrying${cloudError ? `: ${cloudError}` : ""}`,
    conflict: "Changed elsewhere · choose",
  };
  const cls = cloudState === "error" || cloudState === "conflict" ? "error" : cloudState === "saved" && saveState !== "saving" ? "saved" : "saving";
  return cloudState === "conflict" ? (
    <button className="save error" onClick={() => void actions.resolveConflict()} title="This project was saved on another device after you opened it here">
      {text.conflict}
    </button>
  ) : (
    <span className={`save ${cls}`} title={account?.user ? `Signed in as ${account.user.email}` : undefined}>
      {text[cloudState]}
    </span>
  );
}

export default function TopBar() {
  const p = useProject((s) => s.project)!;
  const apply = useProject((s) => s.apply);
  const canUndo = useProject((s) => s.past.length > 0);
  const canRedo = useProject((s) => s.future.length > 0);
  const undoLabel = useProject((s) => s.past[s.past.length - 1]?.label);
  const redoLabel = useProject((s) => s.future[s.future.length - 1]?.label);
  const { playing, snapOn, grid, pxPerSec, saveState, set } = useUi();
  const fileRef = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<"projects" | "export" | "generate" | null>(null);
  const canCloud = useUi(() => cloud.signedIn());
  const [name, setName] = useState(p.name);
  useEffect(() => setName(p.name), [p.name]);

  return (
    <header className="topbar">
      <div className="group">
        <button onClick={() => setDialog("projects")} title="Projects, backups">☰</button>
        <input
          className="proj-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== p.name && apply("Rename project", (d) => void (d.name = name.trim()))}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <Jobs />
        <SaveStatus saveState={saveState} />
      </div>

      <div className="group">
        <button onClick={() => fileRef.current?.click()} title="Import WAV, MP3, FLAC, AIFF or a ZIP of stems">Import</button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          accept=".wav,.wave,.mp3,.flac,.aif,.aiff,.aifc,.zip,audio/*,application/zip"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void actions.importFiles(files, 0);
          }}
        />
        <button onClick={actions.addTrack}>+ Track</button>
        <button disabled={!canUndo} onClick={() => useProject.getState().undo()} title={`Undo ${undoLabel ?? ""} (⌘Z)`}>↶</button>
        <button disabled={!canRedo} onClick={() => useProject.getState().redo()} title={`Redo ${redoLabel ?? ""} (⇧⌘Z)`}>↷</button>
      </div>

      <div className="group transport">
        <button onClick={actions.stop} title="Stop and return to bar 1 (Home)">■</button>
        <button className={playing ? "on" : ""} onClick={() => void actions.togglePlay()} title="Play / pause (Space)">{playing ? "❚❚" : "▶"}</button>
        <Clock />
      </div>

      <div className="group">
        <label title="Project tempo">
          BPM <NumberField value={p.bpm} min={20} max={300} step={0.01} onCommit={(v) => actions.setTempo(Math.round(v * 100) / 100)} width={64} />
        </label>
        <label title="Beats per bar">
          Sig <NumberField value={p.beatsPerBar} min={1} max={12} step={1} onCommit={(v) => apply("Set time signature", (d) => void (d.beatsPerBar = Math.round(v)))} width={40} />
          /4
        </label>
        <label>
          Key
          <select value={p.key} onChange={(e) => actions.setKey(e.target.value)} title="Project key. Clips set to follow key are pitch-shifted to it.">
            {KEYS.map((k) => (
              <option key={k} value={k}>{k || "—"}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="group">
        <button className={snapOn ? "on" : ""} onClick={() => set({ snapOn: !snapOn })} title="Snap to grid (hold Alt while dragging to bypass)">Snap</button>
        <select value={grid} onChange={(e) => set({ grid: e.target.value as Grid })} title="Grid">
          <option value="bar">Bar</option>
          <option value="1">Beat</option>
          <option value="1/2">1/8</option>
          <option value="1/4">1/16</option>
          <option value="1/8">1/32</option>
        </select>
        <button onClick={() => set({ pxPerSec: Math.max(2, pxPerSec / 1.5) })} title="Zoom out (⌘/Ctrl + wheel)">−</button>
        <button onClick={() => set({ pxPerSec: Math.min(2000, pxPerSec * 1.5) })} title="Zoom in">+</button>
      </div>

      <div className="group right">
        <Meter />
        {canCloud && (
          <button onClick={() => setDialog("generate")} title="Generate a part with ElevenLabs">Generate</button>
        )}
        <button className="primary" onClick={() => setDialog("export")}>Export</button>
      </div>

      {dialog === "projects" && <ProjectsDialog onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog === "generate" && <GenerateDialog onClose={() => setDialog(null)} />}
    </header>
  );
}

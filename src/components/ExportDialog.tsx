"use client";
import { useState } from "react";
import { useProject, useUi } from "@/lib/store";
import { exportLength, exportProject, type ExportOptions } from "@/audio/export";
import { engine } from "@/audio/engine";
import { formatTime } from "@/lib/clipOps";
import type { BitDepth } from "@/audio/wav";

export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const p = useProject((s) => s.project)!;
  const toast = useUi((s) => s.toast);
  const [opts, setOpts] = useState<ExportOptions>({ sampleRate: 48000, bitDepth: 24, tail: 2 });
  const [mix, setMix] = useState(true);
  const [stems, setStems] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const len = exportLength(p, opts);
  const stemCount = p.tracks.filter((t) => !t.mute && p.clips.some((c) => c.trackId === t.id)).length;

  const run = async () => {
    try {
      if (p.clips.some((c) => !engine.isReady(c))) {
        setProgress("Stretching audio…");
        await engine.ensureAllVariants(p);
      }
      const missing = p.clips.filter((c) => !engine.isReady(c)).map((c) => c.name);
      if (missing.length) throw new Error(`audio not ready for ${[...new Set(missing)].join(", ")}`);
      const r = await exportProject(p, engine.bufferFor, opts, { mix, stems }, setProgress);
      if (r.clipped.length) toast(`Clipped above 0 dBFS: ${r.clipped.join(", ")}. Lower the level or export 32-bit float.`, "error");
      else toast("Export done.");
      onClose();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, "error");
      setProgress(null);
    }
  };

  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && !progress && onClose()}>
      <div className="modal">
        <header>
          <h2>Export WAV</h2>
          <button onClick={onClose} disabled={!!progress}>×</button>
        </header>
        {!p.clips.length ? (
          <p className="hint">Nothing to export yet.</p>
        ) : (
          <>
            <div className="form">
              <label>
                <input type="checkbox" checked={mix} onChange={(e) => setMix(e.target.checked)} /> Full mix
              </label>
              <label>
                <input type="checkbox" checked={stems} onChange={(e) => setStems(e.target.checked)} /> Stems ({stemCount} tracks, one ZIP)
              </label>
              <label>
                Sample rate
                <select value={opts.sampleRate} onChange={(e) => setOpts({ ...opts, sampleRate: Number(e.target.value) as 44100 | 48000 })}>
                  <option value={48000}>48 kHz</option>
                  <option value={44100}>44.1 kHz</option>
                </select>
              </label>
              <label>
                Bit depth
                <select value={opts.bitDepth} onChange={(e) => setOpts({ ...opts, bitDepth: Number(e.target.value) as BitDepth })}>
                  <option value={24}>24-bit</option>
                  <option value={32}>32-bit float</option>
                  <option value={16}>16-bit (dithered)</option>
                </select>
              </label>
              <label>
                Tail
                <select value={opts.tail} onChange={(e) => setOpts({ ...opts, tail: Number(e.target.value) })}>
                  {[0, 1, 2, 4, 8].map((s) => (
                    <option key={s} value={s}>{s} s</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">
              Length {formatTime(len)}, from bar 1. Every file starts at bar 1 and has the same length, so stems line up in any DAW. Stems include each
              track&apos;s effects, volume and pan, but not the master bus. Muted tracks are skipped.
            </p>
            <div className="modal-actions">
              <button className="primary" disabled={!!progress || (!mix && !stems)} onClick={run}>
                {progress ?? "Export"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

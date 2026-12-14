"use client";
import { useEffect, useState } from "react";
import { useProject, useUi } from "@/lib/store";
import { formatKey, formatTime, parseKey } from "@/lib/clipOps";
import * as jobs from "@/lib/jobs";
import { Credits } from "./ElevenCredits";

/** Single-part generation: prompt pre-filled with the project's tempo and key. */
export default function GenerateDialog({ onClose }: { onClose: () => void }) {
  const p = useProject((s) => s.project)!;
  const cursor = useUi((s) => s.cursor);
  const eleven = useUi((s) => s.eleven);
  const k = parseKey(p.key);
  const [prompt, setPrompt] = useState(`, ${p.bpm} BPM${k ? `, ${formatKey(k.pc, k.minor)}` : ""}`);
  const [bars, setBars] = useState(8);
  const [instrumental, setInstrumental] = useState(true);
  const [isolate, setIsolate] = useState("");
  const [sending, setSending] = useState(false);
  const seconds = (bars * p.beatsPerBar * 60) / p.bpm;
  const lengthMs = Math.round(seconds * 1000);
  const lengthOk = lengthMs >= 3000 && lengthMs <= 600000;

  useEffect(() => {
    void jobs.refreshEleven();
  }, []);

  const go = async () => {
    setSending(true);
    await jobs.generate({ prompt: prompt.trim().replace(/^,\s*/, ""), lengthMs, instrumental, isolate: isolate || null }, cursor);
    onClose();
  };

  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <h2>Generate a part</h2>
          <button onClick={onClose}>×</button>
        </header>
        {eleven && !eleven.configured ? (
          <p className="hint">ElevenLabs isn&apos;t set up: add ELEVENLABS_API_KEY to the Vercel project and redeploy.</p>
        ) : (
          <>
            <div className="form">
              <label className="wide">
                Prompt
                <textarea
                  autoFocus
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onFocus={(e) => e.target.setSelectionRange(0, 0)}
                  placeholder="bass line, 120 BPM, D minor"
                />
              </label>
              <label>
                Length (bars)
                <input type="number" min={1} max={200} value={bars} onChange={(e) => setBars(Math.max(1, Math.round(Number(e.target.value) || 1)))} />
              </label>
              <span className="hint">{formatTime(seconds)}{!lengthOk && " · must be 3 s to 10 min"}</span>
              <label>
                <input type="checkbox" checked={instrumental} onChange={(e) => setInstrumental(e.target.checked)} /> Instrumental (no vocals)
              </label>
              <label>
                Keep only
                <select value={isolate} onChange={(e) => setIsolate(e.target.value)}>
                  <option value="">Everything generated</option>
                  {jobs.STEM_CHOICES.map((s) => (
                    <option key={s} value={s}>{s} (runs a stem split too)</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">
              Lands on a new track at the playhead ({formatTime(cursor)}). It runs on the server; keep working meanwhile. A prompt doesn&apos;t
              always return one clean instrument: &ldquo;Keep only&rdquo; splits the result and keeps that stem, for extra credits.
            </p>
            <Credits />
            <div className="modal-actions">
              <button className="primary" disabled={sending || !prompt.trim().replace(/^,\s*/, "") || !lengthOk} onClick={go}>
                {sending ? "Starting…" : "Generate"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

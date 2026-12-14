"use client";
import { memo, useEffect, useRef, useState } from "react";
import { useProject, useUi } from "@/lib/store";
import type { Analysis, Clip } from "@/lib/types";
import { LOW_BPM_CONFIDENCE, LOW_KEY_STRENGTH } from "@/audio/analysis";
import { clipEnd, envelope, segments, setFades, shortKey, sourceAt, trimLeft, trimRight } from "@/lib/clipOps";
import { engine } from "@/audio/engine";
import { dbToGain } from "@/audio/graph";
import { rangeMinMax } from "@/audio/peaks";
import { TRACK_H } from "./layout";

type Mode = "move" | "left" | "right" | "fadein" | "fadeout";

const H = TRACK_H - 8;

function Waveform({ clip, color, pxPerSec, visL, visR }: { clip: Clip; color: string; pxPerSec: number; visL: number; visR: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const left = clip.start * pxPerSec;
  const x0 = Math.max(0, Math.floor(visL - left));
  const x1 = Math.min(Math.ceil(clip.duration * pxPerSec), Math.ceil(visR - left));
  const w = Math.max(0, x1 - x0);

  useEffect(() => {
    const cv = ref.current;
    const buf = engine.buffers.get(clip.assetId);
    const peaks = engine.peaks.get(clip.assetId);
    if (!cv || !buf || !peaks || w <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);
    const mid = H / 2 + 6;
    const amp = (H - 16) / 2;
    const sr = buf.sampleRate;
    const gain = dbToGain(clip.gain);
    g.fillStyle = color;
    for (let px = 0; px < w; px++) {
      const tau = (x0 + px) / pxPerSec;
      if (tau > clip.duration) break;
      const s = sourceAt(clip, tau);
      const a = Math.floor(s * sr);
      const b = Math.max(a + 1, Math.floor((s + clip.rate / pxPerSec) * sr));
      const [lo, hi] = rangeMinMax(buf, peaks, a, b);
      const k = envelope(clip, tau) * gain * amp;
      const y0 = mid - Math.min(1, hi) * k;
      const y1 = mid - Math.max(-1, lo) * k;
      g.fillRect(px, y0, 1, Math.max(1, y1 - y0));
    }
    // Loop boundaries
    if (clip.loop) {
      g.fillStyle = "rgba(255,255,255,0.45)";
      for (const seg of segments(clip).slice(1)) {
        const x = (seg.at - clip.start) * pxPerSec - x0;
        if (x >= 0 && x <= w) g.fillRect(Math.round(x), 0, 1, H);
      }
    }
  }, [clip, color, pxPerSec, x0, w]);

  if (w <= 0) return null;
  return <canvas ref={ref} className="wave" style={{ left: x0, width: w, height: H }} />;
}

/** "92 BPM · Dm" from detection or override; "?" marks a low-confidence guess. */
function MusicBadge({ clip, analysis, analyzing, ready }: { clip: Clip; analysis?: Analysis; analyzing: boolean; ready: boolean }) {
  const bpm = clip.sourceBpm ?? analysis?.bpm;
  const key = clip.sourceKey ?? analysis?.key ?? null;
  const bpmLow = clip.sourceBpm == null && analysis && analysis.bpmConfidence < LOW_BPM_CONFIDENCE;
  const keyLow = clip.sourceKey == null && analysis && analysis.keyStrength < LOW_KEY_STRENGTH;
  const parts: string[] = [];
  if (bpm) parts.push(`${bpm}${bpmLow ? "?" : ""} BPM`);
  if (key) parts.push(`${shortKey(key)}${keyLow ? "?" : ""}`);
  const changes: string[] = [];
  if (Math.abs(clip.rate - 1) > 1e-6) changes.push(`×${clip.rate.toFixed(3)}`);
  if (clip.pitch) changes.push(`${clip.pitch > 0 ? "+" : ""}${clip.pitch} st`);
  return (
    <div className="music-badge" title="Clip tempo and key (detected or typed). ? = low-confidence detection.">
      {analyzing && !parts.length ? "detecting…" : parts.join(" · ")}
      {changes.length > 0 && <b>{changes.join(" ")}</b>}
      {!ready && <i>stretching…</i>}
    </div>
  );
}

type Props = {
  clip: Clip;
  analysis?: Analysis;
  analyzing: boolean;
  ready: boolean;
  color: string;
  trackIndex: Map<string, number>;
  snapper: (t: number, bypass?: boolean) => number;
  visible: [number, number];
};

function ClipViewImpl({ clip, analysis, analyzing, ready, color, trackIndex, snapper, visible }: Props) {
  const pxPerSec = useUi((s) => s.pxPerSec);
  const selected = useUi((s) => s.selection.includes(clip.id));
  const [preview, setPreview] = useState<Clip | null>(null);
  const drag = useRef<{ mode: Mode; x: number; orig: Clip; moved: boolean } | null>(null);
  const c = preview ?? clip;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const mode = ((e.target as HTMLElement).dataset.handle as Mode) || "move";
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, orig: clip, moved: false };
    const ui = useUi.getState();
    if (e.shiftKey) {
      ui.set({ selection: selected ? ui.selection.filter((id) => id !== clip.id) : [...ui.selection, clip.id] });
    } else {
      ui.set({ selection: [clip.id] });
    }
    ui.set({ fxTarget: { kind: "track", id: clip.trackId } });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / pxPerSec;
    if (!d.moved && Math.abs(e.clientX - d.x) < 3 && d.mode === "move") {
      // allow vertical-only drags too
      const lane = laneAt(e.clientX, e.clientY);
      if (!lane || lane === d.orig.trackId) return;
    }
    d.moved = true;
    const o = d.orig;
    const asset = useProject.getState().project?.assets[o.assetId];
    const bypass = e.altKey;
    let next: Clip;
    switch (d.mode) {
      case "move": {
        const lane = laneAt(e.clientX, e.clientY);
        next = { ...o, start: snapper(o.start + dx, bypass), trackId: lane ?? o.trackId };
        break;
      }
      case "left":
        next = trimLeft(o, snapper(o.start + dx, bypass));
        break;
      case "right":
        next = trimRight(o, snapper(clipEnd(o) + dx, bypass), asset?.duration ?? o.offset + o.length);
        break;
      case "fadein":
        next = setFades(o, o.fadeIn + dx, o.fadeOut);
        break;
      case "fadeout":
        next = setFades(o, o.fadeIn, o.fadeOut - dx);
        break;
    }
    setPreview(next);
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved || !preview) {
      setPreview(null);
      return;
    }
    const next = preview;
    const label = { move: "Move clip", left: "Trim clip", right: d.orig.loop ? "Loop clip" : "Trim clip", fadein: "Fade in", fadeout: "Fade out" }[d.mode];
    useProject.getState().apply(label, (draft) => {
      const i = draft.clips.findIndex((x) => x.id === next.id);
      if (i >= 0) draft.clips[i] = next;
    });
    setPreview(null);
  };

  const left = c.start * pxPerSec;
  const width = Math.max(2, c.duration * pxPerSec);
  const rowShift = ((trackIndex.get(c.trackId) ?? 0) - (trackIndex.get(clip.trackId) ?? 0)) * TRACK_H;

  return (
    <div
      className={`clip ${ready ? "" : "pending"} ${selected ? "selected" : ""} ${preview ? "dragging" : ""} ${c.loop ? "looped" : ""}`}
      style={{ left, width, transform: rowShift ? `translateY(${rowShift}px)` : undefined, ["--clip" as string]: color }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setPreview(null);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Waveform clip={c} color={color} pxPerSec={pxPerSec} visL={visible[0]} visR={visible[1]} />
      {width > 70 && <MusicBadge clip={c} analysis={analysis} analyzing={analyzing} ready={ready} />}
      <div className="clip-name">
        {c.loop ? "⟳ " : ""}
        {c.name}
      </div>
      {width > 24 && (
        <>
          <div className="fade-handle" data-handle="fadein" style={{ left: Math.min(width - 10, c.fadeIn * pxPerSec) }} title="Fade in" />
          <div className="fade-handle" data-handle="fadeout" style={{ left: Math.max(0, width - 10 - c.fadeOut * pxPerSec) }} title="Fade out" />
        </>
      )}
      <div className="edge left" data-handle="left" title="Trim start" />
      <div className="edge right" data-handle="right" title={c.loop ? "Extend loop" : "Trim end"} />
    </div>
  );
}

function laneAt(x: number, y: number): string | undefined {
  for (const el of document.elementsFromPoint(x, y)) {
    const id = (el as HTMLElement).dataset?.lane;
    if (id) return id;
  }
  return undefined;
}

export default memo(ClipViewImpl, (a, b) =>
  a.clip === b.clip && a.analysis === b.analysis && a.analyzing === b.analyzing && a.ready === b.ready && a.color === b.color && a.trackIndex === b.trackIndex && a.visible[0] === b.visible[0] && a.visible[1] === b.visible[1] && a.snapper === b.snapper,
);

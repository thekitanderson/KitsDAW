"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useProject, useUi } from "@/lib/store";
import { gridSeconds, projectEnd, secPerBeat, snap } from "@/lib/clipOps";
import type { Clip, Track } from "@/lib/types";
import * as actions from "@/lib/actions";
import { usePlayhead } from "./hooks";
import ClipView from "./ClipView";
import { engine } from "@/audio/engine";
import { HEADER_W, RULER_H, TRACK_H } from "./layout";


function useSnapper() {
  const p = useProject((s) => s.project)!;
  const snapOn = useUi((s) => s.snapOn);
  const grid = useUi((s) => s.grid);
  const step = gridSeconds(p, grid);
  return (t: number, bypass = false) => (snapOn && !bypass ? snap(t, step) : Math.max(0, t));
}

function Ruler({ width }: { width: number }) {
  const p = useProject((s) => s.project)!;
  const { pxPerSec, scrollLeft, viewWidth } = useUi();
  const snapper = useSnapper();
  const barSec = secPerBeat(p.bpm) * p.beatsPerBar;
  const pxBar = barSec * pxPerSec;
  let every = 1;
  while (pxBar * every < 48) every *= 2;
  const first = Math.max(0, Math.floor(scrollLeft / pxBar / every) * every);
  const last = Math.ceil((scrollLeft + viewWidth) / pxBar);
  const labels = [];
  for (let b = first; b <= last; b += every) {
    labels.push(
      <div key={b} className="bar-label" style={{ left: b * pxBar }}>
        {b + 1}
      </div>,
    );
  }
  const seekAt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    actions.seek(snapper((e.clientX - r.left) / pxPerSec, e.altKey));
  };
  return (
    <div
      className="ruler"
      style={{ width }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        seekAt(e);
      }}
      onPointerMove={(e) => e.buttons && seekAt(e)}
    >
      {labels}
    </div>
  );
}

function Playhead({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const t = usePlayhead();
  const pxPerSec = useUi((s) => s.pxPerSec);
  const playing = useUi((s) => s.playing);
  const x = t * pxPerSec;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const visible = el.clientWidth - HEADER_W;
    if (x > el.scrollLeft + visible - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
  }, [x, playing, scroller]);
  return <div className="playhead" style={{ left: HEADER_W + x }} />;
}

function TrackHeader({ t }: { t: Track }) {
  const apply = useProject((s) => s.apply);
  const fxTarget = useUi((s) => s.fxTarget);
  const set = useUi((s) => s.set);
  const [name, setName] = useState(t.name);
  useEffect(() => setName(t.name), [t.name]);
  const active = fxTarget?.kind === "track" && fxTarget.id === t.id;
  const splitting = useProject((s) => s.project?.jobs?.some((j) => j.kind === "split" && j.trackId === t.id));
  const upd = (label: string, fn: (tr: Track) => void) =>
    apply(label, (d) => {
      const tr = d.tracks.find((x) => x.id === t.id);
      if (tr) fn(tr as Track);
    });
  return (
    <div className={`track-header ${active ? "active" : ""}`} onPointerDown={() => set({ fxTarget: { kind: "track", id: t.id } })}>
      <div className="swatch" style={{ background: t.color }} />
      <input
        className="track-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== t.name && upd("Rename track", (tr) => void (tr.name = name.trim()))}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {splitting && <span className="track-job">Splitting to stems…</span>}
      <div className="track-buttons">
        <button className={t.mute ? "on mute" : ""} onClick={() => upd(t.mute ? "Unmute" : "Mute", (tr) => void (tr.mute = !tr.mute))} title="Mute">M</button>
        <button className={t.solo ? "on solo" : ""} onClick={() => upd(t.solo ? "Unsolo" : "Solo", (tr) => void (tr.solo = !tr.solo))} title="Solo">S</button>
        <button className={active ? "on" : ""} onClick={() => set({ fxTarget: { kind: "track", id: t.id } })} title="Show effects">FX</button>
        <button
          className="danger"
          onClick={() => actions.deleteTrack(t.id)}
          title="Delete track (undoable)"
        >
          ×
        </button>
      </div>
    </div>
  );
}

export default function Timeline() {
  const p = useProject((s) => s.project)!;
  const { pxPerSec, scrollLeft, viewWidth, set } = useUi();
  const scroller = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<number | null>(null);
  const snapper = useSnapper();
  const [dropHint, setDropHint] = useState(false);
  const analyzing = useUi((s) => s.analyzing);
  useUi((s) => s.audioVersion); // re-render when stretched audio becomes ready

  const contentSec = Math.max(projectEnd(p) + 60, (viewWidth - HEADER_W) / pxPerSec);
  const contentW = Math.ceil(contentSec * pxPerSec);
  const pxBeat = secPerBeat(p.bpm) * pxPerSec;
  const pxBar = pxBeat * p.beatsPerBar;

  const trackIndex = useMemo(() => new Map(p.tracks.map((t, i) => [t.id, i])), [p.tracks]);
  const clipsByTrack = useMemo(() => {
    const m = new Map<string, Clip[]>();
    for (const c of p.clips) {
      const arr = m.get(c.trackId) ?? [];
      arr.push(c);
      m.set(c.trackId, arr);
    }
    return m;
  }, [p.clips]);

  // Track viewport for waveform culling
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      set({ scrollLeft: el.scrollLeft, viewWidth: el.clientWidth });
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    update();
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [set]);

  // Ctrl/Cmd + wheel zoom anchored at the pointer
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const { pxPerSec: pps } = useUi.getState();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left - HEADER_W;
      const t = (el.scrollLeft + mx) / pps;
      const next = Math.min(2000, Math.max(2, pps * Math.exp(-e.deltaY * 0.002)));
      pendingScroll.current = Math.max(0, t * next - mx);
      useUi.getState().set({ pxPerSec: next });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  useLayoutEffect(() => {
    if (pendingScroll.current != null && scroller.current) {
      scroller.current.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [pxPerSec]);

  const timeAtClientX = (clientX: number) => {
    const el = scroller.current!;
    const r = el.getBoundingClientRect();
    return (clientX - r.left - HEADER_W + el.scrollLeft) / pxPerSec;
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropHint(false);
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    const lane = (e.target as HTMLElement).closest<HTMLElement>("[data-lane]");
    const at = snapper(timeAtClientX(e.clientX), e.altKey);
    void actions.importFiles(files, at, lane?.dataset.lane);
  };

  const gridStyle = {
    width: contentW,
    backgroundImage:
      (pxBeat >= 6 ? `repeating-linear-gradient(to right, var(--grid-beat) 0 1px, transparent 1px ${pxBeat}px),` : "") +
      `repeating-linear-gradient(to right, var(--grid-bar) 0 1px, transparent 1px ${pxBar}px)`,
  } as React.CSSProperties;

  return (
    <div
      className={`timeline ${dropHint ? "drop" : ""}`}
      ref={scroller}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDropHint(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropHint(false);
      }}
      onDrop={onDrop}
    >
      <div className="tl-inner" style={{ width: HEADER_W + contentW }}>
        <div className="ruler-row" style={{ height: RULER_H }}>
          <div className="corner" style={{ width: HEADER_W }} />
          <Ruler width={contentW} />
        </div>
        {p.tracks.map((t) => (
          <div className="track-row" key={t.id} style={{ height: TRACK_H }}>
            <TrackHeader t={t} />
            <div
              className={`lane ${t.mute ? "muted" : ""}`}
              data-lane={t.id}
              style={gridStyle}
              onPointerDown={(e) => {
                if (e.target !== e.currentTarget) return;
                useUi.getState().set({ selection: [], fxTarget: { kind: "track", id: t.id } });
                actions.seek(snapper(timeAtClientX(e.clientX), e.altKey));
              }}
            >
              {(clipsByTrack.get(t.id) ?? []).map((c) => (
                <ClipView
                  key={c.id}
                  clip={c}
                  analysis={p.assets[c.assetId]?.analysis}
                  analyzing={analyzing.includes(c.assetId)}
                  ready={engine.isReady(c)}
                  color={t.color}
                  trackIndex={trackIndex}
                  snapper={snapper}
                  visible={[scrollLeft - 200, scrollLeft + viewWidth - HEADER_W + 200]}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="empty-lane" style={{ width: HEADER_W + contentW }}>
          <div className="empty-hint" style={{ width: HEADER_W }}>
            {p.tracks.length ? "Drop files here for new tracks" : "Drop audio files or a stem ZIP anywhere, or use Import"}
          </div>
        </div>
        <Playhead scroller={scroller} />
      </div>
    </div>
  );
}


/** Editor commands. Every project change goes through useProject.apply → undoable. */
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { useProject, useUi } from "./store";
import type { Asset, Clip, Project } from "./types";
import { newProject, newTrack, uid } from "./defaults";
import { clipEnd, crossfadeOverlaps, setLoop, splitClip } from "./clipOps";
import { engine } from "@/audio/engine";
import { AUDIO_EXT, baseName, decodeAudio, isZipName, mimeFor } from "@/audio/decode";
import * as db from "@/storage/db";

const P = () => useProject.getState();
const ui = () => useUi.getState();

// ---------- Project lifecycle ----------

export async function openProject(p: Project) {
  engine.pause();
  ui().set({ playing: false, cursor: 0, selection: [], fxTarget: null, busy: "Loading audio…" });
  await engine.init();
  const missing: string[] = [];
  for (const a of Object.values(p.assets)) {
    if (engine.buffers.has(a.id)) continue;
    const blob = await db.loadAsset(a.id);
    if (!blob) {
      missing.push(a.name);
      continue;
    }
    try {
      engine.addBuffer(a.id, await decodeAudio(engine.ctx!, await blob.arrayBuffer(), a.fileName));
    } catch {
      missing.push(a.name);
    }
  }
  P().load(p);
  db.setLastProjectId(p.id);
  ui().set({ busy: null });
  if (missing.length) ui().toast(`Missing audio: ${missing.join(", ")}`, "error");
}

export async function createProject() {
  const p = newProject();
  await db.saveProject(p);
  await openProject(p);
}

export async function boot() {
  await db.requestPersistence();
  const last = db.getLastProjectId();
  const p = (last && (await db.loadProject(last))) || (await db.listProjects())[0];
  if (p) await openProject(p);
  else await createProject();
}

// ---------- Import ----------

type Decoded = { asset: Asset; name: string };

async function ingest(data: ArrayBuffer, fileName: string): Promise<Decoded> {
  await engine.init();
  const buf = await decodeAudio(engine.ctx!, data, fileName);
  const id = uid();
  const mime = mimeFor(fileName);
  await db.saveAsset(id, new Blob([data], { type: mime }));
  engine.addBuffer(id, buf);
  const name = baseName(fileName);
  return { asset: { id, name, fileName, mime, duration: buf.duration, channels: buf.numberOfChannels }, name };
}

/**
 * Import dropped/picked files. Audio files → one clip each; ZIPs (e.g.
 * ElevenLabs stems) → one track per audio file inside, all at `at`.
 * If `trackId` is given and exactly one plain audio file is dropped, it lands on that track.
 */
export async function importFiles(files: File[], at = 0, trackId?: string) {
  const decoded: Decoded[] = [];
  const errors: string[] = [];
  ui().set({ busy: "Importing…" });
  try {
    for (const f of files) {
      if (isZipName(f.name)) {
        let entries: Record<string, Uint8Array>;
        try {
          entries = unzipSync(new Uint8Array(await f.arrayBuffer()), {
            filter: (e) => AUDIO_EXT.test(e.name) && !e.name.startsWith("__MACOSX") && !baseName(e.name).startsWith("."),
          });
        } catch {
          errors.push(`${f.name}: not a readable ZIP`);
          continue;
        }
        const names = Object.keys(entries).sort();
        if (!names.length) errors.push(`${f.name}: no audio files inside`);
        for (const n of names) {
          ui().set({ busy: `Importing ${baseName(n)}…` });
          const u8 = entries[n];
          try {
            decoded.push(await ingest(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer, n.split("/").pop()!));
          } catch (e) {
            errors.push((e as Error).message);
          }
        }
      } else if (AUDIO_EXT.test(f.name)) {
        ui().set({ busy: `Importing ${f.name}…` });
        try {
          decoded.push(await ingest(await f.arrayBuffer(), f.name));
        } catch (e) {
          errors.push((e as Error).message);
        }
      } else errors.push(`${f.name}: unsupported file type`);
    }
  } finally {
    ui().set({ busy: null });
  }
  if (errors.length) ui().toast(errors.join(" · "), "error");
  if (!decoded.length) return;

  const useTrack = trackId && decoded.length === 1 && !files.some((f) => isZipName(f.name)) ? trackId : undefined;
  const newClipIds: string[] = [];
  P().apply(decoded.length > 1 ? `Import ${decoded.length} files` : `Import ${decoded[0].name}`, (d) => {
    for (const { asset, name } of decoded) {
      d.assets[asset.id] = asset;
      let tid = useTrack;
      if (!tid) {
        const t = newTrack(name, d.tracks.length);
        d.tracks.push(t);
        tid = t.id;
      }
      const c: Clip = {
        id: uid(),
        trackId: tid,
        assetId: asset.id,
        name,
        start: at,
        offset: 0,
        length: asset.duration,
        duration: asset.duration,
        loop: false,
        phase: 0,
        fadeIn: 0,
        fadeOut: 0,
        gain: 0,
      };
      d.clips.push(c);
      newClipIds.push(c.id);
    }
  });
  ui().set({ selection: newClipIds });
  const mb = engine.memoryBytes() / 2 ** 20;
  if (mb > 2048) ui().toast(`Decoded audio in memory: ${Math.round(mb)} MB. The browser may slow down.`, "error");
}

// ---------- Clip edits ----------

const selected = () => ui().selection;

export function splitAtPlayhead() {
  const t = engine.isPlaying ? engine.position() : ui().cursor;
  const p = P().project;
  if (!p) return;
  const sel = selected();
  // Selected clips under the playhead; if none selected, every clip under it.
  const targets = p.clips.filter((c) => (sel.length ? sel.includes(c.id) : true) && t > c.start && t < clipEnd(c));
  if (!targets.length) return;
  const newSel: string[] = [];
  P().apply("Split", (d) => {
    for (const tc of targets) {
      const i = d.clips.findIndex((c) => c.id === tc.id);
      const r = splitClip(d.clips[i] as Clip, t, uid());
      if (!r) continue;
      d.clips.splice(i, 1, r[0], r[1]);
      newSel.push(r[1].id);
    }
  });
  ui().set({ selection: newSel });
}

export function duplicateSelection() {
  const p = P().project;
  if (!p) return;
  const sel = p.clips.filter((c) => selected().includes(c.id));
  if (!sel.length) return;
  const start = Math.min(...sel.map((c) => c.start));
  const end = Math.max(...sel.map(clipEnd));
  const span = end - start;
  const ids: string[] = [];
  P().apply("Duplicate", (d) => {
    for (const c of sel) {
      const id = uid();
      ids.push(id);
      d.clips.push({ ...c, id, start: c.start + span });
    }
  });
  ui().set({ selection: ids });
}

export function deleteSelection() {
  const sel = new Set(selected());
  if (!sel.size) return;
  P().apply("Delete clips", (d) => {
    d.clips = d.clips.filter((c) => !sel.has(c.id));
  });
  ui().set({ selection: [] });
}

export function toggleLoopSelection() {
  const sel = new Set(selected());
  if (!sel.size) return;
  const p = P().project!;
  const on = !p.clips.filter((c) => sel.has(c.id)).every((c) => c.loop);
  P().apply(on ? "Loop on" : "Loop off", (d) => {
    d.clips = d.clips.map((c) => (sel.has(c.id) ? setLoop(c as Clip, on) : c));
  });
}

export function crossfadeSelection() {
  const sel = selected();
  if (!sel.length) return;
  let n = 0;
  P().apply("Crossfade", (d) => {
    for (const id of sel) n += crossfadeOverlaps(d.clips as Clip[], id);
  });
  if (!n) ui().toast("No overlapping clips on the same track to crossfade.");
}

export function updateClip(id: string, patch: Partial<Clip>, label: string, coalesce?: string) {
  P().apply(label, (d) => {
    const c = d.clips.find((x) => x.id === id);
    if (c) Object.assign(c, patch);
  }, coalesce);
}

export function addTrack() {
  P().apply("Add track", (d) => {
    d.tracks.push(newTrack(`Track ${d.tracks.length + 1}`, d.tracks.length));
  });
}

export function deleteTrack(id: string) {
  P().apply("Delete track", (d) => {
    d.tracks = d.tracks.filter((t) => t.id !== id);
    d.clips = d.clips.filter((c) => c.trackId !== id);
  });
  const f = ui().fxTarget;
  if (f?.kind === "track" && f.id === id) ui().set({ fxTarget: null });
}

// ---------- Transport ----------

export async function togglePlay() {
  if (engine.isPlaying) {
    const pos = engine.pause();
    ui().set({ playing: false, cursor: pos });
  } else {
    await engine.play(ui().cursor);
    ui().set({ playing: true });
  }
}

export function stop() {
  engine.pause();
  engine.seek(0);
  ui().set({ playing: false, cursor: 0 });
}

export function seek(t: number) {
  const pos = Math.max(0, t);
  engine.seek(pos);
  ui().set({ cursor: pos });
}

// ---------- Backup bundle ----------

export async function exportBundle(p: Project): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = { "project.json": strToU8(JSON.stringify(p)) };
  for (const a of Object.values(p.assets)) {
    const b = await db.loadAsset(a.id);
    if (b) files[`assets/${a.id}`] = new Uint8Array(await b.arrayBuffer());
  }
  return zipSync(files, { level: 0 });
}

/** Restore a backup as a new project (fresh ids, so it can't collide with the original). */
export async function importBundle(file: File) {
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!entries["project.json"]) throw new Error("Not a KitsDAW backup (no project.json)");
  const p = JSON.parse(strFromU8(entries["project.json"])) as Project;
  const map = new Map<string, string>();
  const assets: Record<string, Asset> = {};
  for (const a of Object.values(p.assets)) {
    const data = entries[`assets/${a.id}`];
    const id = uid();
    map.set(a.id, id);
    assets[id] = { ...a, id };
    if (data) await db.saveAsset(id, new Blob([data as Uint8Array<ArrayBuffer>], { type: a.mime }));
  }
  const restored: Project = {
    ...p,
    id: uid(),
    name: `${p.name} (restored)`,
    assets,
    clips: p.clips.map((c) => ({ ...c, assetId: map.get(c.assetId) ?? c.assetId })),
    updatedAt: Date.now(),
  };
  await db.saveProject(restored);
  await openProject(restored);
}

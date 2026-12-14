/**
 * Cloud save (phase 3). The browser copy in IndexedDB stays the working copy; when signed in,
 * every local save is mirrored to the cloud: missing audio first (once per file, never again),
 * then the project JSON.
 *
 * Two devices: each save sends the cloud version it last saw (`base`). If the cloud copy has
 * moved on since, the server refuses (409) and saving pauses until Kit picks a version.
 */
import { uploadPresigned } from "@vercel/blob/client";
import { createStore, get, set } from "idb-keyval";
import type { Project } from "@/lib/types";
import { useUi, type Account } from "@/lib/store";
import type { CloudListing } from "@/server/projects";
import * as db from "./db";

export type { CloudListing, CloudSummary } from "@/server/projects";

// Asset ids known to be in cloud storage, so audio is uploaded once.
const uploaded = typeof indexedDB !== "undefined" ? createStore("kitdaw-cloud", "uploaded") : undefined;

const ui = () => useUi.getState();
const RETRY_MS = 20_000;

export const signedIn = () => {
  const a = ui().account;
  return !!(a?.user && (a.storage === "blob" || a.storage === "local"));
};

const SIGNED_OUT: Account = { configured: false, user: null, storage: null };

export async function checkAccount(): Promise<Account> {
  let a: Account;
  try {
    const r = await fetch("/api/me", { cache: "no-store" });
    a = r.ok ? ((await r.json()) as Account) : SIGNED_OUT;
  } catch {
    a = ui().account ?? SIGNED_OUT;
  }
  ui().set({ account: a, cloud: signedIn() ? "saved" : "off" });
  return a;
}

function lostSession() {
  const a = ui().account;
  ui().set({ account: a ? { ...a, user: null, storage: null } : SIGNED_OUT, cloud: "off" });
  ui().toast("Signed out. Projects now save to this browser only. Sign in again to resume cloud save.", "error");
}

export async function signOut() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  const a = ui().account;
  ui().set({ account: a ? { ...a, user: null, storage: null } : SIGNED_OUT, cloud: "off" });
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function call(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(path, { ...init, cache: "no-store" });
  if (r.status === 401) {
    lostSession();
    throw new HttpError(401, "Signed out");
  }
  return r;
}

export async function failed(r: Response): Promise<never> {
  let msg = `${r.status}`;
  try {
    msg = ((await r.json()) as { error?: string }).error ?? msg;
  } catch {}
  throw new HttpError(r.status, msg);
}

export async function listCloud(): Promise<CloudListing> {
  const r = await call("/api/projects");
  if (!r.ok) await failed(r);
  return r.json();
}

/** The cloud copy, or null if there isn't one. */
export async function fetchCloudProject(id: string): Promise<Project | null> {
  const r = await call(`/api/projects/${id}`);
  if (r.status === 404) return null;
  if (!r.ok) await failed(r);
  return r.json();
}

export async function deleteCloudProject(id: string) {
  const r = await call(`/api/projects/${id}`, { method: "DELETE" });
  if (!r.ok) await failed(r);
  base.delete(id);
}

// ---------- Audio ----------

export const markUploaded = (assetId: string) => set(assetId, true, uploaded);

async function uploadAsset(assetId: string, blob: Blob) {
  const type = blob.type || "application/octet-stream";
  if (ui().account?.storage === "blob") {
    await uploadPresigned(`audio/${assetId}`, blob, {
      access: "private",
      handleUploadUrl: "/api/blob",
      contentType: type,
    });
  } else {
    const r = await call(`/api/audio/${assetId}`, { method: "PUT", body: blob, headers: { "Content-Type": type } });
    if (!r.ok) await failed(r);
  }
  await markUploaded(assetId);
}

/** Fetch an asset's audio from the cloud into this browser. Null if the cloud doesn't have it. */
export async function downloadAsset(assetId: string, mime: string): Promise<Blob | null> {
  const r = await call(`/api/audio/${assetId}`);
  if (r.status === 404) return null;
  if (!r.ok) await failed(r);
  const raw = await r.blob();
  const blob = raw.type ? raw : new Blob([raw], { type: mime });
  await db.saveAsset(assetId, blob);
  await markUploaded(assetId);
  return blob;
}

/** Make sure one asset's audio is in the cloud (ElevenLabs jobs read it from there). */
export async function ensureUploaded(assetId: string) {
  if (await get(assetId, uploaded)) return;
  const blob = await db.loadAsset(assetId);
  if (!blob) throw new Error("This clip's audio isn't in this browser");
  await uploadAsset(assetId, blob);
}

async function uploadMissing(p: Project) {
  const todo: string[] = [];
  for (const id of Object.keys(p.assets)) if (!(await get(id, uploaded))) todo.push(id);
  if (!todo.length) return;
  ui().set({ uploading: todo.length });
  try {
    for (const id of todo) {
      const blob = await db.loadAsset(id);
      if (blob) await uploadAsset(id, blob); // audio missing locally too: nothing to send
      ui().set({ uploading: ui().uploading - 1 });
    }
  } finally {
    ui().set({ uploading: 0 });
  }
}

// ---------- Project sync ----------

/** Cloud updatedAt each project had when this browser last loaded or saved it (null = none in cloud). */
const base = new Map<string, number | null>();
export const setBase = (id: string, t: number | null) => base.set(id, t);

const pending = new Map<string, Project>();
const forced = new Set<string>();
let conflictId: string | null = null;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let errorShown = false;

export const conflictProject = () => conflictId;

/** Mirror a just-saved local project to the cloud (debounced). */
export function queueSave(p: Project, delay = 1500) {
  if (!signedIn() || p.id === conflictId) return;
  pending.set(p.id, p);
  if (ui().cloud !== "error" && ui().cloud !== "offline") ui().set({ cloud: "saving" });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void run(), delay);
}

async function saveOne(p: Project): Promise<"ok" | "conflict"> {
  if (!base.has(p.id)) {
    // Never compared with the cloud (e.g. opened offline): treat a newer cloud copy as a conflict.
    const c = await fetchCloudProject(p.id);
    if (c && c.updatedAt > p.updatedAt) return "conflict";
    base.set(p.id, c?.updatedAt ?? null);
  }
  await uploadMissing(p);
  const r = await call(`/api/projects/${p.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: p, base: base.get(p.id) ?? null, force: forced.has(p.id) }),
  });
  if (r.status === 409) return "conflict";
  if (!r.ok) await failed(r);
  base.set(p.id, p.updatedAt);
  forced.delete(p.id);
  return "ok";
}

async function run() {
  if (running) return;
  running = true;
  if (retry) clearTimeout(retry);
  try {
    while (pending.size && signedIn()) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        ui().set({ cloud: "offline" });
        return;
      }
      const [id, p] = pending.entries().next().value as [string, Project];
      pending.delete(id);
      try {
        if ((await saveOne(p)) === "conflict") {
          conflictId = id;
          ui().set({ cloud: "conflict" });
          ui().toast(`"${p.name}" was saved on another device after you opened it here. Cloud save is paused: click the status in the top bar to choose a version.`, "error");
          continue;
        }
        errorShown = false;
        ui().set({ cloudError: null });
      } catch (e) {
        if (!pending.has(id)) pending.set(id, p);
        if ((e as HttpError).status === 401) return;
        ui().set({ cloud: "error", cloudError: (e as Error).message });
        console.error("Cloud save failed:", e);
        if (!errorShown) ui().toast(`Cloud save failed (${(e as Error).message}). Saved in this browser; retrying.`, "error");
        errorShown = true;
        retry = setTimeout(() => void run(), RETRY_MS);
        return;
      }
    }
    if (signedIn()) ui().set({ cloud: conflictId ? "conflict" : "saved" });
  } finally {
    running = false;
  }
}

if (typeof window !== "undefined") window.addEventListener("online", () => void run());

/** Conflict, option 1: keep this browser's version and overwrite the cloud copy. */
export function keepMine(p: Project) {
  conflictId = null;
  forced.add(p.id);
  ui().set({ cloud: "saving" });
  queueSave(p, 0);
}

/** Conflict, option 2: take the cloud version (this browser's unsynced edits are dropped). */
export async function takeCloud(id: string): Promise<Project | null> {
  const c = await fetchCloudProject(id);
  if (!c) return null;
  conflictId = null;
  pending.delete(id);
  base.set(id, c.updatedAt);
  await db.saveProject(c);
  ui().set({ cloud: "saved" });
  return c;
}

/** Forget sync state for a project that's being closed by deletion. */
export function forget(id: string) {
  pending.delete(id);
  base.delete(id);
  if (conflictId === id) {
    conflictId = null;
    if (signedIn()) ui().set({ cloud: "saved" });
  }
}

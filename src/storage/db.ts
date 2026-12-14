/**
 * Phase 1 storage: everything in this browser's IndexedDB.
 * Projects are JSON; audio is kept as the original file blobs.
 */
import { createStore, del, get, set, values, delMany } from "idb-keyval";
import type { Project } from "@/lib/types";

// Storage names keep the original "kitdaw" spelling on purpose: renaming them would orphan saved projects.
const projects = typeof indexedDB !== "undefined" ? createStore("kitdaw-projects", "projects") : undefined;
const assets = typeof indexedDB !== "undefined" ? createStore("kitdaw-assets", "assets") : undefined;

const LAST = "kitdaw:lastProject";

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export const saveProject = (p: Project) => set(p.id, p, projects);
export const loadProject = (id: string) => get<Project>(id, projects);
export async function listProjects(): Promise<Project[]> {
  const all = await values<Project>(projects);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function deleteProject(p: Project) {
  await delMany(Object.keys(p.assets), assets);
  await del(p.id, projects);
}

export const saveAsset = (id: string, blob: Blob) => set(id, blob, assets);
export const loadAsset = (id: string) => get<Blob>(id, assets);

export const getLastProjectId = () => (typeof localStorage !== "undefined" ? localStorage.getItem(LAST) : null);
export const setLastProjectId = (id: string) => localStorage.setItem(LAST, id);

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch {
    return null;
  }
}

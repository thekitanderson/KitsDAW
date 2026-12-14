/** Project files in cloud storage. One JSON per project; audio referenced by asset id. */
import type { Project } from "@/lib/types";
import { deleteFiles, listFiles, readJson, writeJson } from "./storage";

export const projectPath = (id: string) => `projects/${id}.json`;
export const audioPath = (assetId: string) => `audio/${assetId}`;

export type CloudSummary = {
  id: string;
  name: string;
  updatedAt: number;
  tracks: number;
  bytes: number; // project JSON + its audio
};

export type CloudListing = { projects: CloudSummary[]; totalBytes: number; files: number };

export async function listProjects(): Promise<CloudListing> {
  const [pfiles, afiles] = await Promise.all([listFiles("projects/"), listFiles("audio/")]);
  const audioSize = new Map(afiles.map((f) => [f.pathname, f.size]));
  const projects = (
    await Promise.all(
      pfiles
        .filter((f) => f.pathname.endsWith(".json"))
        .map(async (f): Promise<CloudSummary | null> => {
          const p = await readJson<Project>(f.pathname).catch(() => null);
          if (!p) return null;
          let bytes = f.size;
          for (const id of Object.keys(p.assets ?? {})) bytes += audioSize.get(audioPath(id)) ?? 0;
          return { id: p.id, name: p.name, updatedAt: p.updatedAt, tracks: p.tracks?.length ?? 0, bytes };
        }),
    )
  )
    .filter((s): s is CloudSummary => !!s)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const all = [...pfiles, ...afiles];
  return { projects, totalBytes: all.reduce((n, f) => n + f.size, 0), files: all.length };
}

export const loadProject = (id: string) => readJson<Project>(projectPath(id));

export type SaveResult = { ok: true } | { ok: false; cloudUpdatedAt: number };

/**
 * Save unless the cloud copy changed since the client last saw it (`base`):
 * that means another device saved in between, and overwriting would lose its work.
 * `base` null = the client has never seen a cloud copy.
 */
export async function saveProject(p: Project, base: number | null, force = false): Promise<SaveResult> {
  if (!force) {
    const existing = await readJson<Project>(projectPath(p.id));
    if (existing && existing.updatedAt !== base && existing.updatedAt > (base ?? 0)) {
      return { ok: false, cloudUpdatedAt: existing.updatedAt };
    }
  }
  await writeJson(projectPath(p.id), p);
  return { ok: true };
}

/** Delete a project and its audio. Asset ids are unique per project (backups restore with new ids). */
export async function deleteProject(id: string): Promise<void> {
  const p = await readJson<Project>(projectPath(id));
  const audio = Object.keys(p?.assets ?? {}).map(audioPath);
  await deleteFiles([...audio, projectPath(id)]);
}

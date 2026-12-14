"use client";
import { useEffect, useRef, useState } from "react";
import { useProject, useUi } from "@/lib/store";
import type { Project } from "@/lib/types";
import * as actions from "@/lib/actions";
import * as db from "@/storage/db";
import * as cloud from "@/storage/cloud";
import { download } from "@/audio/export";
import { engine } from "@/audio/engine";

const mb = (n: number) => `${(n / 2 ** 20).toFixed(0)} MB`;
const size = (n: number) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(2)} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

type Row = { id: string; name: string; updatedAt: number; tracks: number; local: Project | null; cloud: cloud.CloudSummary | null };

function merge(locals: Project[], remote: cloud.CloudSummary[]): Row[] {
  const rows = new Map<string, Row>();
  for (const p of locals) rows.set(p.id, { id: p.id, name: p.name, updatedAt: p.updatedAt, tracks: p.tracks.length, local: p, cloud: null });
  for (const c of remote) {
    const r = rows.get(c.id);
    if (!r) rows.set(c.id, { id: c.id, name: c.name, updatedAt: c.updatedAt, tracks: c.tracks, local: null, cloud: c });
    else {
      r.cloud = c;
      if (c.updatedAt > r.updatedAt) Object.assign(r, { name: c.name, updatedAt: c.updatedAt, tracks: c.tracks });
    }
  }
  return [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export default function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const current = useProject((s) => s.project)!;
  const toast = useUi((s) => s.toast);
  const account = useUi((s) => s.account);
  const signedIn = useUi(() => cloud.signedIn());
  const [list, setList] = useState<Row[]>([]);
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const [usage, setUsage] = useState<{ totalBytes: number; files: number } | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const locals = await db.listProjects();
    setList(merge(locals, []));
    setEst(await db.storageEstimate());
    if (!cloud.signedIn()) return;
    try {
      const l = await cloud.listCloud();
      setList(merge(locals, l.projects));
      setUsage({ totalBytes: l.totalBytes, files: l.files });
      setCloudError(null);
    } catch (e) {
      setCloudError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, [signedIn]);

  const open = async (r: Row) => {
    onClose();
    if (!(await actions.openById(r.id))) toast("Couldn't open that project.", "error");
  };

  const remove = async (r: Row) => {
    const where = r.cloud && r.local ? "from the cloud and this browser" : r.cloud ? "from the cloud" : "from this browser";
    if (!confirm(`Delete "${r.name}" and its audio ${where}? This can't be undone.`)) return;
    try {
      if (r.cloud) await cloud.deleteCloudProject(r.id);
      cloud.forget(r.id);
      if (r.local) await db.deleteProject(r.local);
    } catch (e) {
      toast(`Delete failed: ${(e as Error).message}`, "error");
    }
    await refresh();
  };

  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <h2>Projects</h2>
          <button onClick={onClose}>×</button>
        </header>
        <div className="modal-actions">
          <button className="primary" onClick={async () => { onClose(); await actions.createProject(); }}>New project</button>
          <button
            onClick={async () => {
              useUi.getState().set({ busy: "Packing backup…" });
              try {
                const zip = await actions.exportBundle(useProject.getState().project!);
                download(zip as Uint8Array<ArrayBuffer>, `${current.name}.kitsdaw.zip`, "application/zip");
              } finally {
                useUi.getState().set({ busy: null });
              }
            }}
            title="Project + all its audio in one file"
          >
            Back up current project
          </button>
          <button onClick={() => fileRef.current?.click()}>Restore backup…</button>
          <input
            ref={fileRef}
            hidden
            type="file"
            accept=".zip"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              onClose();
              try {
                useUi.getState().set({ busy: "Restoring…" });
                await actions.importBundle(f);
              } catch (err) {
                toast((err as Error).message, "error");
              } finally {
                useUi.getState().set({ busy: null });
              }
            }}
          />
        </div>
        <ul className="project-list">
          {list.map((r) => (
            <li key={r.id} className={r.id === current.id ? "current" : ""}>
              <button className="link" onClick={() => open(r)} disabled={r.id === current.id}>
                <b>{r.name}</b>
                <small>
                  {r.tracks} tracks · edited {new Date(r.updatedAt).toLocaleString()}
                  {signedIn && (r.cloud ? ` · cloud ${size(r.cloud.bytes)}` : " · not in cloud yet (opens and uploads)")}
                  {signedIn && !r.local && " · downloads on open"}
                </small>
              </button>
              <button
                className="danger"
                disabled={r.id === current.id}
                title={r.id === current.id ? "Open another project first" : "Delete project and its audio"}
                onClick={() => void remove(r)}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
        <footer className="hint">
          {signedIn ? (
            <p>
              Signed in as {account?.user?.email}. Projects and audio save to the cloud and stay in this browser for speed.
              {usage && ` Cloud storage: ${size(usage.totalBytes)} in ${usage.files} files.`}
              {cloudError && ` Cloud list failed: ${cloudError}.`}{" "}
              <button className="link-inline" onClick={() => void actions.signOut()}>Sign out</button>
            </p>
          ) : account?.configured ? (
            <p>
              Signed out: projects are stored in this browser only, and clearing site data deletes them.{" "}
              <a href="/api/auth/login">Sign in</a> to save them to the cloud.
            </p>
          ) : (
            <p>Projects are stored in this browser only. Clearing site data deletes them; back up anything you care about.</p>
          )}
          <p>
            {est && `Browser storage used: ${mb(est.usage)}. `}Decoded audio in memory: {mb(engine.memoryBytes())}. Source code:{" "}
            <a href="https://github.com/thekitanderson/KitsDAW" target="_blank" rel="noreferrer">github.com/thekitanderson/KitsDAW</a> (tempo/key detection uses Essentia.js, AGPL-3.0).
          </p>
        </footer>
      </div>
    </div>
  );
}

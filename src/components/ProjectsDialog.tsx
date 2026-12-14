"use client";
import { useEffect, useRef, useState } from "react";
import { useProject, useUi } from "@/lib/store";
import type { Project } from "@/lib/types";
import * as actions from "@/lib/actions";
import * as db from "@/storage/db";
import { download } from "@/audio/export";
import { engine } from "@/audio/engine";

const mb = (n: number) => `${(n / 2 ** 20).toFixed(0)} MB`;

export default function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const current = useProject((s) => s.project)!;
  const toast = useUi((s) => s.toast);
  const [list, setList] = useState<Project[]>([]);
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setList(await db.listProjects());
    setEst(await db.storageEstimate());
  };
  useEffect(() => {
    void refresh();
  }, []);

  const open = async (p: Project) => {
    onClose();
    await actions.openProject((await db.loadProject(p.id)) ?? p);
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
          {list.map((p) => (
            <li key={p.id} className={p.id === current.id ? "current" : ""}>
              <button className="link" onClick={() => open(p)} disabled={p.id === current.id}>
                <b>{p.name}</b>
                <small>
                  {p.tracks.length} tracks · edited {new Date(p.updatedAt).toLocaleString()}
                </small>
              </button>
              <button
                className="danger"
                disabled={p.id === current.id}
                title={p.id === current.id ? "Open another project first" : "Delete project and its audio"}
                onClick={async () => {
                  if (!confirm(`Delete "${p.name}" and its audio from this browser? This can't be undone.`)) return;
                  await db.deleteProject(p);
                  await refresh();
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
        <footer className="hint">
          Projects are stored in this browser only until cloud save ships. Clearing site data deletes them; back up anything you care about.
          {est && ` Browser storage used: ${mb(est.usage)}.`} Decoded audio in memory: {mb(engine.memoryBytes())}. Source code:{" "}
          <a href="https://github.com/thekitanderson/KitsDAW" target="_blank" rel="noreferrer">github.com/thekitanderson/KitsDAW</a> (tempo/key detection uses Essentia.js, AGPL-3.0).
        </footer>
      </div>
    </div>
  );
}

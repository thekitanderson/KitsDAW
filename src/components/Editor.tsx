"use client";
import { useEffect } from "react";
import { useProject, useUi } from "@/lib/store";
import { engine } from "@/audio/engine";
import * as actions from "@/lib/actions";
import { saveProject } from "@/storage/db";
import { queueSave } from "@/storage/cloud";
import * as cloud from "@/storage/cloud";
import * as jobs from "@/lib/jobs";
import TopBar from "./TopBar";
import Timeline from "./Timeline";
import Mixer from "./Mixer";
import Inspector from "./Inspector";
import Toasts from "./Toasts";

function useAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: Parameters<typeof saveProject>[0] | null = null;
    const flush = async () => {
      if (!pending) return;
      const p = { ...pending, updatedAt: Date.now() };
      pending = null;
      try {
        await saveProject(p);
        useUi.getState().set({ saveState: "saved" });
        queueSave(p);
      } catch {
        useUi.getState().set({ saveState: "error" });
        useUi.getState().toast("Couldn't save to browser storage.", "error");
      }
    };
    const unsub = useProject.subscribe((s, prev) => {
      if (!s.project || s.project === prev.project) return;
      if (prev.project?.id !== s.project.id) return; // just opened, nothing changed
      pending = s.project;
      useUi.getState().set({ saveState: "saving" });
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 600);
    });
    const onUnload = () => void flush();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      unsub();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);
}

/** Resume following ElevenLabs jobs whenever a project with pending jobs is open. */
function useJobs() {
  useEffect(() => {
    const check = (id?: string) => {
      const p = useProject.getState().project;
      if (p?.jobs?.length && cloud.signedIn()) jobs.poll();
      if (id !== undefined) void jobs.refreshEleven();
    };
    check("");
    return useProject.subscribe((s, prev) => {
      if (s.project?.id !== prev.project?.id) check(s.project?.id);
    });
  }, []);
}

function useEngineSync() {
  useEffect(() => {
    const p = useProject.getState().project;
    if (p) engine.sync(p);
    return useProject.subscribe((s) => {
      if (s.project) engine.sync(s.project);
    });
  }, []);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // Only text entry swallows shortcuts; sliders, buttons and file inputs don't.
      const textInput = el instanceof HTMLInputElement && ["text", "number", "search", "email", "url", ""].includes(el.type);
      if (textInput || el.closest("select, textarea, [contenteditable]")) return;
      if (e.code === "Space" && el instanceof HTMLElement && el !== document.body) el.blur(); // don't also "click" a focused button
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) useProject.getState().redo();
        else useProject.getState().undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        useProject.getState().redo();
      } else if (mod && k === "d") {
        e.preventDefault();
        actions.duplicateSelection();
      } else if (mod) {
        return;
      } else if (e.code === "Space") {
        e.preventDefault();
        void actions.togglePlay();
      } else if (k === "s") actions.splitAtPlayhead();
      else if (k === "l") actions.toggleLoopSelection();
      else if (k === "x") actions.crossfadeSelection();
      else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        actions.deleteSelection();
      } else if (k === "home" || k === "enter") actions.seek(0);
      else if (k === "escape") useUi.getState().set({ selection: [] });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export default function Editor() {
  const project = useProject((s) => s.project);
  const busy = useUi((s) => s.busy);

  useEffect(() => {
    actions.boot().catch((e) => useUi.getState().toast(`Startup failed: ${(e as Error).message}`, "error"));
  }, []);
  useEngineSync();
  useJobs();
  useAutosave();
  useShortcuts();

  return (
    <div className="app">
      {project ? (
        <>
          <TopBar />
          <Timeline />
          <div className="bottom">
            <Mixer />
            <Inspector />
          </div>
        </>
      ) : (
        <div className="boot">Loading…</div>
      )}
      {busy && <div className="busy">{busy}</div>}
      <Toasts />
    </div>
  );
}

import { create } from "zustand";
import { applyPatches, enablePatches, produce, produceWithPatches, type Draft, type Patch } from "immer";
import type { Project } from "./types";
import { normalizeProject, type Grid } from "./clipOps";

enablePatches();

type Entry = { label: string; patches: Patch[]; inverse: Patch[]; key?: string; time: number };

const MAX_HISTORY = 500;
const COALESCE_MS = 1500;

type ProjectState = {
  project: Project | null;
  past: Entry[];
  future: Entry[];
  /** Replace the project and clear history (open / new). */
  load: (p: Project) => void;
  /**
   * Apply an undoable edit. Edits sharing a `coalesce` key within 1.5 s
   * merge into one undo step (slider drags, typing).
   */
  apply: (label: string, recipe: (d: Draft<Project>) => void, coalesce?: string) => void;
  undo: () => void;
  redo: () => void;
  /**
   * Change the project without an undo step: background results such as
   * tempo/key detection. Keep these to fields no command edits.
   */
  silent: (recipe: (d: Draft<Project>) => void) => void;
};

/** Derived clip fields (rate/pitch) follow tempo, key and detection everywhere. */
const normalized = (p: Project) => produce(p, (d) => normalizeProject(d as Project));

export const useProject = create<ProjectState>((set, get) => ({
  project: null,
  past: [],
  future: [],
  load: (p) => set({ project: normalized(p), past: [], future: [] }),
  apply: (label, recipe, coalesce) => {
    const { project, past } = get();
    if (!project) return;
    const [next, patches, inverse] = produceWithPatches(project, (d) => {
      recipe(d);
      normalizeProject(d as Project);
    });
    if (patches.length === 0) return;
    const now = Date.now();
    const last = past[past.length - 1];
    let nextPast: Entry[];
    if (coalesce && last && last.key === coalesce && now - last.time < COALESCE_MS) {
      const merged: Entry = {
        label,
        key: coalesce,
        time: now,
        patches: [...last.patches, ...patches],
        inverse: [...inverse, ...last.inverse],
      };
      nextPast = [...past.slice(0, -1), merged];
    } else {
      nextPast = [...past, { label, patches, inverse, key: coalesce, time: now }].slice(-MAX_HISTORY);
    }
    set({ project: next, past: nextPast, future: [] });
  },
  undo: () => {
    const { project, past, future } = get();
    const e = past[past.length - 1];
    if (!project || !e) return;
    set({ project: normalized(applyPatches(project, e.inverse)), past: past.slice(0, -1), future: [...future, e] });
  },
  redo: () => {
    const { project, past, future } = get();
    const e = future[future.length - 1];
    if (!project || !e) return;
    set({ project: normalized(applyPatches(project, e.patches)), past: [...past, { ...e, key: undefined }], future: future.slice(0, -1) });
  },
  silent: (recipe) => {
    const { project } = get();
    if (!project) return;
    set({
      project: produce(project, (d) => {
        recipe(d);
        normalizeProject(d as Project);
      }),
    });
  },
}));

export type FxTarget = { kind: "track"; id: string } | { kind: "master" };

type UiState = {
  selection: string[]; // clip ids
  fxTarget: FxTarget | null;
  pxPerSec: number;
  snapOn: boolean;
  grid: Grid;
  playing: boolean;
  /** Playhead position when stopped/paused (timeline seconds). */
  cursor: number;
  scrollLeft: number;
  viewWidth: number;
  saveState: "saved" | "saving" | "error";
  busy: string | null;
  /** Asset ids being analysed for tempo/key. */
  analyzing: string[];
  /** Bumped whenever stretched audio becomes ready (redraw badges, reschedule). */
  audioVersion: number;
  /** Number of stretch renders queued or running. */
  stretching: number;
  /** Sign-in state from /api/me; null until checked. */
  account: Account | null;
  /** Cloud save state for the open project ("off" = not signed in / no cloud). */
  cloud: CloudState;
  /** Audio files waiting to upload or uploading. */
  uploading: number;
  /** Last cloud save error, shown on hover over the status. */
  cloudError: string | null;
  /** Live progress text of ElevenLabs jobs, by job id. */
  jobSteps: Record<string, string>;
  /** ElevenLabs setup and credits (null until asked). */
  eleven: ElevenInfo | null;
  toasts: { id: number; text: string; kind: "info" | "error" }[];
  set: (s: Partial<UiState>) => void;
  toast: (text: string, kind?: "info" | "error") => void;
};

export type Account = {
  configured: boolean;
  user: { email: string; name: string } | null;
  storage: "blob" | "local" | "none" | null;
};
export type ElevenInfo = {
  configured: boolean;
  format?: string;
  credits?: { tier: string; used: number; limit: number; resetsAt: number | null } | null;
  error?: string | null;
};
export type CloudState = "off" | "saved" | "saving" | "offline" | "error" | "conflict";

let toastId = 0;
export const useUi = create<UiState>((set) => ({
  selection: [],
  fxTarget: null,
  pxPerSec: 40,
  snapOn: true,
  grid: "1",
  playing: false,
  cursor: 0,
  scrollLeft: 0,
  viewWidth: 1000,
  saveState: "saved",
  busy: null,
  analyzing: [],
  audioVersion: 0,
  stretching: 0,
  account: null,
  cloud: "off",
  uploading: 0,
  cloudError: null,
  jobSteps: {},
  eleven: null,
  toasts: [],
  set: (s) => set(s),
  toast: (text, kind = "info") => {
    const id = ++toastId;
    set((st) => ({ toasts: [...st.toasts, { id, text, kind }] }));
    setTimeout(() => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })), kind === "error" ? 7000 : 3500);
  },
}));

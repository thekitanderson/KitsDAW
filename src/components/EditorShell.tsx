"use client";
import dynamic from "next/dynamic";

// The editor is browser-only (Web Audio, IndexedDB): never server-render it.
const Editor = dynamic(() => import("./Editor"), { ssr: false, loading: () => <div className="boot">Loading…</div> });

export default function EditorShell() {
  return <Editor />;
}

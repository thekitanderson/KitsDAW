"use client";
import { useUi } from "@/lib/store";

const n = (x: number) => x.toLocaleString();

/** Remaining ElevenLabs credits, as the API reports them. */
export function Credits() {
  const e = useUi((s) => s.eleven);
  if (!e?.configured) return null;
  if (!e.credits) return <p className="hint">ElevenLabs credits: unavailable{e.error ? ` (${e.error})` : ""}.</p>;
  const c = e.credits;
  return (
    <p className="hint">
      ElevenLabs ({c.tier}): {n(Math.max(0, c.limit - c.used))} of {n(c.limit)} credits left
      {c.resetsAt ? `, resets ${new Date(c.resetsAt).toLocaleDateString()}` : ""}. Output: {e.format}.
    </p>
  );
}

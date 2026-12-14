"use client";
import { useEffect, useState } from "react";
import { useUi } from "@/lib/store";
import { engine } from "@/audio/engine";

/** Playhead position; animates while playing. */
export function usePlayhead(): number {
  const playing = useUi((s) => s.playing);
  const cursor = useUi((s) => s.cursor);
  const [t, setT] = useState(cursor);
  useEffect(() => {
    if (!playing) {
      setT(cursor);
      return;
    }
    let raf = 0;
    const tick = () => {
      setT(engine.position());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, cursor]);
  return t;
}

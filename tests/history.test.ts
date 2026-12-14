import { beforeEach, describe, expect, it } from "vitest";
import { useProject } from "@/lib/store";
import { newProject } from "@/lib/defaults";

describe("undo/redo", () => {
  beforeEach(() => useProject.getState().load(newProject("t")));

  it("undoes and redoes an edit", () => {
    const s = useProject.getState;
    s().apply("tempo", (d) => void (d.bpm = 90));
    expect(s().project!.bpm).toBe(90);
    s().undo();
    expect(s().project!.bpm).toBe(120);
    s().redo();
    expect(s().project!.bpm).toBe(90);
  });

  it("coalesces slider drags into one step", () => {
    const s = useProject.getState;
    for (const v of [-1, -2, -3]) s().apply("vol", (d) => void (d.master.volume = v), "vol");
    expect(s().past.length).toBe(1);
    s().undo();
    expect(s().project!.master.volume).toBe(0);
  });

  it("a new edit clears redo", () => {
    const s = useProject.getState;
    s().apply("a", (d) => void (d.bpm = 100));
    s().undo();
    s().apply("b", (d) => void (d.bpm = 110));
    expect(s().future.length).toBe(0);
  });

  it("no-op edits add no history", () => {
    const s = useProject.getState;
    s().apply("same", (d) => void (d.bpm = 120));
    expect(s().past.length).toBe(0);
  });
});

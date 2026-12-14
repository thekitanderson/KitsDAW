import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { newProject } from "@/lib/defaults";

process.env.GOOGLE_CLIENT_ID = "test-id";
process.env.GOOGLE_CLIENT_SECRET = "test-secret";
process.env.ALLOWED_EMAILS = "Kit@Example.com, friend@example.com";
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

let auth: typeof import("@/server/auth");
let projects: typeof import("@/server/projects");
let storage: typeof import("@/server/storage");

beforeAll(async () => {
  process.chdir(mkdtempSync(path.join(tmpdir(), "kitsdaw-")));
  auth = await import("@/server/auth");
  projects = await import("@/server/projects");
  storage = await import("@/server/storage");
});

describe("auth", () => {
  it("parses the allowlist case-insensitively", () => {
    expect([...auth.allowedEmails("a@x.com,  B@x.com;c@x.com\nd@x.com")]).toEqual(["a@x.com", "b@x.com", "c@x.com", "d@x.com"]);
    expect(auth.isAllowed("kit@example.com")).toBe(true);
    expect(auth.isAllowed("someone@example.com")).toBe(false);
    expect(auth.authConfigured()).toBe(true);
  });

  it("round-trips a session and re-checks the allowlist on every read", async () => {
    const t = await auth.createSession({ email: "friend@example.com", name: "Friend" });
    expect(await auth.readSession(t)).toEqual({ email: "friend@example.com", name: "Friend" });
    process.env.ALLOWED_EMAILS = "kit@example.com";
    expect(await auth.readSession(t)).toBeNull();
    process.env.ALLOWED_EMAILS = "Kit@Example.com, friend@example.com";
  });

  it("rejects forged and garbage tokens", async () => {
    const t = await auth.createSession({ email: "kit@example.com", name: "Kit" });
    const [h, , sig] = t.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ email: "kit@example.com" })).toString("base64url")}.${sig}`;
    expect(await auth.readSession(forged)).toBeNull();
    expect(await auth.readSession("nope")).toBeNull();
    expect(await auth.readSession(undefined)).toBeNull();
  });

  it("only accepts url-safe ids", () => {
    expect(auth.validId("3f2a-9c_x")).toBe(true);
    expect(auth.validId("../etc")).toBe(false);
    expect(auth.validId("a/b")).toBe(false);
  });
});

describe("cloud projects (local storage mode)", () => {
  it("saves, lists with audio sizes, refuses stale saves, deletes with audio", async () => {
    expect(storage.mode()).toBe("local");
    const p = newProject();
    p.assets = { a1: { id: "a1", name: "Bass", fileName: "bass.wav", mime: "audio/wav", duration: 1, channels: 2 } };
    await storage.writeLocalStream("audio/a1", new Blob([new Uint8Array(1000)]).stream(), "audio/wav");

    expect(await projects.saveProject({ ...p, updatedAt: 100 }, null)).toEqual({ ok: true });
    const l = await projects.listProjects();
    expect(l.projects).toHaveLength(1);
    expect(l.projects[0].bytes).toBeGreaterThan(1000);
    expect(l.files).toBe(2);

    // Device B saw 100 and saves 200: fine.
    expect(await projects.saveProject({ ...p, updatedAt: 200 }, 100)).toEqual({ ok: true });
    // Device A still thinks the cloud is at 100: refused.
    expect(await projects.saveProject({ ...p, updatedAt: 150 }, 100)).toEqual({ ok: false, cloudUpdatedAt: 200 });
    // A client that never saw the cloud copy can't overwrite it either...
    expect((await projects.saveProject({ ...p, updatedAt: 300 }, null)).ok).toBe(false);
    // ...unless it chooses to.
    expect(await projects.saveProject({ ...p, updatedAt: 300 }, 100, true)).toEqual({ ok: true });
    expect((await projects.loadProject(p.id))?.updatedAt).toBe(300);

    const f = await storage.readStream("audio/a1");
    expect(f?.type).toBe("audio/wav");
    expect(f?.size).toBe(1000);

    await projects.deleteProject(p.id);
    expect(await projects.loadProject(p.id)).toBeNull();
    expect(await storage.readStream("audio/a1")).toBeNull();
    expect((await projects.listProjects()).files).toBe(0);
  });
});

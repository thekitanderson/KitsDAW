/**
 * Cloud storage: a private Vercel Blob store when BLOB_READ_WRITE_TOKEN is set,
 * otherwise a folder on disk (.data/blob) for local development.
 *
 * Layout:  projects/<id>.json   project JSON
 *          audio/<assetId>      original audio file, uploaded once
 */
import { promises as fs, createReadStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { del, get, list, put } from "@vercel/blob";

export type StoredFile = { pathname: string; size: number; uploadedAt: number };
export type Mode = "blob" | "local" | "none";

export function mode(): Mode {
  // A token, or a connected store id used with Vercel's OIDC token.
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return "blob";
  // Deployed functions have no writable disk worth keeping: no Blob store means no cloud.
  if (process.env.VERCEL) return "none";
  return "local";
}

const ROOT = path.join(process.cwd(), ".data", "blob");
const local = (p: string) => {
  const full = path.join(ROOT, p);
  if (!full.startsWith(ROOT + path.sep)) throw new Error("Bad path");
  return full;
};

export async function readJson<T>(pathname: string): Promise<T | null> {
  if (mode() === "blob") {
    const r = await get(pathname, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return (await new Response(r.stream).json()) as T;
  }
  try {
    return JSON.parse(await fs.readFile(local(pathname), "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function writeJson(pathname: string, data: unknown): Promise<void> {
  const body = JSON.stringify(data);
  if (mode() === "blob") {
    await put(pathname, body, {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    });
    return;
  }
  const full = local(pathname);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full + ".tmp", body);
  await fs.rename(full + ".tmp", full);
}

/** Store raw bytes (server-side writes, e.g. ElevenLabs results). */
export async function writeBytes(pathname: string, data: Uint8Array, type: string): Promise<void> {
  if (mode() === "blob") {
    await put(pathname, Buffer.from(data), { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: type });
    return;
  }
  const full = local(pathname);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  await fs.writeFile(full + ".type", type);
}

/** Read a stored file fully into memory. */
export async function readBytes(pathname: string): Promise<{ data: Uint8Array; type: string } | null> {
  const f = await readStream(pathname);
  if (!f) return null;
  return { data: new Uint8Array(await new Response(f.body).arrayBuffer()), type: f.type };
}

export async function listFiles(prefix: string): Promise<StoredFile[]> {
  if (mode() === "blob") {
    const out: StoredFile[] = [];
    let cursor: string | undefined;
    do {
      const r = await list({ prefix, cursor, limit: 1000 });
      for (const b of r.blobs) out.push({ pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt).getTime() });
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  }
  const dir = local(prefix.replace(/\/$/, ""));
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: StoredFile[] = [];
  for (const n of names) {
    if (n.endsWith(".tmp") || n.endsWith(".type")) continue;
    const st = await fs.stat(path.join(dir, n));
    out.push({ pathname: `${prefix.replace(/\/$/, "")}/${n}`, size: st.size, uploadedAt: st.mtimeMs });
  }
  return out;
}

export async function deleteFiles(pathnames: string[]): Promise<void> {
  if (!pathnames.length) return;
  if (mode() === "blob") {
    // del() takes urls or pathnames; deleting a missing blob is not an error.
    for (let i = 0; i < pathnames.length; i += 100) await del(pathnames.slice(i, i + 100));
    return;
  }
  await Promise.all(pathnames.flatMap((p) => [fs.rm(local(p), { force: true }), fs.rm(local(p) + ".type", { force: true })]));
}

/** Stream a stored file back to the browser. */
export async function readStream(pathname: string): Promise<{ body: ReadableStream; type: string; size: number | null } | null> {
  if (mode() === "blob") {
    const r = await get(pathname, { access: "private" });
    if (!r || r.statusCode !== 200) return null;
    return { body: r.stream, type: r.blob.contentType ?? "application/octet-stream", size: r.blob.size ?? null };
  }
  const full = local(pathname);
  try {
    const st = await fs.stat(full);
    let type = "application/octet-stream";
    try {
      type = (await fs.readFile(full + ".type", "utf8")).trim() || type;
    } catch {}
    return { body: Readable.toWeb(createReadStream(full)) as ReadableStream, type, size: st.size };
  } catch {
    return null;
  }
}

/** Local mode only: the browser PUTs audio here (Blob mode uploads straight to the store). */
export async function writeLocalStream(pathname: string, body: ReadableStream<Uint8Array>, type: string): Promise<void> {
  const full = local(pathname);
  await fs.mkdir(path.dirname(full), { recursive: true });
  const buf = Buffer.from(await new Response(body).arrayBuffer());
  await fs.writeFile(full + ".tmp", buf);
  await fs.rename(full + ".tmp", full);
  await fs.writeFile(full + ".type", type);
}

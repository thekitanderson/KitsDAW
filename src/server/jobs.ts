/**
 * Background jobs for ElevenLabs work. A job is a JSON file in cloud storage (jobs/<id>.json);
 * the request that creates it returns at once and the work runs after the response
 * (next/server `after`), within the function's 5-minute limit. The browser polls the job.
 */
import { randomUUID } from "node:crypto";
import { unzipSync } from "fflate";
import { compose, outputFormat, separateStems } from "./elevenlabs";
import { audioPath } from "./projects";
import { readBytes, readJson, writeBytes, writeJson } from "./storage";

export type StemVariation = "six_stems_v1" | "two_stems_v1";

export type JobInput =
  | { kind: "split"; assetId: string; fileName: string; variation: StemVariation }
  | { kind: "generate"; prompt: string; lengthMs: number; instrumental: boolean; isolate: string | null };

export type JobOutput = { assetId: string; name: string; fileName: string; mime: string; bytes: number };

export type Job = {
  id: string;
  input: JobInput;
  status: "queued" | "running" | "done" | "failed";
  step: string;
  error: string | null;
  outputs: JobOutput[];
  /** generate + isolate: the requested stem wasn't found, so every stem was kept. */
  note: string | null;
  createdAt: number;
  updatedAt: number;
};

const jobPath = (id: string) => `jobs/${id}.json`;
// A job still "running" after this was killed with its function (5-minute limit).
const STALE_MS = 6 * 60 * 1000;

async function save(job: Job) {
  job.updatedAt = Date.now();
  await writeJson(jobPath(job.id), job);
}

export async function createJob(input: JobInput): Promise<Job> {
  const now = Date.now();
  const job: Job = { id: randomUUID(), input, status: "queued", step: "Queued", error: null, outputs: [], note: null, createdAt: now, updatedAt: now };
  await save(job);
  return job;
}

export async function getJob(id: string): Promise<Job | null> {
  const job = await readJson<Job>(jobPath(id));
  if (job && (job.status === "running" || job.status === "queued") && Date.now() - job.updatedAt > STALE_MS) {
    job.status = "failed";
    job.error = "The server ran out of time (5-minute limit). Try a shorter file or clip.";
    await save(job);
  }
  return job;
}

const ext = () => (outputFormat().startsWith("mp3") ? "mp3" : outputFormat().startsWith("opus") ? "opus" : "wav");
const mimeOf = (name: string, fallback: string) =>
  /\.mp3$/i.test(name) ? "audio/mpeg" : /\.wav$/i.test(name) ? "audio/wav" : /\.(opus|ogg)$/i.test(name) ? "audio/ogg" : /\.flac$/i.test(name) ? "audio/flac" : fallback;
const stemName = (path: string) =>
  path
    .split("/")
    .pop()!
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();

async function storeOutput(data: Uint8Array, name: string, fileName: string, mime: string): Promise<JobOutput> {
  const assetId = randomUUID();
  await writeBytes(audioPath(assetId), data, mime);
  return { assetId, name, fileName, mime, bytes: data.byteLength };
}

/** Unzip an ElevenLabs stem archive into stored assets. */
async function storeStems(zip: Uint8Array, prefix: string): Promise<JobOutput[]> {
  const entries = unzipSync(zip, { filter: (e) => /\.(mp3|wav|flac|ogg|opus|aiff?)$/i.test(e.name) && !e.name.startsWith("__MACOSX") });
  const out: JobOutput[] = [];
  for (const name of Object.keys(entries).sort()) {
    const file = name.split("/").pop()!;
    out.push(await storeOutput(entries[name], `${prefix} – ${stemName(name)}`, file, mimeOf(file, "audio/mpeg")));
  }
  if (!out.length) throw new Error("ElevenLabs returned no stems");
  return out;
}

/** Do the work. Never throws: failures are recorded on the job. */
export async function runJob(id: string): Promise<void> {
  const job = await readJson<Job>(jobPath(id));
  if (!job || job.status !== "queued") return;
  job.status = "running";
  try {
    if (job.input.kind === "split") {
      const { assetId, fileName, variation } = job.input;
      job.step = "Reading audio";
      await save(job);
      const src = await readBytes(audioPath(assetId));
      if (!src) throw new Error("The audio isn't in cloud storage yet");
      job.step = "Separating stems (ElevenLabs)";
      await save(job);
      const zip = await separateStems(src.data, fileName, src.type, variation);
      job.step = "Saving stems";
      await save(job);
      job.outputs = await storeStems(zip, fileName.replace(/\.[a-z0-9]+$/i, ""));
    } else {
      const { prompt, lengthMs, instrumental, isolate } = job.input;
      job.step = "Generating (ElevenLabs)";
      await save(job);
      const audio = await compose({ prompt, lengthMs, instrumental });
      const label = prompt.length > 40 ? `${prompt.slice(0, 40)}…` : prompt;
      if (!isolate) {
        job.outputs = [await storeOutput(audio.data, label, `generated.${ext()}`, mimeOf(`x.${ext()}`, audio.type))];
      } else {
        job.step = "Isolating the part (stem split)";
        await save(job);
        const stems = await storeStems(await separateStems(audio.data, `generated.${ext()}`, audio.type, "six_stems_v1"), label);
        const want = isolate.toLowerCase();
        const keep = stems.filter((s) => s.fileName.toLowerCase().includes(want));
        if (keep.length) job.outputs = keep;
        else {
          job.outputs = stems;
          job.note = `No "${isolate}" stem came back, so all stems were kept: ${stems.map((s) => stemName(s.fileName)).join(", ")}.`;
        }
      }
    }
    job.status = "done";
    job.step = "Done";
  } catch (e) {
    console.error(`[job ${id}] failed:`, e);
    job.status = "failed";
    job.error = (e as Error).name === "TimeoutError" ? "ElevenLabs took too long (over 4.5 minutes)." : (e as Error).message;
  }
  await save(job);
}

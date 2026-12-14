import { parseAiff, isAiff } from "./aiff";

export const AUDIO_EXT = /\.(wav|wave|mp3|flac|aif|aiff|aifc)$/i;
export const isZipName = (n: string) => /\.zip$/i.test(n);

/** Decode a file to an AudioBuffer at its own or the context's rate. */
export async function decodeAudio(ctx: BaseAudioContext, data: ArrayBuffer, name: string): Promise<AudioBuffer> {
  if (isAiff(data)) {
    const pcm = parseAiff(data);
    const buf = ctx.createBuffer(pcm.channels.length, pcm.channels[0].length || 1, pcm.sampleRate);
    pcm.channels.forEach((ch, i) => buf.copyToChannel(ch, i));
    return buf;
  }
  try {
    // decodeAudioData detaches the buffer; pass a copy so callers can keep theirs
    return await ctx.decodeAudioData(data.slice(0));
  } catch {
    throw new Error(`Couldn't decode ${name}. Supported: WAV, MP3, FLAC, AIFF.`);
  }
}

export const baseName = (n: string) => n.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");

export function mimeFor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase();
  return (
    { wav: "audio/wav", wave: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff", aifc: "audio/aiff" } as Record<string, string>
  )[ext ?? ""] ?? "application/octet-stream";
}

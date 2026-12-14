# Browser DAW spec

Dec 14, 2026 · @Kit

## Purpose and scope

A personal browser DAW for Kit's own music. He imports stems or generates them with ElevenLabs, arranges them on a timeline, matches tempo and key, mixes with effects, and exports. Not a commercial product: no customers, billing, or support. Desktop and tablet browsers. Name and domain to be decided.

Out of scope: recording from a mic or input, MIDI, synths, automation, phone layouts, MP3 export, public sign-up, and payments.

## Decisions so far

| Area | Decision |
| --- | --- |
| Sound sources | Imported audio stems; ElevenLabs generation in-app |
| Editing | Arrange (cut, move, loop, fade); tempo and key matching; mixer and effects |
| Devices | Laptop/desktop browser and tablet |
| Users | Kit only |
| Sign-in | Google sign-in, locked to Kit's account |
| Storage | Cloud, on Kit's Vercel stack; no caps |
| Generation | Single-part prompts; stem split of any imported song; Kit's own ElevenLabs API key |
| Export | Full mix as WAV; individual processed stems |

## Features (v1)

**Import**

- Drag-and-drop WAV, MP3, FLAC and AIFF files onto the timeline or a track; each file becomes a clip on its own track.
- Unzip ElevenLabs stem archives directly; one track per stem, named from the file.
- Detect tempo and key on import and show both on the clip.

**Arrange**

- Multitrack timeline with a bar/beat grid and snap.
- Clip operations: split, trim, move, duplicate, loop, fade in, fade out, crossfade.
- Undo and redo for every edit.
- Project tempo and key set by the user, or taken from a chosen clip.

**Tempo and key matching**

- Time-stretch any clip to project tempo without changing pitch.
- Pitch-shift any clip to project key without changing length.
- Manual override when detection is wrong.

**Mixer and effects**

- Per track: volume, pan, mute, solo.
- Per track insert effects: EQ, compressor, reverb, delay.
- Master bus with the same effect set plus a limiter.

**Export**

- Full mix as WAV.
- Each track as a processed WAV stem (effects and stretch applied), all aligned to bar 1 so they line up in any other DAW.

## ElevenLabs generation and stem separation

All ElevenLabs calls run server-side; the API key never reaches the browser.

**Single-part generation.** The user types a prompt (e.g. "bass line, 90 BPM, D minor"). The prompt is pre-filled with project tempo and key. The server calls the Eleven Music compose endpoint and drops the result on a new track. Unverified: whether a prompt reliably returns one isolated instrument. Fallback: generate, run stem separation, keep only the requested stem.

**Stem split.** The user picks any clip or imported song and chooses "Split to stems." The server sends it to `POST /v1/music/stem-separation`. The response is a ZIP with one audio file per stem; each becomes a track. The default variation is `six_stems_v1`; a two-stem variation also exists.

**Jobs.** ElevenLabs documents that stem separation can be slow on long files. Every generation and split runs as a background job with a progress state on the track; the user keeps editing meanwhile.

**Output format.** Request the highest quality the account's tier allows. A third-party summary says `pcm_44100` needs ElevenLabs Pro or above; verify against Kit's plan.

Docs: [Stem Separation API](https://elevenlabs.io/docs/api-reference/music/separate-stems)

## Access and storage

**Access.** Google sign-in with an allowlist holding only Kit's address; anyone else is refused.

**Generation.** Runs on Kit's own ElevenLabs API key, stored as a Vercel environment variable. If the ElevenLabs API reports remaining credits, show them in the app.

**Storage.** Audio in Vercel Blob, projects in the database. No caps; a running storage total in settings so Blob costs don't surprise Kit.

**Letting a friend in later.** Add their Google address to the allowlist. Nothing else changes.

## Architecture and stack

All audio processing (playback, effects, time-stretch, pitch-shift, export rendering) runs in the browser on the Web Audio API. The server never touches audio except to store it and pass it to ElevenLabs, which keeps hosting costs tied to storage and jobs, not compute.

Layout: Browser (Editor UI → Audio engine) ↔ Vercel app (API routes → Job runner) → Vercel Blob (audio), Postgres (projects, job state), ElevenLabs API (compose, stem separation).

- **Hosting:** Vercel, GitHub repo under `thekitanderson`, auto-deploy on push.
- **Audio storage:** Vercel Blob.
- **Data:** a Postgres database from the Vercel Marketplace (proposed; Code may suggest another) for projects and job state.
- **Projects:** saved as JSON (tracks, clips, positions, effect settings) that references audio files in Blob; audio is never re-uploaded on save.
- **Jobs:** ElevenLabs calls run from the job runner, not from a request that waits; the browser polls or subscribes for job status.

## Open questions

- [ ] Which ElevenLabs plan does Kit's account have, and does it allow lossless (WAV/PCM) output?
- [ ] Does a single-part prompt return an isolated instrument, or is the split fallback needed? Needs one test generation.
- [ ] Max upload size and max project length.
- [ ] Name and domain.

## Build phases and handoff to Code

Each phase ships something usable before the next starts.

1. **Local editor.** Import, multitrack timeline, arrange tools, undo/redo, mixer, effects, WAV export. Projects live in the browser only.
2. **Tempo and key.** Detection on import, time-stretch, pitch-shift, project tempo and key.
3. **Cloud save.** Google sign-in locked to Kit; projects and audio saved to the cloud.
4. **ElevenLabs.** Server-side job runner, stem split, single-part generation.

**Handoff.** Start with phase 1. Follow Kit's repo rules: GitHub account `thekitanderson`, Vercel auto-deploy, every file change committed in a single push.

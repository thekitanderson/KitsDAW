# KitsDAW

Personal browser DAW. Spec: [`Browser DAW spec.md`](./Browser%20DAW%20spec.md).

**Phase 1:** local editor. Import, multitrack timeline, arrange tools, undo/redo, mixer, effects, WAV export.

**Phase 2:** tempo and key. Detection on import, time-stretch to project tempo, pitch-shift to project key, manual override.

## Tempo and key

- Every imported file is analysed in the background (Essentia.js in a Web Worker): tempo and key show on the clip. `?` means a low-confidence guess; check it by ear.
- Detected tempos are folded into 70–180 BPM (detectors often report half or double time). Type the real tempo in the clip inspector if it's wrong.
- Per clip: **Follow project tempo** time-stretches, **Follow project key** pitch-shifts, **Transpose** adds semitones. Stretch is limited to ×0.5–×2.
- Key matching treats relative major/minor as the same key (A minor fits C major unshifted) and moves by the nearest interval (−5…+6 semitones).
- **Use for project** sets project tempo and key from a clip. Changing project tempo keeps every clip on its bar; clips that follow tempo re-stretch.
- Stretched audio is rendered offline with Signalsmith Stretch (faster than realtime) and cached in memory. Export uses the same renders, so files match playback.

**Phase 3:** cloud save. Google sign-in locked to an allowlist; projects and audio saved to a private Vercel Blob store.

**Phase 4:** ElevenLabs. Stem split of any clip and single-part generation, run as server-side background jobs on Kit's own API key.

## ElevenLabs

- **Split to stems** (clip inspector): sends the clip's whole file to ElevenLabs stem separation (6 stems, or 2: vocals + accompaniment). Each stem lands on its own track, lined up with the clip it came from; the original track is muted. One undo step.
- **Generate** (top bar): a prompt pre-filled with project tempo and key, a length in bars, instrumental on by default. The result lands on a new track at the playhead. "Keep only" runs a stem split on the result and keeps that stem, for when a prompt doesn't return one clean instrument (costs extra credits).
- Jobs run on the server after the request returns, so editing carries on; progress shows in the top bar and on the track. A job is remembered on the project, so a reload or another device picks it up. Vercel's 5-minute function limit applies: a job that runs longer fails with a message.
- Remaining credits (as ElevenLabs reports them) show in the Generate dialog and the stems panel.
- Output format: `mp3_44100_192`, the best the Creator plan allows. Lossless (`pcm_44100`) needs Pro; the server would then also need to wrap raw PCM as WAV, which isn't built yet.
- API details come from ElevenLabs' official SDK (`@elevenlabs/elevenlabs-js`); the key stays on the server.

## Cloud save

- Signed out (or for anyone not on the allowlist), the app works as before: projects live in this browser only.
- Signed in, every save also goes to the cloud: each audio file is uploaded once (straight from the browser to Blob), then the project JSON. The browser keeps its copy, so reopening is instant and offline edits sync when the connection is back.
- Opening a project uses whichever copy is newer, this browser's or the cloud's; audio missing in this browser downloads on open.
- Two devices: if the cloud copy changed since this device loaded it, saving pauses and the top bar shows "Changed elsewhere · choose". Pick the other device's version or overwrite it with this one.
- The Projects dialog lists cloud and browser projects together and shows the cloud storage total.
- Storage layout: `projects/<id>.json`, `audio/<assetId>` and `jobs/<id>.json`. No Postgres yet; it arrives with the phase 4 job runner if it's needed.

### Setup (Vercel environment variables)

| Variable | What |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth web client. Redirect URI: `https://kitsdaw.com/api/auth/callback` (plus `http://localhost:3000/api/auth/callback` for local dev). |
| `ALLOWED_EMAILS` | Google addresses allowed to sign in, comma-separated. To let a friend in, add theirs. Removing one signs that account out on its next request. |
| `BLOB_STORE_ID` / `BLOB_READ_WRITE_TOKEN` | Set by Vercel when the private Blob store is connected to the project (either works). |
| `ELEVENLABS_API_KEY` | Kit's ElevenLabs key; enables Split to stems and Generate. |
| `ELEVENLABS_OUTPUT_FORMAT` | Optional, default `mp3_44100_192`. |
| `AUTH_SECRET` | Optional. Signs session cookies; defaults to a key derived from the Google client secret. |

Sign-in is hidden until the Google variables and the allowlist are set. Locally, without `BLOB_READ_WRITE_TOKEN`, cloud files go to `.data/blob/` (git-ignored).

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # unit tests (clip ops, undo/redo, WAV/AIFF codecs)
npm run build
```

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| Home / Enter | Back to bar 1 |
| S | Split selected clips at playhead (all clips under it if none selected) |
| L | Loop on/off; then drag the right edge to repeat |
| X | Crossfade selected clip with overlapping clips on its track |
| ⌘/Ctrl D | Duplicate |
| Delete | Delete clips |
| ⌘/Ctrl Z, ⇧⌘Z | Undo / redo |
| ⌘/Ctrl + wheel | Zoom |
| Alt while dragging | Bypass snap |

## Layout

- `src/lib`: project model, pure clip operations, store with undo/redo (Immer patches), commands
- `src/audio`: Web Audio graph (shared by playback and export), engine, decoding (incl. AIFF parser), WAV encoder, export, stretch rendering, tempo/key analysis
- `public/workers/analyze.mjs`: detection worker
- `scripts/vendor.mjs`: copies Essentia.js and Signalsmith Stretch into `public/vendor` before dev/build (loaded unbundled; git-ignored)
- `public/worklets/limiter.js`: master lookahead limiter (5 ms, compensated on export)
- `src/storage`: IndexedDB persistence (`db.ts`) and the browser side of cloud save (`cloud.ts`: upload once, save, conflict detection)
- `src/server`: sign-in sessions and allowlist, cloud storage (Blob or local folder), project files
- `app/api`: auth, projects, audio, Blob upload tokens
- `src/components`: UI

Export renders the same graph in an `OfflineAudioContext`, so the file matches playback. Every exported file starts at bar 1 and has the same length. Stems get track inserts, volume and pan, not the master bus.

## Licences

Essentia.js is AGPL-3.0, which is why this repository's source is public. Signalsmith Stretch is MIT.

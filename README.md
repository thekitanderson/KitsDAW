# KitsDAW

Personal browser DAW. Spec: [`Browser DAW spec.md`](./Browser%20DAW%20spec.md).

**Phase 1:** local editor. Import, multitrack timeline, arrange tools, undo/redo, mixer, effects, WAV export. Projects live in this browser's IndexedDB only.

**Phase 2:** tempo and key. Detection on import, time-stretch to project tempo, pitch-shift to project key, manual override.

## Tempo and key

- Every imported file is analysed in the background (Essentia.js in a Web Worker): tempo and key show on the clip. `?` means a low-confidence guess; check it by ear.
- Detected tempos are folded into 70–180 BPM (detectors often report half or double time). Type the real tempo in the clip inspector if it's wrong.
- Per clip: **Follow project tempo** time-stretches, **Follow project key** pitch-shifts, **Transpose** adds semitones. Stretch is limited to ×0.5–×2.
- Key matching treats relative major/minor as the same key (A minor fits C major unshifted) and moves by the nearest interval (−5…+6 semitones).
- **Use for project** sets project tempo and key from a clip. Changing project tempo keeps every clip on its bar; clips that follow tempo re-stretch.
- Stretched audio is rendered offline with Signalsmith Stretch (faster than realtime) and cached in memory. Export uses the same renders, so files match playback.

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
- `src/storage`: IndexedDB persistence
- `src/components`: UI

Export renders the same graph in an `OfflineAudioContext`, so the file matches playback. Every exported file starts at bar 1 and has the same length. Stems get track inserts, volume and pan, not the master bus.

## Licences

Essentia.js is AGPL-3.0, which is why this repository's source is public. Signalsmith Stretch is MIT.

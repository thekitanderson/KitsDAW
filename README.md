# KitsDAW

Personal browser DAW. Spec: [`Browser DAW spec.md`](./Browser%20DAW%20spec.md).

**Phase 1 (this):** local editor. Import, multitrack timeline, arrange tools, undo/redo, mixer, effects, WAV export. Projects live in this browser's IndexedDB only.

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
- `src/audio`: Web Audio graph (shared by playback and export), engine, decoding (incl. AIFF parser), WAV encoder, export
- `public/worklets/limiter.js`: master lookahead limiter (5 ms, compensated on export)
- `src/storage`: IndexedDB persistence
- `src/components`: UI

Export renders the same graph in an `OfflineAudioContext`, so the file matches playback. Every exported file starts at bar 1 and has the same length. Stems get track inserts, volume and pan, not the master bus.

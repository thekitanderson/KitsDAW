// Copies browser-loaded third-party files into public/vendor (git-ignored).
// Runs before dev and build.
import { cpSync, mkdirSync } from "node:fs";

const files = [
  ["node_modules/essentia.js/dist/essentia-wasm.es.js", "public/vendor/essentia/essentia-wasm.es.js"],
  ["node_modules/essentia.js/dist/essentia.js-core.es.js", "public/vendor/essentia/essentia.js-core.es.js"],
  ["node_modules/essentia.js/LICENSE", "public/vendor/essentia/LICENSE"],
  // Loaded unbundled: it rebuilds its AudioWorklet from its own source text, which minification breaks.
  ["node_modules/signalsmith-stretch/SignalsmithStretch.mjs", "public/vendor/signalsmith/SignalsmithStretch.mjs"],
];
mkdirSync("public/vendor/essentia", { recursive: true });
mkdirSync("public/vendor/signalsmith", { recursive: true });
for (const [from, to] of files) cpSync(from, to);
console.log(`vendor: copied ${files.length} files`);

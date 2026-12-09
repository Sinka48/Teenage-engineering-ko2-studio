// Builds the optional voice-to-notes engine (Spotify Basic Pitch + TensorFlow.js)
// into dist/ml/. It is big, so it is not inlined into the single offline file;
// the app loads it from ./ml/ only when someone sings into it.
import { build } from 'vite';
import { cpSync, mkdirSync } from 'node:fs';

await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir: 'dist/ml',
    emptyOutDir: false,
    lib: { entry: 'ml/bp-entry.js', formats: ['es'], fileName: () => 'bp.js' },
  },
});
mkdirSync('dist/ml', { recursive: true });
for (const f of ['model.json', 'group1-shard1of1.bin']) cpSync(`node_modules/@spotify/basic-pitch/model/${f}`, `dist/ml/${f}`);
console.log('voice engine -> dist/ml/');

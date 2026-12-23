// Copies the Stockfish builds from the npm package into public/engine.
import { mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
const from = new URL('../node_modules/stockfish/bin/', import.meta.url), to = new URL('../public/engine/', import.meta.url);
if (!existsSync(from)) { console.error('Stockfish is missing. Run "npm install" first.'); process.exit(1); }
mkdirSync(to, { recursive: true });
for (const n of ['stockfish-19', 'stockfish-19-single', 'stockfish-19-lite', 'stockfish-19-lite-single'])
  for (const x of ['.js', '.wasm']) {
    const a = new URL(n + x, from), b = new URL(n + x, to);
    if (!existsSync(b) || statSync(b).size !== statSync(a).size) copyFileSync(a, b);
  }
console.log('Stockfish 19 is ready.');

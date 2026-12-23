// Small static server. The two Cross-Origin headers let Stockfish use several CPU threads.
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('./public', import.meta.url)), port = +process.env.PORT || 4173;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
createServer((req, res) => {
  let path;
  try { path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))); } catch { res.writeHead(400).end(); return; }
  if (path === root + sep || path === root) path = join(root, 'index.html');
  let size;
  try { const s = statSync(path); if (!path.startsWith(root + sep) || !s.isFile()) throw 0; size = s.size; } catch { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-cache', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
  if (req.method === 'HEAD') res.end(); else createReadStream(path).pipe(res);
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Set PORT to another number and try again.` : e.message); process.exit(1); })
  .listen(port, '127.0.0.1', () => console.log(`Chess Analyser is running at http://localhost:${port}\nPress Ctrl+C to stop.`));

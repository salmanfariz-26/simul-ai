// Small things that both parts of the server need.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { mime } from '../files.mjs';

// Something the user should read, with the status of the answer.
export class Bad extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

export async function body(req) {
  let s = '';
  req.setEncoding('utf8');
  for await (const c of req) { s += c; if (s.length > 500_000) throw new Bad('Too much text.', 413); }
  let o;
  try { o = JSON.parse(s || '{}'); } catch { /* the same answer as below */ }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Bad('Bad request.');
  return o;
}

export const send = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };

// An answer that goes on: one event per line, for as long as the page is open. A page that reads slowly gets no pieces
// of sentences any more. When far too much waits for it the connection ends, and the page gets everything new.
export function events(res) {
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  const beat = setInterval(() => res.write('\n'), 20000);
  const gone = new Promise((ok) => { res.on('close', () => { clearInterval(beat); ok(); }); });
  const push = (e) => {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableLength > 50e6) { res.destroy(); return; }
    if (res.writableLength > 1e6 && /^(text|usage|live)$/.test(e.type)) return;
    res.write(`${JSON.stringify(e)}\n`);
  };
  return { push, gone, end: () => res.end() };
}

export async function sendFile(res, root, rel, headers = {}) {
  const lost = () => { throw new Bad('Not found.', 404); }, full = path.join(root, rel);
  if (!rel || /[\0\\]/.test(rel) || rel.split('/').some((x) => x.startsWith('.')) || !full.startsWith(root + path.sep)) lost();
  const real = await fs.realpath(full).catch(lost);
  if (!real.startsWith((await fs.realpath(root)) + path.sep)) lost();
  const data = await fs.readFile(real).catch(lost);
  res.writeHead(200, { 'content-type': mime(full), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(data);
}

// The page of a project that people want to see first.
export const firstPage = (files) => ['index.html', 'public/index.html', 'dist/index.html', 'src/index.html'].find((f) => files.includes(f)) || files.filter((f) => /\.html?$/i.test(f)).sort((a, b) => a.split('/').length - b.split('/').length)[0] || '';

// Opens a folder, or a page in the browser, with the program that this computer uses for it.
export function show(target) {
  const [program, ...args] = opener(target);
  spawn(program, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
// Linux inside of Windows (WSL) has no browser of its own: Windows opens the file, under the name it has there.
export function opener(target, { platform = process.platform, env = process.env } = {}) {
  if (platform === 'linux' && env.WSL_DISTRO_NAME) return ['explorer.exe', path.win32.join(`\\\\wsl.localhost\\${env.WSL_DISTRO_NAME}`, target)];
  return [{ darwin: 'open', win32: 'explorer' }[platform] || 'xdg-open', target];
}

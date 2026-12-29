// Reading, writing and checking the project folder.
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';

const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'dist', 'build']);
export const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|mp[34]|mov|wav|woff2?|ttf|otf|exe|dmg|bin|so|dylib|pyc|sqlite|db)$/i;

// Returns a clean relative path, or null when the path would leave the project or touch hidden files.
export function cleanPath(p) {
  const parts = String(p).trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  if (parts.some((x) => !x || x.startsWith('.') || /[\0-\x1f:*?"<>|]/.test(x))) return null;
  return parts.join('/');
}

export async function listFiles(root) {
  const out = [];
  async function walk(rel) {
    for (const d of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) await walk(r); }
      else if (d.isFile()) { const { size, mtimeMs } = await fs.stat(path.join(root, r)); out.push({ path: r, size, time: mtimeMs }); }
    }
  }
  await walk('');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

// Replaces a file in one step, so that a crash, a stop or a full disk in the middle never leaves half of it.
export async function replaceFile(file, text, mode, next = `${file}.new`) {
  await fs.rm(next, { force: true });
  await fs.writeFile(next, text, mode ? { mode } : {});
  for (let i = 0; ; i++) {
    // On Windows, a program that looks for viruses can hold a file for a moment.
    try { return await fs.rename(next, file); } catch (e) { if (process.platform !== 'win32' || i > 5) throw e; await new Promise((r) => setTimeout(r, 20 * 2 ** i)); }
  }
}

// Copies an existing project in. Hidden files (.env, .git) never come along, because the AIs read everything here.
export async function importFolder(from, to) {
  let n = 0;
  for (const f of await listFiles(from)) {
    if (f.size > 2_000_000 || /(^|\/)(id_[a-z0-9]+|.*\.(pem|key|p12))$/i.test(f.path)) continue;
    await fs.mkdir(path.dirname(path.join(to, f.path)), { recursive: true });
    await fs.copyFile(path.join(from, f.path), path.join(to, f.path));
    if (++n >= 2000) break;
  }
  return n;
}

const OPEN = /^\s*<<<(FILE|EDIT)\s+(.+?)\s*>>>\s*$/;
const CLOSE = /^\s*<<<END(?: FILE| EDIT)?>>>\s*$/;
const PIECE = /^\s*<<<(OLD|NEW)>>>\s*$/;

// Splits a reply into the words for the class, the files to save and the changes to files that exist.
export function parseReply(text) {
  const say = [], files = [], edits = [];
  let open = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(OPEN);
    if (m) {
      open = { edit: m[1] === 'EDIT', path: m[2], lines: [], changes: [] };
    } else if (open && CLOSE.test(line)) {
      if (open.edit) {
        edits.push({ path: open.path, changes: open.changes.map((c) => ({ old: c.OLD.join('\n'), new: c.NEW.join('\n') })) });
      } else {
        let body = open.lines;
        if (body.length > 1 && /^```/.test(body[0]) && /^```\s*$/.test(body.at(-1)) && !/\.md$/i.test(open.path)) body = body.slice(1, -1);
        files.push({ path: open.path, content: `${body.join('\n').trimEnd()}\n` });
      }
      open = null;
    } else if (open?.edit) {
      const which = line.match(PIECE)?.[1];
      if (which === 'OLD') open.changes.push({ OLD: [], NEW: [] });
      if (which) open.now = which; else open.changes.at(-1)?.[open.now].push(line);
    } else if (open) open.lines.push(line);
    else say.push(line);
  }
  return { say: say.join('\n').replace(/\n{3,}/g, '\n\n').trim(), files, edits, unfinished: open?.path || null };
}

// Replaces exact pieces of a file. A piece that is missing or not unique changes nothing: guessing would damage the file.
export function applyEdit(text, changes) {
  if (!changes.length) return { error: 'the change had no OLD and NEW text' };
  for (const c of changes) {
    if (!c.old.trim()) return { error: 'the OLD text was empty' };
    const at = text.indexOf(c.old);
    const shown = JSON.stringify(c.old.length > 80 ? `${c.old.slice(0, 80)}...` : c.old);
    if (at < 0) return { error: `the OLD text ${shown} is not in the file` };
    if (text.indexOf(c.old, at + 1) >= 0) return { error: `the OLD text ${shown} is in the file more than once` };
    text = text.slice(0, at) + c.new + text.slice(at + c.old.length);
  }
  return { text };
}

export function parseJSON(text) {
  const blocks = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const a = text.search(/[[{]/), b = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (a >= 0 && b > a) blocks.push(text.slice(a, b + 1));
  for (const t of blocks.reverse()) { try { return JSON.parse(t); } catch {} }
  return null;
}

function moduleSyntaxError(code) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--check', '--input-type=module', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', () => resolve(null));
    p.on('close', (c) => resolve(c ? err.match(/SyntaxError: .*/)?.[0] || null : null));
    p.stdin.end(code);
  });
}

// Checks that need no AI and never run the project's code: broken syntax and links to files nobody made.
export async function autoCheck(files, known = []) {
  const problems = [];
  const have = new Set([...Object.keys(files), ...known]);
  for (const [name, code] of Object.entries(files)) {
    if (/\.json$/i.test(name) && !/(^|\/)[tj]sconfig[^/]*$/i.test(name)) {
      try { JSON.parse(code); } catch (e) { problems.push({ file: name, problem: `Not valid JSON: ${e.message}` }); }
    } else if (/\.m?js$/i.test(name)) {
      try { new vm.Script(code); } catch (e) {
        const bad = /import|export|await/.test(code) ? await moduleSyntaxError(code) : `SyntaxError: ${e.message}`;
        if (bad) problems.push({ file: name, problem: `Does not parse as JavaScript. ${bad}` });
      }
    } else if (/\.html?$/i.test(name)) {
      const html = code.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => m.match(/^<script\b[^>]*>/i)[0]);
      for (const m of html.matchAll(/<(?:script|link|img|a|source)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"'#?]+)[^"']*["']/gi)) {
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1]) || /[{}$]/.test(m[1])) continue;
        const target = path.posix.normalize(m[1].startsWith('/') ? m[1].slice(1) : path.posix.join(path.posix.dirname(name), m[1]));
        if (target === '.' || target === '' || have.has(target) || have.has(path.posix.join(target, 'index.html'))) continue;
        problems.push({ file: name, problem: `Links to "${m[1]}", which does not exist.` });
      }
    }
  }
  return problems;
}

export const exists = existsSync;

const TYPES = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', md: 'text/plain', txt: 'text/plain', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', wasm: 'application/wasm', mp3: 'audio/mpeg', mp4: 'video/mp4' };
export function mime(name) {
  const type = TYPES[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';
  return /^(text|application\/json)/.test(type) ? `${type}; charset=utf-8` : type;
}

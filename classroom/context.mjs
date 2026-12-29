// Decides which project files an AI gets to see for one step: the files it works on, what those depend on, and a list
// of everything else by name. Sending the whole project every time would cost a lot and hide what matters.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BINARY, cleanPath, listFiles } from '../files.mjs';

// Characters of project files in one prompt.
export const LIMIT = { talk: 40_000, work: 120_000 };
const SMALL = 24_000; // a project up to this size is simply shown whole
const TOO_LONG = 300_000; // a file longer than this is shown by lines, on request
const LIST = 9_000;
const { basename, dirname, extname, join, normalize } = path.posix;

const block = (name, text) => `<<<FILE ${name}>>>\n${text.trimEnd()}\n<<<END>>>`;
const stem = (f) => { const b = basename(f).replace(/\.\w+$/, ''); return b === 'index' || b === '__init__' ? basename(dirname(f)) : b; };

// ---- what is in one file ----

const OUTLINE = [
  [/\.([mc]?[jt]sx?|vue|svelte)$/i, /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([\w$]+)/gm],
  [/\.py$/i, /^(?:async\s+)?(?:def|class)\s+(\w+)/gm],
  [/\.html?$/i, /\sid\s*=\s*["']([\w-]+)["']/gi],
  [/\.(css|scss|less)$/i, /^\s*([.#][\w-]+)/gm],
  [/\.md$/i, /^#+\s+(.{1,40})/gm],
  [/\.json$/i, /^ {0,2}"([\w@/.-]+)"\s*:/gm],
  [/\.sql$/i, /create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?(\w+)/gi],
  [/\.(java|kt|cs|swift|go|rs|rb|php|c|h|cpp|dart|scala)$/i, /^\s*(?:(?:public|private|protected|internal|static|final|pub|open|override|async)\s+)*(?:func|fun|fn|def|class|struct|interface|enum|trait|impl|module|object|protocol|function)\s+(\w+)/gm],
];

class Item {
  constructor(name, text, size = text.length) { this.path = name; this.text = text; this.size = size; }
  get lines() { return this.count ??= this.text === null ? 0 : this.text.trimEnd().split('\n').length; }
  // The names of what the file holds, with the place of each.
  get names() {
    if (this.found) return this.found;
    const rule = this.text && OUTLINE.find(([ext]) => ext.test(this.path));
    const seen = new Map();
    if (rule) for (const m of this.text.matchAll(rule[1])) { if (!seen.has(m[1])) seen.set(m[1], m.index); if (seen.size >= 300) break; }
    return this.found = seen;
  }
  // Everything in the file that could point to another file.
  get links() {
    if (this.pointers) return this.pointers;
    const out = new Set(), text = (this.text || '').slice(0, 300_000);
    for (const m of text.matchAll(/["'`(]([\w@~./-]{2,200})["'`)]/g)) out.add(m[1]);
    if (/\.py$/i.test(this.path)) {
      for (const [, from, names, whole] of text.matchAll(/^\s*(?:from\s+([\w.]+)\s+import\s+([\w, ]+)|import\s+([\w.]+))/gm)) {
        const base = (from || whole).replace(/^\.+/, (d) => (d.length > 1 ? '../'.repeat(d.length - 1) : './')).replace(/(\w)\.(?=\w)/g, '$1/');
        out.add(base);
        for (const n of (names || '').split(',')) if (n.trim()) out.add(join(base, n.trim()));
      }
    }
    return this.pointers = out;
  }
}

const ENDS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte', '.json', '.css', '.scss', '.py', '.html', '/index.js', '/index.mjs', '/index.ts', '/index.tsx', '/index.jsx', '/index.html', '/__init__.py'];

function follow(from, link, has) {
  const plain = link.replace(/^[~@]\//, '');
  for (const start of [join(dirname(from), plain), plain, `src/${plain}`, `public/${plain}`]) {
    const at = normalize(start).replace(/^\/+/, '');
    for (const base of [at, at.replace(/\.[mc]?jsx?$/, '')]) for (const end of ENDS) if (has(base + end)) return base + end;
  }
  return null;
}

// ---- which files matter for a step ----

function rank(all, mine, { needs = [], about = '', intro = false }) {
  const own = new Set(mine), score = new Map();
  const has = (f) => all.has(f) || own.has(f);
  const add = (f, n) => { if (!own.has(f)) score.set(f, (score.get(f) || 0) + n); };
  for (const f of needs) add(f, 300);
  for (const f of mine) for (const l of all.get(f)?.links || []) { const to = follow(f, l, has); if (to) add(to, 200); }
  const stems = new Set(mine.map(stem)), words = new Set(about.match(/[\w$-]+/g)), low = about.toLowerCase(), lowWords = new Set(low.match(/[\w$-]+/g));
  for (const [f, item] of all) {
    if (own.has(f) || item.text === null) continue;
    for (const l of item.links) if (stems.has(stem(l)) && own.has(follow(f, l, has))) { add(f, 150); break; }
    const name = basename(f).toLowerCase();
    if (low.includes(f.toLowerCase())) add(f, 250);
    else if (name.length > 4 && low.includes(name)) add(f, 120);
    else if (stem(f).length > 3 && lowWords.has(stem(f).toLowerCase())) add(f, 60);
    for (const n of item.names.keys()) if (n.length > 4 && /.[A-Z_$\d]/.test(n) && words.has(n)) { add(f, 40); break; }
    if (intro && /^(readme[^/]*|package\.json|pyproject\.toml|requirements\.txt|index\.html|(main|app|server|index)\.\w+)$/i.test(f)) add(f, 100);
  }
  return score;
}

function nameList(all, shown, score) {
  const rest = [...all.values()].filter((x) => !shown.has(x.path)).sort((a, b) => (score.get(b.path) || 0) - (score.get(a.path) || 0) || a.path.localeCompare(b.path));
  const out = [], folders = new Map();
  let used = 0;
  for (const x of rest) {
    const long = x.size > TOO_LONG;
    const size = x.text === null ? 'not shown, because it is not text' : `${x.lines} line${x.lines === 1 ? '' : 's'}${long ? ', very long' : ''}`;
    const room = long ? 1500 : 90;
    let names = '';
    if (used < LIST) for (const [n, at] of x.names) { const next = `${names ? ', ' : ': '}${n}${long ? ` (line ${x.text.slice(0, at).split('\n').length})` : ''}`; if (names.length + next.length > room) { names += ', ...'; break; } names += next; }
    const line = `- ${x.path} (${size})${names}`;
    if (used + line.length > LIST * 1.5) { const d = dirname(x.path); folders.set(d, (folders.get(d) || 0) + 1); continue; }
    out.push(line);
    used += line.length + 1;
  }
  for (const [d, n] of folders) out.push(`- ${n} more file${n > 1 ? 's' : ''} in ${d === '.' ? 'the main folder' : `${d}/`}`);
  return out;
}

// Cuts files into pieces and fills one page after the other, so that together the pages hold every line.
function paginate(items, limit) {
  const pages = [[]];
  let used = 0;
  const put = (piece) => {
    if (used && used + piece.text.length > limit) { pages.push([]); used = 0; }
    pages.at(-1).push(piece);
    used += piece.text.length;
  };
  for (const x of items) {
    if (x.text.length <= limit) { put({ path: x.path, name: x.path, text: x.text }); continue; }
    const lines = x.text.split('\n').flatMap((l) => (l.length > limit ? l.match(new RegExp(`[\\s\\S]{1,${limit}}`, 'g')) : [l]));
    for (let i = 0; i < lines.length;) {
      const from = i;
      for (let n = 0; i < lines.length && (i === from || n + lines[i].length + 1 <= limit); i++) n += lines[i].length + 1;
      put({ path: x.path, name: `${x.path}, lines ${from + 1} to ${i} of ${lines.length}`, text: lines.slice(from, i).join('\n') });
    }
  }
  return pages;
}

export class Shelf {
  constructor(dir) { this.dir = dir; this.known = new Map(); }

  // Every file of the project, with versions that are not saved yet laid over it. text is null for pictures and the like.
  async files(overlay = {}) {
    const all = new Map();
    for (const f of await listFiles(this.dir)) {
      let x = this.known.get(f.path);
      if (!x || x.size !== f.size || x.time !== f.time) {
        const text = BINARY.test(f.path) || f.size > 5_000_000 ? null : await fs.readFile(path.join(this.dir, f.path), 'utf8');
        x = new Item(f.path, text?.slice(0, 5000).includes('\0') ? null : text, f.size);
        x.time = f.time;
        this.known.set(f.path, x);
      }
      all.set(f.path, x);
    }
    for (const [f, text] of Object.entries(overlay)) all.set(f, new Item(f, text));
    return all;
  }

  // must: the files this step is about. needs: files of other parts it builds on. about: the words that describe the step.
  // split: every line of the must files has to be read, so what does not fit goes on a next page.
  // Returns [{ text, files }], one entry unless split needs more.
  async pages({ must = [], needs = [], about = '', intro = false, overlay = {}, limit = LIMIT.work, split = false } = {}) {
    const all = await this.files(overlay);
    const items = must.map((f) => all.get(f)).filter((x) => x && x.text !== null && (split || x.text.length <= TOO_LONG));
    const pages = split ? paginate(items, Math.floor(limit * 0.8)) : [items.map((x) => ({ path: x.path, name: x.path, text: x.text }))];
    const small = [...all.values()].reduce((n, x) => n + (x.text?.length || 0), 0) <= SMALL;
    return pages.map((pieces, i) => {
      const mine = split && pages.length > 1 ? [...new Set(pieces.map((x) => x.path))] : must;
      const score = rank(all, mine, { needs, about, intro });
      const shown = new Set(mine.filter((f) => pieces.some((x) => x.path === f)));
      let used = pieces.reduce((n, x) => n + x.text.length, 0);
      const extra = [];
      for (const x of [...all.values()].filter((o) => o.text !== null && !shown.has(o.path) && (small || score.has(o.path))).sort((a, b) => (score.get(b.path) || 0) - (score.get(a.path) || 0) || a.path.localeCompare(b.path))) {
        if (used + x.text.length > limit) continue;
        used += x.text.length;
        shown.add(x.path);
        extra.push(block(x.path, x.text));
      }
      const others = nameList(all, shown, score);
      const body = pieces.map((x) => block(x.name, x.text)).join('\n');
      const text = [
        split && body ? `The files to check${pages.length > 1 ? `, page ${i + 1} of ${pages.length}` : ''}:\n${body}` : '',
        extra.length || (!split && body) ? `${split ? 'Files they depend on or are used by' : 'Project files that matter here'}, complete:\n${[split ? '' : body, ...extra].filter(Boolean).join('\n')}` : '',
        !all.size ? 'The project folder is still empty.' : '',
        others.length ? `Other files in the project, by name:\n${others.join('\n')}\nIf you can not do this well without seeing one of them, reply with this line and nothing else: NEED: path, path\nFor a long file you can ask for lines: NEED: path:100-250` : '',
      ].filter(Boolean).join('\n\n');
      return { text, files: [...new Set(pieces.map((x) => x.path))] };
    });
  }

  async show(options) { return (await this.pages(options))[0].text; }

  // What an AI asked for. Only files on the list can be had, so hidden files and files outside the project stay out of reach.
  async more(wanted, overlay = {}, limit = LIMIT.work) {
    const all = await this.files(overlay), out = [];
    let left = limit;
    for (const w of wanted.slice(0, 20)) {
      const [, name, from, to] = w.match(/^(.*?)(?::(\d+)(?:-(\d+))?)?$/);
      const f = cleanPath(name.replace(/\/$/, ''));
      const x = f && all.get(f);
      if (!x) {
        const inside = f ? [...all.keys()].filter((k) => k.startsWith(`${f}/`)) : [];
        out.push(inside.length ? `Files in ${f}: ${inside.slice(0, 200).join(', ')}` : `There is no file "${name}" in the project.`);
        continue;
      }
      if (x.text === null) { out.push(`${f} is not a text file.`); continue; }
      const lines = x.text.trimEnd().split('\n');
      const a = Math.max(1, Number(from) || 1), end = Math.min(lines.length, Number(to) || (from ? a + 200 : lines.length));
      let b = a - 1, used = 0;
      while (b < end && used + lines[b].length + 1 <= left) used += lines[b++].length + 1;
      left -= used;
      if (b < a) { out.push(`There was no room left for ${f}${lines[a - 1]?.length > limit ? ', because its lines are too long' : ''}.`); continue; }
      out.push(block(a === 1 && b === lines.length ? f : `${f}, lines ${a} to ${b} of ${lines.length}`, lines.slice(a - 1, b).join('\n')));
      if (b < end) out.push(`The rest of ${f} did not fit.`);
    }
    return out.join('\n');
  }
}

// The files an AI asks for instead of answering, or null when the reply is an answer.
export function wanted(reply) {
  if (!/^[^A-Za-z0-9]*NEED:/.test(reply) || /<<<(FILE|EDIT)/.test(reply)) return null;
  const list = [...reply.matchAll(/^[^A-Za-z0-9\n]*NEED:(.+)$/gm)].flatMap((m) => m[1].split(',')).map((x) => x.trim().replace(/^["'`*]+|["'`*.]+$/g, '')).filter(Boolean);
  return list.length ? list : null;
}

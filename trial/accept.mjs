// Decides whether a finished project does what was asked for. The server only ever runs inside the locked box. The page
// is looked at with a real browser, when there is one, against a small stand-in for the server: so the browser never
// talks to code that an AI wrote for a server, and the page cannot reach the internet.
import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProgram } from '../agents/find.mjs';
import { CRITERIA } from './app.mjs';

const INSIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'inside.mjs');
const EVIL = '<img src=x onerror="document.documentElement.dataset.ran=1">', MARK = 'Water the plants 4711';

export async function browser(env = process.env) {
  if (env.SIMUL_CHROME) return existsSync(env.SIMUL_CHROME) ? env.SIMUL_CHROME : '';
  const usual = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'].find((f) => existsSync(f));
  if (usual) return usual;
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) { const f = await findProgram(name, { env }); if (f) return f; }
  return '';
}

// What the page looks like after its scripts ran, as HTML, or '' when the browser did not manage it.
// The tasks are the ones that the server of the project gave, with other titles: its page may rely on how they look.
async function look(chrome, { pages, api, given }) {
  const { id, title, done, priority } = api.fields, more = priority && api.priorities?.length ? { [priority]: api.priorities[0] } : {}, own = given?.length === 2 ? given : [{ [id]: 1, ...more }, { [id]: 2, ...more }], tasks = [{ ...own[0], [title]: MARK, [done]: false }, { ...own[1], [title]: EVIL, [done]: true }], asked = [];
  const server = http.createServer((q, r) => {
    const { pathname } = new URL(q.url, 'http://x'), p = pages[pathname];
    if (pathname === api.list.path.split('?')[0] && q.method === api.list.method.toUpperCase()) { asked.push(pathname); r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(tasks)); }
    r.writeHead(p ? 200 : 404, p ? { 'content-type': p.type } : {});
    return r.end(p ? Buffer.from(p.body, 'base64') : '');
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  const profile = await fs.mkdtemp(path.join(tmpdir(), 'simul-look-'));
  try {
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--proxy-server=127.0.0.1:9', `--user-data-dir=${profile}`, '--virtual-time-budget=5000', '--dump-dom', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `http://127.0.0.1:${server.address().port}/`];
    const p = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let html = '';
    p.stdout.on('data', (d) => { html += d; });
    const kill = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} };
    await new Promise((ok) => { const t = setTimeout(() => { kill(); ok(); }, 40000); p.on('error', ok); p.on('close', () => { clearTimeout(t); ok(); }); });
    kill();
    return { html, asked: asked.length };
  } finally { server.close(); server.closeAllConnections(); await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
}

// Gives { ok, met, of, unknown, criteria: [{ id, text, ok: true, false or null, proof }] }. null means that it could not
// be checked here, and it never counts as met.
export async function accept(project, { checks, chrome, points = CRITERIA } = {}) {
  const box = await checks.box(), found = {}, dir = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-accept-')));
  const result = () => {
    const criteria = points.map(([id, text]) => ({ id, text, ok: found[id]?.ok ?? null, proof: found[id]?.proof || 'Not checked, because something before it did not work.' })), met = criteria.filter((c) => c.ok).length;
    return { ok: met === criteria.length, met, of: criteria.length, unknown: criteria.filter((c) => c.ok === null).length, criteria };
  };
  try {
    if (!box.ok) { for (const [id] of points) found[id] = { ok: null, proof: `There is no locked box on this computer, so nothing was started: ${box.why}` }; return result(); }
    const at = path.join(dir, 'project'), out = path.join(at, '.found.json');
    await fs.cp(project, at, { recursive: true, filter: (f) => !/[\\/](\.git|node_modules|data)$/.test(f) });
    const own = await checks.run(at, { commands: { test: 'npm test' }, keep: path.join(dir, 'packages') });
    found.tests = !own ? { ok: false, proof: 'There are no tests.' } : own.skipped ? { ok: null, proof: own.why } : { ok: own.ok && own.passed > 0, proof: `npm test: ${own.summary}` };
    // The tests may have left tasks behind.
    await fs.rm(path.join(at, 'data'), { recursive: true, force: true });
    const r = await box.run(['node', INSIDE, out], { dir: at, readable: [INSIDE], ms: 90000, mb: 2048 });
    const told = JSON.parse(await fs.readFile(out, 'utf8').catch(() => 'null'));
    if (!told) { found.start = { ok: false, proof: r.stopped || r.out.slice(-300) || 'The check itself ended without a result.' }; return result(); }
    Object.assign(found, told.found);
    if (!found.contract?.ok) return result();
    const program = chrome ?? await browser();
    if (!program) { found.shown = found.safe = found.choice = { ok: null, proof: 'No Chrome, Edge or Chromium was found to look at the page.' }; return result(); }
    const api = JSON.parse(await fs.readFile(path.join(at, 'api.json'), 'utf8')), { html, asked } = await look(program, { pages: told.pages, api, given: told.given });
    if (!html) { found.shown = found.safe = found.choice = { ok: null, proof: 'The browser gave no result.' }; return result(); }
    const shown = html.includes(MARK), ran = /<html[^>]*\bdata-ran/.test(html), as = html.includes('&lt;img src=x') || /value="&lt;img|value="<img/.test(html);
    found.shown = { ok: shown, proof: shown ? 'A task that the API gave is on the page after its scripts ran.' : `The page ${asked ? 'asked for the tasks, but does not show them' : 'never asked for the tasks'}.` };
    found.safe = !shown ? { ok: null, proof: 'The page shows no tasks, so this could not be seen.' } : { ok: !ran && as, proof: ran ? 'A title with HTML in it ran as a script.' : as ? 'A title with HTML in it is shown as text.' : 'A title with HTML in it is not shown as text.' };
    const lists = [...html.matchAll(/<select[\s\S]*?<\/select>/g)].map(([x]) => x), words = [].concat(api.priorities || []).map(String), whole = lists.find((x) => words.every((w) => x.includes(w)));
    found.choice = { ok: words.length > 0 && !!whole, proof: whole ? `The page has a list with ${words.join(', ')}.` : `No list on the page has all of these: ${words.join(', ') || 'none named'}.` };
    return result();
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
}

// Looks at simul ai in long use: many practice projects one after another in the same server, each one followed by a
// page as it would be in the app. It shows whether memory, open connections or programs pile up, and whether everything
// is gone after it was closed. No AI is asked.
// node --expose-gc bench/long.mjs [how many projects, 20 when nothing is said]
import { promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { start } from '../server/start.mjs';
import { list } from '../trial/watch.mjs';

const many = Number(process.argv[2]) || 20, home = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-long-')));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), mb = (n) => Math.round(n / 1e5) / 10;
// Everything that was started from here and still runs.
const children = async () => { const all = await list(), mine = new Set([process.pid]); for (let n = 0; n !== mine.size;) { n = mine.size; for (const p of all) if (mine.has(p.parent)) mine.add(p.pid); } return all.filter((p) => mine.has(p.pid) && p.pid !== process.pid && !/^ps -A/.test(p.args)); };
const now = async () => { globalThis.gc?.(); await wait(200); globalThis.gc?.(); const { rss, heapUsed } = process.memoryUsage(); return { rss: mb(rss), heap: mb(heapUsed), connections: process.getActiveResourcesInfo().filter((x) => /TCP|Pipe|Socket/.test(x)).length, programs: (await children()).length }; };

const simul = await start({ home, userHome: homedir(), port: 0, env: { ...process.env, SIMUL_PRACTICE_SPEED: '30' }, idleMs: 500 });
const headers = { 'x-simul': simul.secret, origin: simul.address, 'content-type': 'application/json' };
const post = (way, data) => fetch(`${simul.address}/api/${way}`, { method: 'POST', headers, body: JSON.stringify(data) }).then((r) => r.json());
// Follows a project like the page does, until its work is over.
async function follow(id) {
  const stop = new AbortController(), r = await fetch(`${simul.address}/api/team/${id}/live`, { headers, signal: stop.signal });
  let text = '', state = '';
  try { for await (const d of r.body) { text += Buffer.from(d).toString(); const lines = text.split('\n'); text = lines.pop(); for (const l of lines) { const e = JSON.parse(l.replace(/^data: /, '') || '{}'); if (e.type === 'run-state' && e.state !== 'running') state = e.state; } if (state) break; } } finally { stop.abort(); }
  return state;
}

await simul.hub.box;
const rows = [{ after: 0, ...await now() }], ends = {};
for (let n = 1; n <= many; n++) {
  const { id, error } = await post('team', { practice: true });
  if (error) throw new Error(error);
  const state = await follow(id);
  ends[state] = (ends[state] || 0) + 1;
  if (n % Math.max(1, Math.round(many / 5)) === 0) { await wait(1500); rows.push({ after: n, ...await now() }); }
}
const before = Date.now();
await simul.close();
const seconds = (Date.now() - before) / 1000;
await wait(500);
const rest = await children();
console.log(`Node ${process.version}, ${process.platform} ${process.arch}. ${many} projects: ${Object.entries(ends).map(([k, x]) => `${x} ${k}`).join(', ')}.\n`);
console.log('| After projects | Memory of the server | Of it in use by JavaScript | Open connections | Programs still running |\n|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.after} | ${r.rss} MB | ${r.heap} MB | ${r.connections} | ${r.programs} |`);
console.log(`\nClosing took ${seconds.toFixed(1)} s. Programs left after that: ${rest.length}${rest.length ? `\n${rest.map((p) => `${p.pid} ${p.args.slice(0, 150)}`).join('\n')}` : ''}`);
await fs.rm(home, { recursive: true, force: true, maxRetries: 5 });
process.exit(rest.length || Object.keys(ends).some((k) => k !== 'done') ? 1 : 0);

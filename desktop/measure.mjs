// Measures the desktop app: how fast it opens, how fast it finds the agents, how much memory it needs, and what it does
// while nobody uses it. It takes a folder of its own, so no project and no choice of the user is touched, and no AI is asked.
//   npm run measure                      three times, with one minute without use
//   npm run measure -- --times 5 --idle 600 --app "/Applications/simul ai.app/Contents/MacOS/simul ai"
// On a Linux computer without a screen: xvfb-run -a npm run measure
import { spawn } from 'node:child_process';
import { mkdtempSync, promises as fs, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { list, memoryOf } from '../trial/watch.mjs';

const args = process.argv.slice(2), get = (k, usual) => (args.includes(k) ? args[args.indexOf(k) + 1] : usual), wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const packed = get('--app', ''), times = +get('--times', 3), idle = +get('--idle', 60);
// Linux tells the computing time in whole seconds in "ps", and in hundredths here.
const busy = async (p) => { const s = process.platform === 'linux' && await fs.readFile(`/proc/${p.pid}/stat`, 'utf8').catch(() => ''); if (!s) return p.cpu; const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return (+f[11] + +f[12]) / 100; };
const kind = (p) => (/server\.mjs/.test(p.args) ? 'simul ai itself' : p.args.match(/--type=([\w-]+)/)?.[1]?.replace('renderer', 'the page').replace('gpu-process', 'graphics').replace(/^utility$/, 'network') || (/zygote/.test(p.args) ? 'zygote' : 'the window'));

async function family(root) {
  const all = await list(), mine = new Set([root]);
  for (let n = 0; n !== mine.size;) { n = mine.size; for (const p of all) if (mine.has(p.parent)) mine.add(p.pid); }
  return all.filter((p) => mine.has(p.pid) && !/^(ps -A|\/usr\/bin\/top -l)|<defunct>$/.test(p.args));
}
async function look(root) {
  const all = await family(root), m = await memoryOf(all.map((p) => p.pid)), parts = {};
  for (const p of all) parts[kind(p)] = (parts[kind(p)] || 0) + (m.mb.get(p.pid) || 0);
  return { memory: [...m.mb.values()].reduce((a, b) => a + b, 0), simple: all.reduce((n, p) => n + p.mb, 0), way: m.way, programs: all.length, parts, cpu: (await Promise.all(all.map(busy))).reduce((a, b) => a + b, 0) };
}

const rows = [];
for (let i = 0; i < times; i++) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'simul-measure-'))), { NODE_OPTIONS, ...env } = process.env;
  const home = process.env.SIMUL_MEASURE_HOME || dir, before = Date.now();
  // The finished app refuses a debugger for its main program, so both kinds are watched through their window.
  const app = spawn(packed || createRequire(import.meta.url)('electron'), [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--remote-debugging-port=0', `--user-data-dir=${path.join(dir, 'data')}`, ...(packed ? [] : [import.meta.dirname])], { env: { ...env, HOME: home, SIMUL_HOME: path.join(dir, 'projects'), PORT: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const root = app.pid, since = () => (Date.now() - before) / 1000, ended = new Promise((r) => { app.once('exit', r); });
  let out = '', page;
  const door = new Promise((r, no) => { app.stderr.on('data', (d) => { out += d; const m = out.match(/DevTools listening on (ws:\S+)/); if (m) r(m[1]); }); app.once('error', no); app.once('exit', () => no(new Error(`The app ended by itself. ${out.slice(-500)}`))); setTimeout(no, 30e3, new Error(`The app did not open in 30 seconds. ${out.slice(-500)}`)).unref(); });
  try {
    const window = await chromium.connectOverCDP(await door);
    while (!(page = window.contexts()[0].pages()[0])) { if (since() > 30) throw new Error('The app opened no window in 30 seconds.'); await wait(20); }
    await page.waitForSelector('.mates .mate', { timeout: 30e3 });
    const page1 = since();
    await page.waitForFunction(() => document.querySelector('.mates .mate .dot'), null, { timeout: 30e3 });
    const one = since();
    await page.waitForFunction(() => document.querySelectorAll('.mates .mate .dot').length >= 3, null, { timeout: 30e3 });
    const all = since();
    await wait(3000);
    const a = await look(root);
    await wait(idle * 1000);
    const b = await look(root);
    rows.push({ page: page1, one, all, open: a, idle: b, cpu: ((b.cpu - a.cpu) / idle) * 100 });
  } finally {
    const t = Date.now(), mine = (await family(root)).map((p) => p.pid);
    // As a user ends it: by closing the window, on a Mac with "Quit".
    if (process.platform === 'darwin' || !page) app.kill('SIGTERM'); else page.evaluate(() => window.close()).catch(() => {});
    if (await Promise.race([ended.then(() => false), wait(25e3).then(() => true)])) app.kill('SIGKILL');
    const left = (await list()).filter((p) => mine.includes(p.pid) && !/<defunct>$/.test(p.args));
    if (rows[i]) Object.assign(rows[i], { quit: (Date.now() - t) / 1000, left: left.length });
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

const n = (x, d = 1) => x.toFixed(d), middle = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const line = (name, f, d) => { const xs = rows.map(f); console.log(`${name.padEnd(44)} ${n(middle(xs), d).padStart(8)}   (${n(Math.min(...xs), d)} to ${n(Math.max(...xs), d)})`); };
console.log(`${rows.length} times. The middle value, then the lowest and the highest.`);
line('Seconds until the page is there', (r) => r.page, 2); line('Seconds until the first agent is found', (r) => r.one, 2); line('Seconds until all agents are found', (r) => r.all, 2);
line(`MB after opening, ${rows[0].open.way}`, (r) => r.open.memory, 0); line('   the old way, shared memory several times', (r) => r.open.simple, 0);
line(`MB after ${idle} seconds without use`, (r) => r.idle.memory, 0); line('   the old way', (r) => r.idle.simple, 0);
for (const k of Object.keys(rows[0].idle.parts)) line(`   ${k}`, (r) => r.idle.parts[k] || 0, 0);
line('Percent of one processor while idle', (r) => r.cpu, 2); line('Programs', (r) => r.idle.programs, 0); line('Seconds to quit', (r) => r.quit, 2); line('Programs left behind', (r) => r.left, 0);
process.exit(0); // the connection to the last window would hold this program for a while

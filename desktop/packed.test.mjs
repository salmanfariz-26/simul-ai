// The app as somebody gets it: the packed program for this computer, with everything it brings along and nothing of this
// folder. It is started with a new home folder, builds the example with the practice team, and ends.
// npm run build, then npm run try. On a Linux computer without a screen: xvfb-run -a npm run try
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

const { platform, arch } = process, WINDOWS = platform === 'win32', MAC = platform === 'darwin', DIST = path.join(import.meta.dirname, 'dist'), more = arch === 'x64' ? '' : `-${arch}`;
const PROGRAM = process.env.SIMUL_PACKED || path.join(DIST, ...(MAC ? [`mac${more}`, 'simul ai.app', 'Contents', 'MacOS', 'simul ai'] : WINDOWS ? [`win${more}-unpacked`, 'simul ai.exe'] : [`linux${more}-unpacked`, 'simul-ai']));
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => { setTimeout(r, 100); }); } throw new Error('waited too long'); };

// The tests of a project need npm, and many people have none. So the app brings its own, beside its Node.
test('the packed app brings a Node and an npm that work', () => {
  const parts = path.join(path.dirname(PROGRAM), ...(MAC ? ['..', 'Resources'] : ['resources']), 'node', ...(WINDOWS ? [] : ['bin'])), env = { ...process.env, NODE_OPTIONS: '', PATH: [parts, process.env.PATH].join(path.delimiter) };
  for (const name of ['node', 'npm', 'npx']) {
    const file = path.join(parts, WINDOWS ? { node: 'node.exe', npm: 'npm.cmd', npx: 'npx.cmd' }[name] : name), r = spawnSync(WINDOWS ? `"${file}"` : file, ['--version'], { env, encoding: 'utf8', shell: WINDOWS, timeout: 30e3 });
    assert.match(r.stdout || '', /^v?\d+\.\d+/, `${name}: ${r.error?.message || r.stderr}`);
  }
});

test('the packed app starts, a practice team finishes a project in it, and nothing of it is left running', { timeout: 180e3 }, async (t) => {
  assert.ok(existsSync(PROGRAM), `${PROGRAM} is not there. "npm run build" makes it.`);
  // A home folder with a blank in its name, as many people have one.
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'simul-packed-'))), home = path.join(top, 'My home');
  t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  mkdirSync(home);
  const { NODE_OPTIONS, ...env } = process.env;
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(home, 'config'), SIMUL_HOME: path.join(home, 'My projects'), PORT: '0', SIMUL_PRACTICE_SPEED: '6' });
  const p = spawn(PROGRAM, [...(platform === 'linux' && process.getuid() === 0 ? ['--no-sandbox'] : []), '--remote-debugging-port=0', `--user-data-dir=${path.join(home, 'data')}`, `--log-net-log=${path.join(home, 'net.json')}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  const ended = new Promise((r) => { p.once('exit', (code, signal) => r(code ?? signal)); });
  t.after(async () => { p.kill('SIGKILL'); await ended; });

  const [, ws] = await until(() => out.match(/DevTools listening on (ws:\S+)/), 60e3), browser = await chromium.connectOverCDP(ws);
  const page = await until(() => browser.contexts()[0].pages()[0], 30e3);
  // It failed here once on a Mac, right after the build, and nothing told why. So what is seen instead is told now.
  await page.waitForSelector('.mates .mate', { timeout: 60e3 }).catch(async (e) => { throw new Error(`${e.message}\nAt ${new URL(page.url()).origin}: ${(await page.innerText('body').catch((x) => x.message)).slice(0, 600)}\n${out.slice(-1500)}`); });
  const address = new URL(page.url()).origin;
  assert.doesNotMatch(out, /Failed to load URL/, 'also the page that is there while it starts');
  await page.click('text=Start the practice run');
  await page.waitForSelector('text=The team has finished.', { timeout: 90e3 });
  await page.click('.tabs >> text=Tests');
  const tests = await page.innerText('.pane');
  t.diagnostic(tests.replace(/\s+/g, ' ').slice(0, 500));
  // Without a locked box, as on Windows, nothing is run, and that is said.
  if (!WINDOWS) assert.match(tests, /7 tests passed/);

  const { pid } = JSON.parse(readFileSync(path.join(home, 'My projects', '.agents', 'open.json'), 'utf8'));
  // As a user ends it: by closing the window, on a Mac with "Quit".
  if (MAC) p.kill('SIGTERM'); else await page.evaluate(() => window.close()).catch(() => {});
  assert.equal(await Promise.race([ended, new Promise((r) => { setTimeout(r, 30e3, 'still open').unref(); })]), 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the program behind the window ended too');
  assert.ok(!readdirSync(path.join(home, 'My projects', '.agents')).includes('open.json'), 'and in order');
  // The window wrote down every address that it asked. There is none but simul ai itself.
  const asked = new Set(readFileSync(path.join(home, 'net.json'), 'utf8').match(/"url":"[^"]+"/g).map((u) => new URL(u.slice(7, -1)).origin));
  assert.deepEqual([...asked], [address]);
});

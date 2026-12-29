// The desktop app from the outside: the real Electron, the real window and the real simul ai behind it. Only the dialogs
// and the messages of the system are caught, because nobody is there to click on them.
// On a Linux computer without a screen: xvfb-run -a node --test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, promises as fs, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { _electron as electron } from 'playwright-core';

const HERE = import.meta.dirname, ELECTRON = createRequire(import.meta.url)('electron'), made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error('waited too long'); };

// The three agents are the stand-ins of the other tests, so the programs of this computer are left alone.
const FAKES = Object.fromEntries([['SIMUL_AGY_BIN', 'agy'], ['SIMUL_CLAUDE_BIN', 'claude'], ['SIMUL_CODEX_BIN', 'codex']].map(([k, f]) => [k, path.join(HERE, '..', 'test', 'fakes', `${f}.mjs`)]));
const settings = (dir) => {
  const { NODE_OPTIONS, ...env } = process.env; // Electron does not know every option of Node
  return { ...env, ...FAKES, HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: path.join(dir, 'config'), SIMUL_HOME: path.join(dir, 'projects'), PORT: '0', SIMUL_PRACTICE_SPEED: '6' };
};

async function open(t, dir) {
  if (!dir) { dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'simul-desk-'))); made.push(dir); }
  const rights = process.platform === 'linux' ? ['--no-sandbox'] : [];
  const app = await electron.launch({ executablePath: ELECTRON, args: [...rights, `--user-data-dir=${path.join(dir, 'data')}`, HERE], env: settings(dir) });
  const program = app.process(), ended = new Promise((r) => { program.once('exit', r); });
  t.after(async () => { program.kill('SIGKILL'); await ended; });
  // What the system would show is written down here instead. answer: the button that somebody presses.
  await app.evaluate(({ dialog, Notification, shell }) => {
    globalThis.seen = { asked: [], told: [], opened: [], files: [], answer: 0, folder: '' };
    dialog.showMessageBox = async (...x) => { const o = x.at(-1); seen.asked.push(`${o.message}: ${o.detail} [${o.buttons}]`); return { response: seen.answer }; };
    dialog.showOpenDialog = async () => ({ filePaths: seen.folder ? [seen.folder] : [] });
    shell.openExternal = async (url) => { seen.opened.push(url); };
    shell.openPath = async (file) => { seen.files.push(file); return ''; };
    Notification.isSupported = () => true;
    Notification.prototype.show = function show() { seen.told.push({ title: this.title, body: this.body }); seen.last = this; };
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.mates .mate', { timeout: 30000 });
  return { app, page, dir, ended, seen: () => app.evaluate(() => ({ ...seen, last: undefined })), quit: () => app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 10); }) };
}

test('the window shows simul ai, picks folders, and opens other pages outside', async (t) => {
  const { app, page, dir, ended, seen, quit } = await open(t);
  assert.match(page.url(), /^http:\/\/localhost:\d+\/$/, 'the pass word is not left in the address');
  assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process, Object.keys(window.simulApp)]), ['undefined', 'undefined', ['folder']]);
  await page.click('text=New task');
  await page.click('text=Work in a folder I already have');
  await app.evaluate((_, d) => { seen.folder = d; }, dir);
  await page.click('text=Choose…');
  await until(async () => await page.inputValue('[aria-label="Folder"]') === dir);
  await page.evaluate(() => { window.open('https://example.com/a'); window.open('file:///etc/passwd'); location.href = 'https://example.com/b'; });
  await until(async () => (await seen()).opened.length === 2);
  assert.deepEqual((await seen()).opened, ['https://example.com/a', 'https://example.com/b'], 'only web pages, and in the browser');
  assert.equal(app.windows().length, 1);
  // An address is seen by everybody who looks at the list of running programs, so the pass word goes another way.
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu.items).find((i) => i.label === 'Open in the browser').click());
  const s = await seen();
  assert.deepEqual([s.opened.length, s.files], [2, [path.join(dir, 'projects', '.agents', 'open.html')]]);
  await quit();
  assert.equal(await ended, 0);
  assert.deepEqual(await fs.readdir(path.join(dir, 'projects', '.agents')).then((all) => all.filter((f) => f === 'open.json')), [], 'simul ai behind it ended in order');
});

test('it asks before it stops a team, and says when the team is finished', async (t) => {
  const { app, page, dir, ended, seen, quit } = await open(t);
  await page.click('text=Start the practice run');
  await page.click('text=Options');
  await page.click('text=Run controls');
  await page.waitForSelector('text=Being built', { timeout: 60000 });
  await quit();
  await until(async () => (await seen()).asked.length === 1);
  assert.match((await seen()).asked[0], /^The team is still working: .*"Task manager".*you can continue it later\. \[Keep working,Stop the work and quit\]$/);
  // "Keep working" was pressed, so everything goes on. Somebody who does something else now hears about the end.
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => false; });
  await page.evaluate(() => { location.hash = ''; });
  const [told] = await until(async () => { const { told: all } = await seen(); return all.length && all; }, 60000);
  assert.equal(told.title, 'The team has finished');
  assert.match(told.body, /^Task manager: /);
  await app.evaluate(() => { seen.last.emit('click'); });
  await page.waitForURL(/#team\/task-manager$/);
  // The report is saved like any download. Here the window for the place is answered by the test.
  const file = path.join(dir, 'report.md');
  await app.evaluate(({ session }, to) => { session.defaultSession.once('will-download', (_, item) => { seen.name = item.getFilename(); item.setSavePath(to); }); }, file);
  await page.click('.tabs >> text=Report');
  await page.click('text=Save report');
  assert.match(await until(() => fs.readFile(file, 'utf8').catch(() => '')), /practice run/);
  assert.match((await seen()).name, /\.md$/);
  await quit();
  assert.equal(await ended, 0);
  assert.equal((await seen().catch(() => null)), null);
});

test('when simul ai ends by itself it is started again, and the page goes on', async (t) => {
  const { page, dir, ended, quit } = await open(t), where = () => fs.readFile(path.join(dir, 'projects', '.agents', 'open.json'), 'utf8').then(JSON.parse).catch(() => ({}));
  const before = (await where()).pid;
  process.kill(before, 'SIGKILL');
  await until(async () => { const { pid } = await where(); return pid && pid !== before; });
  await page.waitForSelector('.mates .mate', { timeout: 30000 });
  await page.waitForFunction(() => !document.body.textContent.includes('is not running'), null, { timeout: 30000 });
  await quit();
  assert.equal(await ended, 0);
});

test('one that was started from a Terminal is shown, not started twice, and not stopped either', async (t) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'simul-desk-')));
  made.push(dir);
  const cli = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env: { ...settings(dir), SIMUL_NO_BROWSER: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => cli.kill('SIGKILL'));
  let out = '';
  cli.stdout.on('data', (d) => { out += d; });
  const [, address] = await until(() => out.match(/(http:\/\/localhost:\d+)\/#open/));
  const { page, ended, quit } = await open(t, dir);
  assert.equal(new URL(page.url()).origin, address);
  await quit();
  assert.equal(await ended, 0);
  assert.equal((await fetch(address)).status, 200);
});

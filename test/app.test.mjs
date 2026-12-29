// simul ai as the desktop app starts it: without a Terminal, with a line to the window, and with the short PATH that
// programs get when they are started with a double-click.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { shellPath } from '../agents/find.mjs';
import { inTerminal } from '../server/terminal.mjs';
import { folder } from './fakes/folder.mjs';

// Windows has other shells and windows, so only the parts about them are left out there.
const WINDOWS = process.platform === 'win32', elsewhere = WINDOWS && 'about the shells of Linux and macOS';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const program = async (file, code) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, code, { mode: 0o755 }); return file; };

// Starts simul ai like the app does. heard: what it told the app so far.
async function app(t, { dir = folder('app'), env = {} } = {}) {
  const home = path.join(dir, 'simul');
  const p = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...(WINDOWS ? { ...process.env, USERPROFILE: dir } : { PATH: '/usr/bin:/bin', SHELL: '/bin/sh' }), HOME: dir, SIMUL_HOME: home, PORT: '0', SIMUL_PRACTICE_SPEED: '150', ...env } });
  const heard = [], waiting = new Set();
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  p.on('message', (m) => { heard.push(m); for (const w of waiting) w(); });
  const ended = new Promise((r) => { p.on('exit', (code) => r(code)); });
  t.after(() => { p.kill('SIGKILL'); });
  const hears = (f, ms = 20000) => new Promise((ok, no) => {
    const timer = setTimeout(() => { waiting.delete(look); no(new Error(`waited too long, heard ${JSON.stringify(heard).slice(0, 600)} ${out.slice(0, 600)}`)); }, ms);
    const look = () => { const m = heard.find(f); if (m) { clearTimeout(timer); waiting.delete(look); ok(m); } };
    waiting.add(look);
    look();
  });
  const open = await hears((m) => m.type === 'open' || m.type === 'trouble');
  const [address, secret] = (open.url || '').split('/#open=');
  const post = async (way, body = {}) => (await fetch(`${address}/api/${way}`, { method: 'POST', headers: { 'x-simul': secret, origin: address }, body: JSON.stringify(body) })).json();
  return { p, dir, home, heard, hears, ended, open, address, secret, post, get out() { return out; } };
}

describe('simul ai inside the app', { concurrency: 4 }, () => {
  test('it tells the window where the page is, and writes the pass word nowhere', async (t) => {
    const a = await app(t);
    assert.equal(a.open.type, 'open');
    assert.equal((await fetch(a.address)).status, 200);
    assert.equal((await fetch(`${a.address}/api/setup`, { headers: { 'x-simul': a.secret } })).status, 200);
    assert.ok(!a.out.includes(a.secret), 'what it writes goes into a file that people send to others when something is wrong');
    a.p.send({ type: 'close' });
    assert.equal(await a.ended, 0);
  });

  test('it ends by itself when the window is gone, however that happened', async (t) => {
    const a = await app(t);
    a.p.disconnect();
    assert.equal(await a.ended, 0);
    await assert.rejects(fetch(a.address));
  });

  test('the app hears which teams are at work, and when one of them is finished or needs the user', async (t) => {
    const a = await app(t), { id } = await a.post('team', { practice: true });
    const begun = await a.hears((m) => m.type === 'work' && m.working.length);
    assert.deepEqual(begun.working, [{ id, title: 'Task manager' }]);
    assert.equal(begun.tell, undefined, 'nobody needs a message when the work begins');
    const end = await a.hears((m) => m.type === 'work' && m.tell, 60000);
    assert.equal(end.tell.way, `team/${id}`);
    assert.equal(end.tell.title, 'The team has finished');
    assert.match(end.tell.text, /^Task manager: .{5,}/);
    assert.deepEqual(a.heard.at(-1).working, []);
    a.p.send({ type: 'close' });
    assert.equal(await a.ended, 0);
  });

  test('a second start finds the first one, and does not touch its projects', async (t) => {
    const a = await app(t), b = await app(t, { dir: a.dir });
    assert.deepEqual([b.open.url, b.open.other], [a.open.url, true]);
    assert.equal(await b.ended, 0);
    assert.equal((await fetch(a.address)).status, 200, 'the first one goes on');
    a.p.kill('SIGKILL');
    await a.ended;
    const c = await app(t, { dir: a.dir });
    assert.equal(c.open.other, undefined, 'what a crash left behind does not stand in the way');
    assert.equal(c.secret, a.secret);
  });

  test('when it cannot start, the app hears why', async (t) => {
    const dir = folder('app');
    await fs.writeFile(path.join(dir, 'simul'), 'a file where the folder should be');
    const a = await app(t, { dir });
    assert.equal(a.open.type, 'trouble');
    assert.ok(a.open.text);
    assert.equal(await a.ended, 1);
  });
});

describe('the PATH of somebody who started an app with a double-click', { concurrency: 4, skip: elsewhere }, () => {
  const shell = async (code) => program(path.join(folder('shell'), 'fakesh'), `#!/bin/sh\n${code}\n`);

  test('is the one that their own shell knows', async () => {
    const file = await shell('echo "Welcome back"; PATH="/opt/tools/bin:/usr/bin"; export PATH; shift; eval "$@"; echo bye');
    assert.equal(await shellPath({ shell: file, env: { PATH: '/usr/bin:/bin', HOME: '/' } }), '/opt/tools/bin:/usr/bin:/bin');
  });

  test('stays as it is when the shell hangs, fails or says something odd', async () => {
    const env = { PATH: '/usr/bin:/bin', HOME: '/' };
    assert.equal(await shellPath({ shell: await shell('sleep 30'), env, ms: 300 }), env.PATH);
    assert.equal(await shellPath({ shell: await shell('exit 3'), env }), env.PATH);
    assert.equal(await shellPath({ shell: '/not/there', env }), env.PATH);
    assert.equal(await shellPath({ shell: await shell('PATH="relative:also/relative"; export PATH; shift; eval "$@"'), env }), env.PATH);
  });
});

describe('a window for the sign-in of an agent', { concurrency: 4 }, () => {
  // A name with a blank and a quote, as computers have them.
  const setup = async (opener) => {
    const dir = path.join(folder('window'), "Dana's things"), file = await program(path.join(dir, 'agents', 'codex'), '#!/bin/sh\necho "it got: $@"\n');
    await program(path.join(dir, 'bin', opener), `#!/bin/sh\nfor last; do :; done\n/bin/sh "$last" < /dev/null > "${dir}/said.txt" 2>&1\n`);
    return { dir, file, env: { PATH: path.join(dir, 'bin') }, said: async () => { for (;;) { const text = await fs.readFile(path.join(dir, 'said.txt'), 'utf8').catch(() => ''); if (/close this window/.test(text)) return text; await new Promise((r) => { setTimeout(r, 20); }); } } };
  };

  test('is the Terminal on a Mac', { skip: elsewhere }, async () => {
    const { dir, file, env, said } = await setup('open');
    const script = await inTerminal({ file, args: ['auth', 'login'], dir, env, platform: 'darwin', about: "It's Codex" });
    assert.match(script, /\.command$/, 'this ending is what opens the Terminal');
    assert.equal((await fs.stat(script)).mode & 0o777, 0o700);
    assert.match(await said(), /It's Codex\n[\s\S]*it got: auth login\n[\s\S]*You can close this window/);
  });

  test('is the one that is there on Linux, and when there is none, the user hears it', { skip: elsewhere }, async () => {
    const { dir, file, env, said } = await setup('konsole');
    await inTerminal({ file, args: ['login'], dir, env, platform: 'linux', about: 'Codex' });
    assert.match(await said(), /it got: login/);
    await assert.rejects(inTerminal({ file, args: ['login'], dir, env: { PATH: '/not/there' }, platform: 'linux', about: 'Codex' }), /no Terminal/i);
  });

  test('is a window with a command file on Windows', async () => {
    const { dir, file } = await setup('none'), calls = [];
    const script = await inTerminal({ file: `C:\\100% mine\\codex.cmd`, args: ['login'], dir, env: {}, platform: 'win32', about: 'Codex & co', run: (...x) => { calls.push(x); } });
    assert.ok(file && /\.cmd$/.test(script));
    const text = await fs.readFile(script, 'utf8');
    assert.match(text, /\r\ncmd \/d \/s \/c ""C:\\100%% mine\\codex\.cmd" "login""\r\n/);
    assert.match(text, /echo Codex \^& co\r\n/);
    assert.equal(calls.length, 1);
  });
});

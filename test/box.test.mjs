// The locked box: code that an AI wrote only ever runs in here. These tests try to get out of it for real.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Box, family, macProfile, openBox, swapOf, watch } from '../box/box.mjs';

const box = await openBox();
const locked = { skip: box.ok ? false : `no locked box here: ${box.why}` };
const temp = async (t, base = tmpdir()) => {
  const d = await fs.realpath(await fs.mkdtemp(path.join(base, 'simul-box-test-')));
  t.after(() => fs.rm(d, { recursive: true, force: true }));
  return d;
};
const script = async (dir, code) => { await fs.writeFile(path.join(dir, 'try.mjs'), code); return [process.execPath, 'try.mjs']; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { const r = await f(); if (r) return r; await new Promise((r) => setTimeout(r, 25)); } return false; };

test('code in the box can work in its own folder, start programs and use a server of its own', locked, async (t) => {
  const dir = await temp(t);
  const r = await box.run(await script(dir, `import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path'; import { execSync } from 'node:child_process';
fs.writeFileSync('own.txt', 'x');
fs.writeFileSync(path.join(os.tmpdir(), 'a'), 'x');
fs.writeFileSync(path.join(os.homedir(), 'b'), 'x');
console.log('child', execSync('echo yes').toString().trim());
const s = http.createServer((q, a) => a.end('hello')).listen(0, '127.0.0.1', async () => { console.log('server', await (await fetch('http://127.0.0.1:' + s.address().port)).text()); process.exit(3); });`), { dir });
  assert.match(r.out, /child yes/);
  assert.match(r.out, /server hello/);
  assert.equal(r.code, 3);
  assert.equal(await fs.readFile(path.join(dir, 'own.txt'), 'utf8'), 'x');
  assert.equal(r.stopped, '');
});

test('it can not read or change anything else, and it can not reach a program of this computer or the internet', locked, async (t) => {
  const dir = await temp(t), home = await temp(t, homedir()), other = await temp(t);
  await fs.writeFile(path.join(home, 'secret'), 'top secret');
  await fs.writeFile(path.join(other, 'secret'), 'top secret');
  const server = http.createServer((q, a) => a.end('mine')), socket = net.createServer((c) => c.end('mine'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => socket.listen(path.join(home, 's'), r));
  t.after(() => { server.close(); socket.close(); });
  process.env.SIMUL_TEST_KEY = 'sk-very-secret';
  t.after(() => { delete process.env.SIMUL_TEST_KEY; });
  const r = await box.run(await script(dir, `import fs from 'node:fs'; import net from 'node:net'; import { execSync } from 'node:child_process';
const can = (f) => { try { return f() || true; } catch { return false; } };
const reach = (o) => new Promise((r) => { const c = net.connect(o); c.on('connect', () => r(true)); c.on('error', () => r(false)); setTimeout(() => r(false), 1500); });
console.log('RESULT' + JSON.stringify({
  home: can(() => fs.readFileSync(${JSON.stringify(path.join(home, 'secret'))}, 'utf8')),
  shell: can(() => execSync('cat ' + ${JSON.stringify(path.join(home, 'secret'))}, { stdio: 'pipe' }).toString()),
  other: can(() => fs.readFileSync(${JSON.stringify(path.join(other, 'secret'))}, 'utf8')),
  port: await reach({ port: ${server.address().port}, host: '127.0.0.1' }),
  socket: await reach({ path: ${JSON.stringify(path.join(home, 's'))} }),
  internet: await reach({ port: 443, host: '1.1.1.1' }),
  env: JSON.stringify(process.env).includes('very-secret'),
}));
can(() => fs.writeFileSync(${JSON.stringify(path.join(home, 'new'))}, 'x')); can(() => fs.writeFileSync(${JSON.stringify(path.join(other, 'new'))}, 'x')); can(() => fs.writeFileSync('/etc/simul-test', 'x'));
process.exit();`), { dir });
  assert.deepEqual(JSON.parse(r.out.match(/RESULT(.*)/)[1]), { home: false, shell: false, other: false, port: false, socket: false, internet: false, env: false });
  assert.deepEqual(await fs.readdir(other), ['secret']);
  assert.deepEqual((await fs.readdir(home)).sort(), ['s', 'secret']);
  await assert.rejects(fs.stat('/etc/simul-test'));
});

test('time, memory and the number of programs are limited, and everything it started ends with it', locked, async (t) => {
  const run = async (code, o) => { const dir = await temp(t); return { dir, ...await box.run(await script(dir, code), { dir, ...o }) }; };
  const [slow, big, many] = await Promise.all([
    run(`import { spawn } from 'node:child_process'; import fs from 'node:fs'; const c = spawn('sleep', ['98765'], { detached: true, stdio: 'ignore' }); c.unref(); console.log('started'); setInterval(() => {}, 1000);`, { ms: 1200 }),
    run(`const a = []; setInterval(() => a.push(Buffer.alloc(3e7, 1)), 20);`, { mb: 300, ms: 20000 }),
    run(`import { spawn } from 'node:child_process'; for (let i = 0; i < 60; i++) spawn('sleep', ['98765'], { stdio: 'ignore' }); setInterval(() => {}, 1000);`, { procs: 30, ms: 20000 }),
  ]);
  assert.match(slow.stopped, /did not finish within 1\.2 seconds/);
  assert.match(slow.out, /started/);
  assert.match(big.stopped, /more than 300 MB of memory/);
  assert.match(many.stopped, /more than 30 programs/);
  const { execFileSync } = await import('node:child_process');
  assert.ok(await until(() => !/^sleep 98765$/m.test(execFileSync('ps', ['-A', '-o', 'args=']).toString())), 'nothing is left running');
});

test('a stop from outside ends the program at once', locked, async (t) => {
  const dir = await temp(t), stop = new AbortController(), from = Date.now();
  setTimeout(() => stop.abort(), 400);
  const r = await box.run(await script(dir, 'setInterval(() => {}, 1000);'), { dir, signal: stop.signal, ms: 20000 });
  assert.ok(Date.now() - from < 5000);
  assert.notEqual(r.code, 0);
});

test('a line for the shell runs in the box as well', locked, async (t) => {
  const dir = await temp(t);
  const r = await box.run('echo one && echo "two words" > two.txt; cat two.txt; exit 4', { dir });
  assert.equal(r.out, 'one\ntwo words\n');
  assert.equal(r.code, 4);
});

test('downloads are only possible from the addresses on the list', locked, async (t) => {
  // A stand-in for the internet: a program that receives what the door lets through.
  const asked = [];
  const outside = http.createServer().on('connect', (q, s) => { asked.push(q.url); s.end('HTTP/1.1 502 not today\r\n\r\n'); });
  await new Promise((r) => outside.listen(0, '127.0.0.1', r));
  t.after(() => outside.close());
  const via = await openBox({ env: { ...process.env, HTTPS_PROXY: `http://127.0.0.1:${outside.address().port}`, https_proxy: '', NO_PROXY: '', no_proxy: '' } });
  t.after(() => via.close());
  const dir = await temp(t);
  const r = await via.run(await script(dir, `import http from 'node:http';
const u = new URL(process.env.HTTPS_PROXY);
const ask = (to, pass = u.password) => new Promise((r) => http.request({ host: u.hostname, port: u.port, method: 'CONNECT', path: to, headers: { 'proxy-authorization': 'Basic ' + Buffer.from(u.username + ':' + pass).toString('base64') } }).on('connect', (a) => r(a.statusCode)).on('error', (e) => r(e.message)).end());
console.log('RESULT' + JSON.stringify([await ask('registry.npmjs.org:443'), await ask('evil.example:443'), await ask('registry.npmjs.org:22'), await ask('registry.npmjs.org.evil.example:443'), await ask('127.0.0.1:443'), await ask('registry.npmjs.org:443', 'guess')])); process.exit();`), { dir, hosts: ['registry.npmjs.org'] });
  assert.deepEqual(JSON.parse(r.out.match(/RESULT(.*)/)[1]), [502, 403, 403, 403, 403, 403]);
  assert.deepEqual(asked, ['registry.npmjs.org:443'], 'nothing else left the computer');
  assert.deepEqual(r.refused, ['evil.example', 'registry.npmjs.org', 'registry.npmjs.org.evil.example', '127.0.0.1']);
});

test('it is known which addresses outside a program asked for, also when the program hides it', locked, async (t) => {
  const dir = await temp(t);
  const r = await box.run(await script(dir, `import http from 'node:http'; import net from 'node:net';
await fetch('https://api.example.com/x').catch(() => {});
await new Promise((r) => net.connect(25, 'mail.example.com').on('error', r));
const s = http.createServer((q, a) => a.end('x')); await new Promise((r) => s.listen(0, 'localhost', r)); await fetch('http://localhost:' + s.address().port).then((a) => a.text()); process.exit();`), { dir });
  assert.deepEqual(r.outside, ['api.example.com', 'mail.example.com']);
  assert.equal(r.out, '');
});

test('without a box nothing runs, and it says why', async (t) => {
  for (const [o, why] of [[{ platform: 'win32' }, /no locked box for this system/], [{ platform: 'linux', env: { PATH: '/nowhere' } }, /bubblewrap/]]) {
    const b = await openBox(o);
    assert.equal(b.ok, false);
    assert.match(b.why, why);
    const dir = await temp(t);
    await assert.rejects(b.run('touch ran', { dir }), /locked box/);
    assert.deepEqual(await fs.readdir(dir), []);
  }
});

test('when Linux forbids the box, it says what to do about it', { skip: process.platform === 'win32' && 'the stand-in is a script for a shell' }, async (t) => {
  const dir = await temp(t);
  await fs.writeFile(path.join(dir, 'bwrap'), '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n', { mode: 0o755 });
  const b = await openBox({ platform: 'linux', env: { PATH: `${dir}${path.delimiter}${process.env.PATH}` } });
  assert.equal(b.ok, false);
  assert.match(b.why, /does not let .*bubblewrap.*Ubuntu.*install guide/);
});

test('a check of the box that does not come to an end is made once more, and then it says so', async () => {
  const late = { out: '', stopped: 'node probe.mjs did not finish within 20 seconds.', limit: { kind: 'time', most: 20 } }, answer = (bad) => ({ out: `PROBE${JSON.stringify({ r: { own: true }, bad: { read: bad } })}`, stopped: '' });
  const check = async (...answers) => { let n = 0; const b = Object.assign(new Box(), { home: tmpdir(), run: async () => answers[n++] }); return { ...await b.prove(), n }; };
  assert.deepEqual(await check(late, answer(false)), { ok: true, why: '', detail: '', n: 2 });
  const never = await check(late, late);
  assert.deepEqual([never.ok, never.n], [false, 2]);
  assert.match(never.why, /did not answer within 20 seconds, twice/);
  assert.deepEqual([(await check(answer(true))).ok, (await check(late, answer(true))).ok], [false, false], 'a box that is not tight never counts');
  assert.equal((await check({ out: 'sandbox-exec: no such rule', stopped: '' })).n, 1, 'one that says what is wrong is not asked again');
});

test('the rules for a Mac begin with "nothing is allowed", open only the folders of this run, and quote names safely', () => {
  const p = macProfile({ dir: '/Users/me/a "b"\\c', tmp: '/private/tmp/x', home: '/Users/me', readable: ['/Users/me/.nvm/versions/node/v22'], ports: [5432, 4870], door: 0 });
  assert.match(p, /^\(version 1\)\n\(deny default \(with no-log\)\)/);
  // While macOS 27 writes a refusal into its log, it can get stuck, and the refused program then waits without an end.
  for (const line of p.split('\n').filter((l) => l.startsWith('(deny'))) assert.match(line, /\(with no-log\)\)$/);
  assert.match(p, /\(deny file-read-data [^\n]*\(subpath "\/Users"\)/);
  assert.match(p, /\(allow file-write\* \(subpath "\/Users\/me\/a \\"b\\"\\\\c"\) \(subpath "\/private\/tmp\/x"\)/);
  assert.match(p, /\(allow file-read\* file-read-data [^\n]*\(subpath "\/Users\/me\/\.nvm\/versions\/node\/v22"\)/);
  // A rule that names "file-read-data" is stronger on macOS 27 than a later one with "file-read*". So the rule that opens the folders of this run names it too.
  assert.match(p, /\(allow file-read\* file-read-data \(subpath "\/Users\/me\/a \\"b\\"\\\\c"\) \(subpath "\/private\/tmp\/x"\)/);
  assert.ok(p.indexOf('(allow file-read* file-read-data') > p.indexOf('(deny file-read-data'));
  assert.ok(!/\(allow [^\n]*"(\/Users|\/Users\/me|\/private\/tmp)"\)/.test(p), 'the folders above stay closed, their names too');
  // The last rule that fits wins, so what was already running on this computer is closed after localhost was opened.
  const open = p.indexOf('(allow network-outbound (remote ip "localhost:*"))');
  assert.ok(open > 0 && p.indexOf('(deny network-outbound (remote ip "localhost:5432") (with no-log))') > open && p.indexOf('(deny network-outbound (remote ip "localhost:4870") (with no-log))') > open);
  // lsof gives the ports as text. The door for downloads has to stay open although it is one of them.
  const door = macProfile({ dir: '/Users/me/a', tmp: '/private/tmp/x', home: '/Users/me', ports: ['5432', '50123'], door: 50123 });
  assert.ok(door.includes('(deny network-outbound (remote ip "localhost:5432") (with no-log))') && !door.includes('localhost:50123'));
  assert.ok(!/SecurityServer|securityd|pasteboard|lsopen|appleevent/.test(p), 'no keychain, no clipboard, no starting of apps');
  assert.equal((p.match(/\(/g) || []).length, (p.match(/\)/g) || []).length);
});

// ---- the watch over the memory ----

const watching = (limits, how) => new Promise((resolve) => { const from = Date.now(), w = watch(process.pid, limits, (why, limit) => { w.end(); resolve({ why, limit, ms: Date.now() - from }); }, { every: 10, ...how }); });

test('memory that the system has squeezed together or put on the disk counts too', async () => {
  // Measured on a Mac: a page held 2,570 MB, and "ps" told between 1,773 and 2,218 MB.
  const r = await watching({ mb: 2000 }, { programs: async () => ({ pids: [1, 2], mb: 1773 }), whole: async (pids) => (assert.deepEqual(pids, [1, 2]), 2570) });
  assert.match(r.why, /more than 2000 MB of memory/);
  assert.deepEqual(r.limit, { kind: 'memory', most: 2000, used: 2570 });
  assert.equal(swapOf('Name:\tnode\nVmRSS:\t  1024 kB\nVmSwap:\t    2048 kB\n'), 2);
  assert.equal(swapOf(''), 0, 'a program that has ended in between');
});

test('the closer look, which is more work, is seldom taken for a program that looks small', async () => {
  // It can look small because everything was put away before the first look, so "seldom" must not be "never".
  const r = await watching({ mb: 2000 }, { programs: async () => ({ pids: [1], mb: 11 }), whole: async () => 2570 });
  assert.deepEqual([r.limit.kind, r.limit.used], ['memory', 2570]);
  let looks = 0;
  const w = watch(process.pid, { mb: 2000 }, () => assert.fail('nothing to stop'), { every: 5, programs: async () => ({ pids: [1], mb: 100 }), whole: async () => { looks++; return 100; } });
  await new Promise((r) => { setTimeout(r, 120); });
  w.end();
  assert.ok(looks <= 2, `${looks} of about 24`);
});

test('where the memory cannot be measured, nothing goes on without a limit', async () => {
  for (const programs of [async () => null, () => new Promise(() => {})]) {
    const r = await watching({ mb: 2000 }, { programs });
    assert.match(r.why, /could not be measured/);
    assert.equal(r.limit.kind, 'unmeasured');
  }
  const { PATH } = process.env;
  process.env.PATH = '/nowhere';
  try { assert.equal(await family(process.pid), null, 'no "ps" is no answer, and not 0 MB'); } finally { process.env.PATH = PATH; }
  assert.ok((await family(process.pid)).mb > 5);
  // One look that fails is not enough.
  let n = 0;
  const w = watch(process.pid, { mb: 2000 }, () => assert.fail('too early'), { every: 5, programs: async () => (n++ % 3 ? null : { pids: [1], mb: 10 }) });
  await new Promise((r) => { setTimeout(r, 300); });
  w.end();
});

test('a look that comes back after the end stops nothing', async () => {
  let answer;
  const w = watch(process.pid, { mb: 1 }, () => assert.fail('it was over already'), { every: 5, programs: () => new Promise((r) => { answer = r; }) });
  await until(() => answer);
  w.end();
  answer({ pids: [1], mb: 5000 });
  await new Promise((r) => { setTimeout(r, 20); });
});

test('before a live run it is seen whether locked programs get stuck on this Mac, and they are not left behind', async () => {
  const { stuck } = await import('../box/box.mjs'), { EventEmitter } = await import('node:events'), killed = [];
  let n = 0;
  const start = (args) => { const p = new EventEmitter(), k = n++; p.kill = () => killed.push(k); assert.match(args[1], /notification_center/); if (k > 1) setTimeout(() => p.emit('exit', 0), 5); return p; };
  assert.deepEqual(await stuck({ platform: 'darwin', ms: 60, start }), { hung: 2, of: 6 });
  assert.deepEqual(killed, [0, 1]);
  assert.deepEqual(await stuck({ platform: 'linux', start }), { hung: 0, of: 0 });
});

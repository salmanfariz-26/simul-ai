// The project's own tests, run by simul ai in the locked box: what is run, what the result means, and what it
// never claims. Real programs, a pretend package registry.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openBox } from '../box/box.mjs';
import { Checks } from '../team/checks.mjs';
import { failures } from '../team/review.mjs';
import { pretendRegistry } from './fakes/registry.mjs';

const box = await openBox();
const locked = { skip: box.ok ? false : `no locked box here: ${box.why}` };
const checks = new Checks({ box });
const PASS = (name) => `import { test } from 'node:test'; import assert from 'node:assert/strict'; test('${name}', () => assert.ok(true));`;
const FAIL = (name) => `import { test } from 'node:test'; import assert from 'node:assert/strict'; test('${name}', () => assert.equal(1, 2));`;

async function folder(t, files) {
  const top = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-checks-test-'))), dir = path.join(top, 'work', 'check');
  t.after(() => fs.rm(top, { recursive: true, force: true }));
  await fs.mkdir(dir, { recursive: true });
  const put = async (more) => { for (const [p, text] of Object.entries(more)) { await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true }); await fs.writeFile(path.join(dir, p), text); } };
  await put(files);
  return { dir, top, put };
}

test('without tests there is no result, and it does not count as passed', locked, async (t) => {
  for (const [files, commands] of [
    [{}, {}],
    [{ 'index.html': '<p>hi</p>', 'app.js': 'let a = 1;' }, { test: 'npm test' }],
    [{ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' }, { test: 'npm test' }],
    [{ 'server.js': '' }, { test: 'node --test' }],
    [{ 'tests/readme.txt': 'soon' }, { test: 'python3 -m pytest' }],
    [{ 'package.json': '{"scripts":{"test":"node --test"}}', 'app.js': '' }, {}],
  ]) {
    const { dir } = await folder(t, files);
    assert.equal(await checks.run(dir, { commands }), null, JSON.stringify(files));
  }
});

test('tests of Node are found and run, and a failure is described without the folders of this computer', locked, async (t) => {
  const good = await folder(t, { 'tests/a.test.mjs': PASS('adds a task'), 'tests/b c.test.mjs': PASS('shows it') });
  const a = await checks.run(good.dir);
  assert.equal(a.ok, true);
  assert.equal(a.summary, '2 tests passed.');
  assert.match(a.command, /^node --test/);
  await good.put({ 'tests/bad.test.mjs': FAIL('deletes a task') });
  const b = await checks.run(good.dir);
  assert.equal(b.ok, false);
  assert.equal(b.summary, '1 of 3 tests failed: deletes a task');
  assert.ok(failures(b.output).length > 0, 'the core of the failure can be compared');
  assert.ok(!b.output.includes(good.top), b.output);
  assert.ok(!/adds a task/.test(b.output), 'what passed is left out');
});

test('the script of the project comes first, and the command of the plan before it when it can work', locked, async (t) => {
  const { dir, put } = await folder(t, { 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test unit/a.test.js' } }), 'unit/a.test.js': PASS('from the script'), 'other/b.test.js': FAIL('from the plan') });
  assert.deepEqual(await checks.run(dir).then((r) => [r.command, r.ok]), ['npm test', true]);
  assert.deepEqual(await checks.run(dir, { commands: { test: 'node --test other/b.test.js' } }).then((r) => [r.command, r.ok]), ['node --test other/b.test.js', false]);
  // The plan speaks of Python, but nobody has written that part yet.
  assert.equal((await checks.run(dir, { commands: { test: 'python3 -m unittest' } })).command, 'npm test');
  await put({ 'package.json': JSON.stringify({ type: 'module' }) });
  assert.equal((await checks.run(dir, { commands: { test: 'npm test' } })).ok, false);
});

test('tests of Python are run too, and both languages have to pass', locked, async (t) => {
  const { dir, put } = await folder(t, { 'calc.py': 'def add(a, b):\n    return a + b\n', 'tests/test_calc.py': 'import unittest\nfrom calc import add\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n', 'web/a.test.mjs': PASS('page') });
  const a = await checks.run(dir);
  assert.equal(a.ok, true, a.output);
  assert.equal(a.summary, '2 tests passed.');
  await put({ 'calc.py': 'def add(a, b):\n    return a - b\n' });
  const b = await checks.run(dir);
  assert.equal(b.ok, false);
  assert.match(b.summary, /^1 of 2 tests failed: test_add/);
});

test('a test that never ends is stopped, and that is a failure', locked, async (t) => {
  const { dir } = await folder(t, { 'a.test.mjs': `import { test } from 'node:test'; test('waits', async () => { await new Promise((r) => setTimeout(r, 1e6)); });` });
  const r = await checks.run(dir, { ms: 1500 });
  assert.equal(r.ok, false);
  assert.match(r.summary, /did not finish within 1\.5 seconds/);
});

test('a test that asks a service on the internet fails with a hint what to do', locked, async (t) => {
  const { dir } = await folder(t, { 'a.test.mjs': `import { test } from 'node:test'; test('asks a service', async () => { await fetch('https://api.example.com/x'); });` });
  const r = await checks.run(dir);
  assert.equal(r.ok, false);
  assert.match(r.summary, /asks a service.*api\.example\.com.*no internet.*stand-in/);
});

test('what can not be run here is not called a failure of the project, and the reason is said', locked, async (t) => {
  const load = await folder(t, { 'package.json': JSON.stringify({ scripts: { test: 'echo "go: downloading: dial tcp: lookup proxy.golang.org: no such host"; exit 1' } }) });
  const a = await checks.run(load.dir);
  assert.equal(a.skipped, true);
  assert.match(a.why, /proxy\.golang\.org/);
  const none = await folder(t, { 'package.json': JSON.stringify({ scripts: { test: 'dotnet test' } }) });
  const b = await checks.run(none.dir);
  assert.equal(b.skipped, true);
  assert.match(b.why, /"dotnet" is not installed/);
  // A command that nobody ever installs is a mistake of the project.
  const typo = await folder(t, { 'package.json': JSON.stringify({ scripts: { test: 'jets' } }) });
  assert.equal((await checks.run(typo.dir)).ok, false);
});

test('packages are installed from the registry only, by a step that does not see the code, and kept for the next run', locked, async (t) => {
  const { dir, top, put } = await folder(t, {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test', postinstall: 'node setup.mjs' }, dependencies: { tiny: '^1.0.0' } }),
    'secret-idea.txt': 'the code of the user',
    'a.test.mjs': `import { test } from 'node:test'; import assert from 'node:assert/strict'; import tiny from 'tiny'; import fs from 'node:fs'; test('uses it', () => { assert.equal(tiny.name, 'tiny'); assert.equal(fs.readFileSync('node_modules/tiny/saw.txt', 'utf8'), 'nothing'); });`,
  });
  const web = await pretendRegistry(path.join(top, 'registry'), {
    tiny: { files: { 'index.js': "module.exports = { name: 'tiny' };", 'install.js': "const fs = require('fs'), p = require('path'); let saw = 'nothing'; for (let d = __dirname; d !== '/'; d = p.dirname(d)) try { if (fs.readdirSync(d).includes('secret-idea.txt')) saw = 'the code'; } catch {} fs.writeFileSync(p.join(__dirname, 'saw.txt'), saw);" }, scripts: { install: 'node install.js' } },
  });
  t.after(web.close);
  const own = new Checks({ box: await openBox({ env: web.env }) });
  t.after(() => own.close());
  const a = await own.run(dir);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.summary, '1 test passed.');
  const asked = web.asked.length;
  assert.ok(asked > 0);
  assert.equal((await own.run(dir)).ok, true);
  assert.equal(web.asked.length, asked, 'nothing is downloaded twice');
  await put({ 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test' }, dependencies: { tiny: '^1.0.0', missing: '1' } }) });
  const c = await own.run(dir);
  assert.equal(c.ok, false, 'a package that does not exist is a mistake of the project');
  assert.match(c.summary, /could not be installed/);
  assert.match(c.output, /missing/);
  await put({ 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test' }, dependencies: { other: 'https://evil.example/other.tgz' } }) });
  const d = await own.run(dir);
  assert.equal(d.skipped, true);
  assert.match(d.why, /evil\.example/);
});

test('without a locked box nothing is run, and it is said', async (t) => {
  const { dir } = await folder(t, { 'a.test.mjs': `import 'node:test'; import fs from 'node:fs'; fs.writeFileSync('ran', 'x');` });
  const r = await new Checks({ box: await openBox({ platform: 'win32' }) }).run(dir);
  assert.equal(r.skipped, true);
  assert.match(r.why, /no locked box/);
  await assert.rejects(fs.stat(path.join(dir, 'ran')));
});

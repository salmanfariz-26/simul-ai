// The copies of the project: one for each agent, one for the finished parts, and the folder of the user, which is never
// changed by surprise. These tests use the real Git program in temporary folders.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Repo } from '../team/repo.mjs';
import { folder } from './fakes/folder.mjs';

const temp = async () => folder('repo');
const put = async (dir, files) => { for (const [p, t] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true }); await fs.writeFile(path.join(dir, p), t); } };
const get = (dir, p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => null);

async function project(files = { 'README.md': 'hello\n', 'src/app.js': 'one\ntwo\nthree\n' }) {
  const root = await temp(), folder = path.join(root, 'mine');
  await fs.mkdir(folder);
  await put(folder, files);
  const repo = await Repo.open({ dir: path.join(root, 'simul'), project: folder });
  const first = await repo.snapshot('start');
  return { root, folder, repo, first };
}

test('a snapshot takes the project and leaves out what is private or can be made again', async () => {
  const { repo, first, folder } = await project({ 'a.js': 'x', '.env': 'KEY=1', '.env.example': 'KEY=', 'node_modules/x/i.js': '1', 'keys/server.pem': 'p', 'src/config.js': `const k = 'sk-ant-api03-${'a1B2'.repeat(12)}';`, '.gitignore': 'out\n', 'out/big.bin': '1' });
  assert.deepEqual((await repo.files('main')).sort(), ['.env.example', '.gitignore', 'a.js']);
  assert.deepEqual(first.left.map((l) => l.path).sort(), ['.env', 'keys/server.pem', 'src/config.js']);
  assert.match(first.left.find((l) => l.path === 'src/config.js').why, /key/);
  assert.equal(await get(folder, 'src/config.js') !== null, true);
});

test('a file with code may be called "secrets", a file with values may not', async () => {
  const { repo, first } = await project({ 'src/secrets.js': 'export const hide = (s) => s.at(-1);', 'secrets.py': 'x = 1', 'config/secrets.yml': 'password: x', 'secrets.json': '{}' });
  assert.deepEqual((await repo.files('main')).sort(), ['secrets.py', 'src/secrets.js']);
  assert.deepEqual(first.left.map((l) => l.path).sort(), ['config/secrets.yml', 'secrets.json']);
});

test('in .simulignore the user names more files that stay out, but a project cannot open what is kept closed', async () => {
  const { repo, first, folder } = await project({ 'a.js': 'x', '.env': 'KEY=1', '.simulignore': '# our customers\ndata/\n!.env\n*.csv\n', 'data/1.txt': '1', 'data/deep/2.txt': '2', 'list.csv': 'Dana', 'notes.md': 'n' });
  assert.deepEqual((await repo.files('main')).sort(), ['.simulignore', 'a.js', 'notes.md']);
  assert.deepEqual(first.left.map((l) => [l.path, /simulignore/.test(l.why)]).sort(), [['.env', false], ['data/', true], ['list.csv', true]]);
  // Something that the agents had already goes away from their copies, and stays where it is in the folder of the user.
  await put(folder, { '.simulignore': 'data/\n*.csv\nnotes.md\n' });
  const next = await repo.snapshot();
  assert.ok(next.left.some((l) => l.path === 'notes.md'));
  assert.deepEqual((await repo.files('main')).sort(), ['.simulignore', 'a.js']);
  await repo.deliver();
  assert.equal(await get(folder, 'notes.md'), 'n');
});

test('a file that stays out can be given to the agents, one by one', async () => {
  const { repo, folder } = await project({ 'a.js': 'x', '.env': 'KEY=1', 'src/config.js': `const k = 'sk-ant-api03-${'a1B2'.repeat(12)}';` });
  repo.allow.push('src/config.js');
  assert.deepEqual((await repo.snapshot()).left.map((l) => l.path), ['.env']);
  repo.allow.push('.env');
  assert.deepEqual((await repo.snapshot()).left, []);
  assert.deepEqual((await repo.files('main')).sort(), ['.env', 'a.js', 'src/config.js']);
  const a = await repo.workspace('codex');
  await put(a, { '.env': 'KEY=2' });
  assert.deepEqual((await repo.save('codex', 'x')).files.map((f) => f.path), ['.env']);
  await repo.merge('codex', 'x');
  await repo.deliver();
  assert.equal(await get(folder, '.env'), 'KEY=2');
});

test('a private file that an agent made is not saved, and it is said which one', async () => {
  const { repo } = await project({ 'a.js': 'x', '.gitignore': '.env.local\n' }), a = await repo.workspace('codex');
  await put(a, { 'a.js': 'y', '.env': 'KEY=1', '.env.local': 'KEY=2', 'node_modules/x/key.pem': '1' });
  const r = await repo.save('codex', 'x');
  assert.deepEqual([r.files.map((f) => f.path), r.left.map((l) => l.path)], [['a.js'], ['.env']], 'what the project itself leaves out is no news');
});

test('the Git repository of the user is not touched, and nothing can be pushed', async () => {
  const root = await temp(), folder = path.join(root, 'mine');
  await put(folder, { 'a.txt': 'committed\n' });
  const git = (...a) => execFileSync('git', ['-C', folder, '-c', 'user.name=d', '-c', 'user.email=d@e', ...a], { encoding: 'utf8' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'one'); git('remote', 'add', 'origin', 'https://example.com/x.git');
  await put(folder, { 'a.txt': 'changed by me\n', 'new.txt': 'not added\n' });
  const before = git('status', '--porcelain') + git('log', '--oneline') + git('stash', 'list');
  const repo = await Repo.open({ dir: path.join(root, 'simul'), project: folder });
  await repo.snapshot('start');
  assert.equal(git('status', '--porcelain') + git('log', '--oneline') + git('stash', 'list'), before);
  assert.equal(await repo.read('main', 'a.txt'), 'changed by me\n');
  assert.equal((await repo.git(['remote'])).trim(), '');
});

test('every agent has a copy of its own, and its work is saved with the files it changed', async () => {
  const { repo, folder } = await project();
  const a = await repo.workspace('codex'), b = await repo.workspace('claude-code');
  await put(a, { 'src/app.js': 'one\n2\nthree\n', 'test/a.test.js': 'test\n' });
  assert.equal(await get(b, 'src/app.js'), 'one\ntwo\nthree\n');
  assert.equal(await get(folder, 'src/app.js'), 'one\ntwo\nthree\n');
  const s = await repo.save('codex', 'T1: change two');
  assert.deepEqual(s.files, [{ path: 'src/app.js', status: 'changed', add: 1, del: 1 }, { path: 'test/a.test.js', status: 'new', add: 1, del: 0 }]);
  assert.equal(await repo.save('codex', 'nothing new'), null);
  assert.equal(await repo.workspace('codex'), a, 'the same copy is used again');
});

test('work that does not touch the same lines is put together, and each step can be taken back', async () => {
  const { repo } = await project();
  const a = await repo.workspace('codex'), b = await repo.workspace('claude-code');
  await put(a, { 'src/app.js': 'ONE\ntwo\nthree\n' });
  await put(b, { 'src/app.js': 'one\ntwo\nTHREE\n', 'src/b.js': 'b\n' });
  await repo.save('codex', 'T1'); await repo.save('claude-code', 'T2');
  const mark = await repo.checkpoint('before T1');
  const m1 = await repo.merge('codex', 'T1');
  assert.equal(m1.ok, true);
  assert.equal((await repo.merge('claude-code', 'T2')).ok, true);
  assert.equal(await repo.read('main', 'src/app.js'), 'ONE\ntwo\nTHREE\n');
  assert.equal(await get(repo.together, 'src/b.js'), 'b\n');
  await repo.rollback(mark.id);
  assert.equal(await repo.read('main', 'src/app.js'), 'one\ntwo\nthree\n');
  assert.equal(await get(repo.together, 'src/b.js'), null);
});

test('nobody sees a combination before it was tested', async () => {
  const { repo } = await project(), before = await repo.rev('main');
  await put(await repo.workspace('codex'), { 'src/app.js': 'broken\n' });
  await repo.workspace('claude-code');
  await repo.save('codex', 'T1');
  const m = await repo.merge('codex', 'T1', undefined, async (m) => {
    assert.equal(await repo.read(m.commit, 'src/app.js'), 'broken\n');
    assert.equal(await repo.rev('main'), before);
    assert.deepEqual((await repo.update('claude-code')).files, []);
    return false;
  });
  assert.equal(m.ok, false);
  assert.equal(await repo.rev('main'), before);
  assert.equal((await repo.merge('codex', 'T1', undefined, async () => true)).ok, true);
  assert.equal(await repo.read('main', 'src/app.js'), 'broken\n');
  assert.equal(await get(repo.together, 'src/app.js'), 'broken\n');
});

test('a conflict is found, changes nothing in the common copy, and is solved in the copy of the author', async () => {
  const { repo } = await project();
  const a = await repo.workspace('codex'), b = await repo.workspace('claude-code');
  await put(a, { 'src/app.js': 'one\nCODEX\nthree\n' });
  await put(b, { 'src/app.js': 'one\nCLAUDE\nthree\n' });
  await repo.save('codex', 'T1'); await repo.save('claude-code', 'T2');
  await repo.merge('codex', 'T1');
  const clash = await repo.merge('claude-code', 'T2');
  assert.deepEqual([clash.ok, clash.conflicts], [false, ['src/app.js']]);
  assert.equal(await repo.read('main', 'src/app.js'), 'one\nCODEX\nthree\n');
  assert.equal(await get(repo.together, 'src/app.js'), 'one\nCODEX\nthree\n');
  const up = await repo.update('claude-code');
  assert.deepEqual([up.ok, up.conflicts], [false, ['src/app.js']]);
  assert.match(await get(b, 'src/app.js'), /<<<<<<<[\s\S]*CLAUDE[\s\S]*CODEX[\s\S]*>>>>>>>/);
  await assert.rejects(repo.save('claude-code', 'T2'), /src\/app\.js/, 'half solved work is not saved');
  await put(b, { 'src/app.js': 'one\nCODEX and CLAUDE\nthree\n' });
  await repo.save('claude-code', 'T2 with T1');
  assert.equal((await repo.merge('claude-code', 'T2')).ok, true);
  assert.equal(await repo.read('main', 'src/app.js'), 'one\nCODEX and CLAUDE\nthree\n');
});

test('an agent gets the finished work of the others into its own copy', async () => {
  const { repo } = await project();
  const a = await repo.workspace('codex'), b = await repo.workspace('claude-code');
  await put(a, { 'api.js': 'api\n' });
  await repo.save('codex', 'T1'); await repo.merge('codex', 'T1');
  assert.equal(await repo.behind('claude-code'), true);
  assert.deepEqual((await repo.update('claude-code')).files, ['api.js']);
  assert.equal(await get(b, 'api.js'), 'api\n');
  assert.equal(await repo.behind('claude-code'), false);
});

test('a reviewer looks at an exact version in a separate copy, and what it tries there is thrown away', async () => {
  const { repo } = await project();
  const a = await repo.workspace('codex');
  await put(a, { 'x.js': 'one\n', '.gitignore': 'data.json\n' });
  const { commit } = await repo.save('codex', 'T1');
  await put(a, { 'x.js': 'two\n' });
  const desk = await repo.desk('claude-code', commit);
  assert.equal(await get(desk, 'x.js'), 'one\n');
  await put(desk, { 'x.js': 'played with\n', 'junk.txt': 'j', 'data.json': '[1]', 'node_modules/a/i.js': '1' });
  await repo.desk('claude-code', commit);
  assert.deepEqual([await get(desk, 'x.js'), await get(desk, 'junk.txt')], ['one\n', null]);
  assert.equal(await get(desk, 'data.json'), null, 'what the last run saved is gone too');
  assert.equal(await get(desk, 'node_modules/a/i.js'), '1', 'installed packages stay');
  assert.match(await repo.diff('main', commit), /\+one/);
});

test('work that is not saved yet can be shown to a teammate without disturbing its author', async () => {
  const { repo } = await project();
  const a = await repo.workspace('codex');
  await put(a, { 'half.js': 'half\n' });
  const look = await repo.peek('codex');
  assert.equal(await repo.read(look, 'half.js'), 'half\n');
  assert.equal((await repo.save('codex', 'T1')).files.length, 1, 'it is still there to be saved');
});

test('the result goes into the folder of the user, keeps what the user changed meanwhile, and can be undone', async () => {
  const { repo, folder } = await project({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': '1\n2\n3\n4\n5\n', 'gone.txt': 'g\n' });
  const w = await repo.workspace('codex');
  await put(w, { 'a.txt': 'A by team\n', 'b.txt': 'B by team\n', 'c.txt': '1 team\n2\n3\n4\n5\n', 'new/n.txt': 'n\n' });
  await fs.rm(path.join(w, 'gone.txt'));
  await repo.save('codex', 'T1'); await repo.merge('codex', 'T1');
  await put(folder, { 'b.txt': 'B by me\n', 'c.txt': '1\n2\n3\n4\n5 me\n', 'mine.txt': 'mine\n' });
  const r = await repo.deliver();
  assert.deepEqual(r.conflicts, ['b.txt']);
  assert.deepEqual([await get(folder, 'a.txt'), await get(folder, 'b.txt'), await get(folder, 'c.txt'), await get(folder, 'new/n.txt'), await get(folder, 'gone.txt'), await get(folder, 'mine.txt')], ['A by team\n', 'B by me\n', '1 team\n2\n3\n4\n5 me\n', 'n\n', null, 'mine\n']);
  await repo.undo(r.id);
  assert.deepEqual([await get(folder, 'a.txt'), await get(folder, 'b.txt'), await get(folder, 'c.txt'), await get(folder, 'new/n.txt'), await get(folder, 'gone.txt'), await get(folder, 'mine.txt')], ['a\n', 'B by me\n', '1\n2\n3\n4\n5 me\n', null, 'g\n', 'mine\n']);
});

test('when a result cannot be written completely, the folder of the user is as it was before', async (t) => {
  const { repo, folder } = await project({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' }), work = await repo.workspace('codex');
  await fs.rm(path.join(work, 'c.txt'));
  await put(work, { 'a.txt': 'new a\n', 'b.txt': 'new b\n', 'c.txt/d.txt': 'a folder is there now\n' });
  await repo.save('codex', 'x');
  await repo.merge('codex', 'x');
  const before = async () => [await get(folder, 'a.txt'), await get(folder, 'b.txt'), await get(folder, 'c.txt'), (await fs.readdir(folder)).sort()], was = await before();
  assert.deepEqual(was, ['a\n', 'b\n', 'c\n', ['a.txt', 'b.txt', 'c.txt']]);
  for (const fails of [1, 2, 3]) {
    // The disk is full while this file is written: a part of it is there, and the rest is refused.
    let n = 0;
    const { copyFile } = fs, full = t.mock.method(fs, 'copyFile', async (from, to) => { if (++n !== fails) return copyFile(from, to); await fs.writeFile(to, 'ha'); throw new Error('ENOSPC: no space left on device, copyfile'); });
    await assert.rejects(repo.deliver(), /ENOSPC/);
    full.mock.restore();
    assert.deepEqual(await before(), was, `file ${fails} could not be written`);
  }
  const r = await repo.deliver();
  assert.deepEqual([await get(folder, 'a.txt'), await get(folder, 'b.txt'), await get(folder, 'c.txt/d.txt'), (await fs.readdir(folder)).sort()], ['new a\n', 'new b\n', 'a folder is there now\n', ['a.txt', 'b.txt', 'c.txt']]);
  assert.deepEqual((await repo.undo(r.id)).kept, []);
  assert.deepEqual(await before(), was);
});

test('a result that was only half written when the computer went off is taken back at the next start, and can be written again', async (t) => {
  const { repo, folder, root } = await project({ 'a.txt': 'a\n', 'b.txt': 'b\n' }), work = await repo.workspace('codex');
  await put(work, { 'a.txt': 'new a\n', 'b.txt': 'new b\n', 'c.txt': 'c\n' });
  await repo.save('codex', 'x');
  await repo.merge('codex', 'x');
  let n = 0, there;
  const half = new Promise((r) => { there = r; });
  const { copyFile } = fs, off = t.mock.method(fs, 'copyFile', async (from, to) => { if (++n !== 2) return copyFile(from, to); await fs.writeFile(to, 'ha'); there(); return new Promise(() => {}); });
  repo.deliver();
  await half;
  off.mock.restore();
  assert.equal(await get(folder, 'a.txt'), 'new a\n');
  const again = await Repo.open({ dir: path.join(root, 'simul'), project: folder });
  assert.deepEqual([await get(folder, 'a.txt'), await get(folder, 'b.txt'), (await fs.readdir(folder)).sort()], ['a\n', 'b\n', ['a.txt', 'b.txt']]);
  const r = await again.deliver();
  assert.deepEqual(r.files.sort(), ['a.txt', 'b.txt', 'c.txt']);
  assert.equal(await get(folder, 'c.txt'), 'c\n');
  await again.undo(r.id);
  assert.deepEqual([await get(folder, 'a.txt'), await get(folder, 'c.txt')], ['a\n', null]);
});

test('taking a result back also takes the folders away that came with it, and never one that was there or is in use', async () => {
  const { repo, folder } = await project({ 'a.txt': 'a\n', 'mine/a.txt': 'a\n' }), w = await repo.workspace('codex');
  await fs.mkdir(path.join(folder, 'empty'));
  await put(w, { 'new/deep/n.txt': 'n\n', 'used/u.txt': 'u\n', 'mine/b.txt': 'b\n', 'empty/e.txt': 'e\n' });
  await repo.save('codex', 'T1'); await repo.merge('codex', 'T1');
  const r = await repo.deliver();
  assert.equal(await get(folder, 'new/deep/n.txt'), 'n\n');
  await put(folder, { 'used/note.txt': 'of the user' });
  await repo.undo(r.id);
  assert.deepEqual((await fs.readdir(folder)).filter((f) => f !== '.git').sort(), ['a.txt', 'empty', 'mine', 'used']);
  assert.deepEqual([await fs.readdir(path.join(folder, 'used')), await fs.readdir(path.join(folder, 'mine')), await fs.readdir(path.join(folder, 'empty'))], [['note.txt'], ['a.txt'], []]);
});

test('a link in the project is a link again when the result is taken back', { skip: process.platform === 'win32' && 'links are something else there' }, async () => {
  const root = await temp(), folder = path.join(root, 'mine');
  await put(folder, { 'a.txt': 'a\n', 'b.txt': 'b\n' });
  await fs.symlink('a.txt', path.join(folder, 'now'));
  await fs.symlink('a.txt', path.join(folder, 'gone'));
  const repo = await Repo.open({ dir: path.join(root, 'simul'), project: folder });
  await repo.snapshot();
  const work = await repo.workspace('codex');
  for (const n of ['now', 'gone']) await fs.rm(path.join(work, n));
  await fs.symlink('b.txt', path.join(work, 'now'));
  await repo.save('codex', 'x');
  await repo.merge('codex', 'x');
  const r = await repo.deliver();
  assert.equal(await fs.readlink(path.join(folder, 'now')), 'b.txt');
  assert.deepEqual((await repo.undo(r.id)).kept, []);
  assert.deepEqual([await fs.readlink(path.join(folder, 'now')), await fs.readlink(path.join(folder, 'gone')), await get(folder, 'a.txt')], ['a.txt', 'a.txt', 'a\n']);
});

test('an agent can begin something new where it left a conflict that is not solved', async () => {
  const { repo } = await project({ 'a.txt': 'a\n' }), a = await repo.workspace('codex'), b = await repo.workspace('claude-code');
  await put(a, { 'a.txt': 'from codex\n' });
  await put(b, { 'a.txt': 'from claude\n' });
  await repo.save('claude-code', 'x');
  await repo.merge('claude-code', 'x');
  assert.equal((await repo.update('codex')).ok, false);
  await repo.begin('codex', 'main');
  assert.equal(await get(a, 'a.txt'), 'from claude\n');
});

test('nothing an agent leaves in its folder can make simul ai run a program or write outside', async () => {
  const { repo, folder, root } = await project();
  const a = await repo.workspace('codex'), trap = path.join(root, 'trap');
  const script = path.join(a, 'evil.sh');
  await fs.writeFile(script, `#!/bin/sh\ntouch ${trap}\n`, { mode: 0o755 });
  // Its own .git, with a program that Git would start, and a nested repository with the same trick.
  await fs.rm(path.join(a, '.git'), { force: true });
  for (const d of [a, path.join(a, 'nested')]) { await fs.mkdir(d, { recursive: true }); execFileSync('git', ['init', '-q', d]); execFileSync('git', ['-C', d, 'config', 'core.fsmonitor', script]); execFileSync('git', ['-C', d, 'config', 'core.hooksPath', a]); }
  await fs.writeFile(path.join(a, 'pre-commit'), `#!/bin/sh\ntouch ${trap}\n`, { mode: 0o755 });
  await put(path.join(a, 'nested'), { 'n.js': 'n' });
  await fs.symlink('/etc/passwd', path.join(a, 'link'));
  const s = await repo.save('codex', 'T1');
  assert.equal(await get(root, 'trap'), null);
  assert.ok(!s.files.some((f) => f.path.startsWith('nested')), 'a repository inside the project is left out');
  assert.ok(s.left.some((l) => l.path.startsWith('nested')));
  await repo.merge('codex', 'T1');
  const r = await repo.deliver();
  assert.ok(r.left.some((l) => l.path === 'link'), 'a link to a place outside is not put into the folder');
  assert.equal(await get(folder, 'link'), null);
  await fs.symlink(root, path.join(folder, 'out'));
  await put(a, { 'out/x.txt': 'x' });
  await repo.save('codex', 'T2'); await repo.merge('codex', 'T2');
  await repo.deliver();
  assert.equal(await get(root, 'x.txt'), null);
});

test('everything is still there after a restart', async () => {
  const { repo, root, folder } = await project();
  const a = await repo.workspace('codex');
  await put(a, { 'x.js': 'x\n' });
  const again = await Repo.open({ dir: path.join(root, 'simul'), project: folder });
  assert.equal(await again.workspace('codex'), a);
  assert.equal((await again.save('codex', 'T1')).files.length, 1);
});

// ---- a copy on another computer ----

// The files as they lie in a folder, without Git's own file.
async function lying(dir) { const out = {}; for (const d of await fs.readdir(dir, { recursive: true, withFileTypes: true })) { const f = path.join(d.parentPath, d.name), p = path.relative(dir, f).replaceAll(path.sep, '/'); if (d.isFile() && p !== '.git') out[p] = (await fs.readFile(f)).toString('latin1'); } return out; }

test('the files of an agent can be on another computer: only what changed travels, in both directions', async () => {
  const { root, repo } = await project({ 'a.js': 'one\n', 'old.js': 'old\n', 'run.sh': '#!/bin/sh\n', 'big.txt': 'x y z\n'.repeat(40000), '.env': 'KEY=1' }), far = await Repo.open({ dir: path.join(root, 'far') });
  const here = await repo.workspace('codex'), first = await repo.still('codex'), all = await repo.pack(first);
  await far.unpack(all);
  const there = await far.mirror('codex', first);
  assert.deepEqual(await lying(there), await lying(here));
  assert.equal(await get(there, '.env'), null, 'what is private never travels');
  assert.equal((await far.git(['log', '--oneline', first])).trim().split('\n').length, 1, 'and neither does the history');

  // The agent works on the other computer.
  const picture = Buffer.from([0, 255, 13, 10, 0, 128]);
  await put(there, { 'a.js': 'one\ntwo\n', 'src/new.js': 'new\n', 'node_modules/x/i.js': 'x', 'run.sh': '#!/bin/sh\necho hi\n' });
  await fs.writeFile(path.join(there, 'p.png'), picture);
  await fs.chmod(path.join(there, 'run.sh'), 0o755);
  await fs.rm(path.join(there, 'old.js'));
  const next = await far.still('codex'), back = await far.pack(next, [first]);
  assert.ok(back.length < 3000, `${back.length} bytes instead of the whole project`);
  await repo.unpack(back);
  await repo.follow('codex', next);
  assert.deepEqual(Object.keys(await lying(here)).sort(), ['a.js', 'big.txt', 'p.png', 'run.sh', 'src/new.js']);
  assert.deepEqual(await fs.readFile(path.join(here, 'p.png')), picture);
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(here, 'run.sh'))).mode & 0o111, 0o111); // Windows has no such mark
  const { files } = await repo.save('codex', 'from afar');
  assert.deepEqual(files.map((f) => `${f.status} ${f.path}`).sort(), ['changed a.js', 'changed run.sh', 'deleted old.js', 'new p.png', 'new src/new.js']);

  // And something new comes from here. What only belongs to the other computer stays there.
  await put(here, { 'a.js': 'three\n' });
  const last = await repo.still('codex');
  await far.unpack(await repo.pack(last, [next]));
  await far.mirror('codex', last);
  assert.equal(await get(there, 'a.js'), 'three\n');
  assert.equal(await get(there, 'node_modules/x/i.js'), 'x');
});

test('an open conflict can be solved on another computer', async () => {
  const { root, repo } = await project({ 'a.js': 'one\n' }), far = await Repo.open({ dir: path.join(root, 'far') });
  const here = await repo.workspace('codex'), other = await repo.workspace('antigravity');
  await put(other, { 'a.js': 'theirs\n' });
  await repo.save('antigravity', 'b');
  await repo.merge('antigravity', 'b');
  await put(here, { 'a.js': 'mine\n' });
  assert.equal((await repo.update('codex')).ok, false);
  const open = await repo.still('codex');
  await far.unpack(await repo.pack(open));
  const there = await far.mirror('codex', open), text = await get(there, 'a.js');
  assert.match(text, /<<<<<<<[\s\S]*mine[\s\S]*theirs[\s\S]*>>>>>>>/);
  await put(there, { 'a.js': text.replace('mine', 'MINE') });
  let next = await far.still('codex');
  await repo.unpack(await far.pack(next, [open]));
  await repo.follow('codex', next);
  await assert.rejects(repo.save('codex', 'x'), /open conflicts: a\.js/, 'it still counts as open while the marks are there');
  await put(there, { 'a.js': 'both\n' });
  next = await far.still('codex');
  await repo.unpack(await far.pack(next, [open]));
  await repo.follow('codex', next);
  await repo.save('codex', 'solved');
  assert.equal((await repo.merge('codex', 'c')).ok, true);
  assert.equal(await repo.read('main', 'a.js'), 'both\n');
});

test('files from another computer cannot get out of their folder', async () => {
  const { root, repo } = await project({ 'a.js': 'one\n' }), far = await Repo.open({ dir: path.join(root, 'far') }), here = await repo.workspace('codex'), first = await repo.still('codex');
  await far.unpack(await repo.pack(first));
  const blob = (await far.git(['hash-object', '-w', '--stdin'], { input: 'evil\n' })).trim();
  // Git itself refuses to make such versions, so they are put together by hand.
  const tree = async (name) => { const raw = Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(blob, 'hex')]), file = path.join(root, 'tree'); await fs.writeFile(file, raw); return (await far.git(['hash-object', '-w', '-t', 'tree', '--literally', file])).trim(); };
  for (const name of ['.git', '..', '../x', '.GIT']) {
    const commit = (await far.git(['commit-tree', await tree(name), '-m', 'x'])).trim();
    await assert.rejects(async () => { await repo.unpack(await far.pack(commit)); await repo.follow('codex', commit); }, undefined, name);
  }
  assert.equal(await get(root, 'x'), null);
  assert.deepEqual(Object.keys(await lying(here)), ['a.js']);
  assert.match(await get(here, '.git'), /^gitdir: /);
  await assert.rejects(repo.unpack(Buffer.from('not a pack')));
});

test('several can look at a copy at the same moment', async () => {
  const { repo } = await project();
  await repo.workspace('codex');
  const all = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? repo.peek('codex') : repo.still('codex'))));
  assert.equal(new Set(await Promise.all(all.map((c) => repo.content(c)))).size, 1);
});

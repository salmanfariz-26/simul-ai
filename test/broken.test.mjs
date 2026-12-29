// Two computers and a connection that breaks. Two homes on this one stand for two computers, and everything between them
// is real. What was done there before the break must not get lost without a word, and must never replace something newer.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { Practice } from '../agents/practice.mjs';
import { Repo } from '../team/repo.mjs';
import { Team } from '../team/team.mjs';
import { Tools } from '../team/tools.mjs';
import { folder } from './fakes/folder.mjs';
import { go, json, PLAN, room, studio, until, wait } from './fakes/team.mjs';

const FAR = 'codex-on-studio', get = (dir, p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => null);
const plan = { ...PLAN, tasks: PLAN.tasks.map((x) => ({ ...x, owner: x.owner === 'codex' ? FAR : x.owner })) };

// One conversation with an agent there, on a small project here.
async function pair(t, play, files = { 'a.txt': 'a' }) {
  const dir = folder('broken'), project = path.join(dir, 'project'), r = await studio({ dir, tools: new Tools(), agents: [new Practice({ id: 'codex', title: 'Codex', play })] });
  t.after(() => r.close());
  await fs.mkdir(project);
  for (const [p, x] of Object.entries(files)) await fs.writeFile(path.join(project, p), x);
  const repo = await Repo.open({ dir: path.join(dir, 'p'), project });
  await repo.snapshot();
  const work = await repo.workspace(FAR), options = { cwd: work, copy: { repo, name: FAR, project: 'p' }, tools: { token: 'x'.repeat(32) }, access: 'write', brief: 'b' };
  const back = async (id) => { await until(() => { const [x] = r.computers.all.values(); return x.connected && x.line !== p.old && x.agents.length; }); return id ? r.computers.agent(FAR).resumeSession(id, options) : r.computers.agent(FAR).createSession(options); };
  const p = { ...r, repo, work, back, here: (file) => get(work, file), there: path.join(r.there, 'lent', 'p', 'work', FAR) };
  p.session = await back();
  return p;
}
const cut = (r) => { const [x] = r.computers.all.values(); r.old = x.line; r.helper.line.close(); };

describe('when the connection breaks in the middle of a turn', { concurrency: 4 }, () => {
  // The last file is written there when nothing can be fetched any more.
  const last = (p) => async (s) => {
    if (s.text !== 'first') return (await s.read('late.txt')) || 'nothing there';
    await s.write('early.txt', '1');
    await until(() => p.x.here('early.txt'));
    cut(p.x);
    await fs.writeFile(path.join(s.cwd, 'late.txt'), 'done just before the program ended');
    return 'too late';
  };

  test('what was done there and could not be sent any more comes with the next turn', async (t) => {
    const p = {}; p.x = await pair(t, (s) => last(p)(s));
    const r = await p.x.session.executeTask('first', { task: '1:T1' });
    assert.deepEqual([r.status, r.error.kind, await p.x.here('early.txt'), await p.x.here('late.txt')], ['failed', 'offline', '1', null]);
    const again = await (await p.x.back(p.x.session.id)).executeTask('second', { task: '1:T1' });
    assert.deepEqual([again.status, again.text], ['done', 'done just before the program ended']);
    assert.equal(await p.x.here('late.txt'), 'done just before the program ended');
  });

  test('when the work went on here in the meantime, the old files from there change nothing, are kept there, and the user hears of it', async (t) => {
    const p = {}; p.x = await pair(t, (s) => last(p)(s));
    await p.x.session.executeTask('first', { task: '1:T1' });
    await fs.writeFile(path.join(p.x.work, 'early.txt'), 'newer, by somebody else');
    const s = await p.x.back(p.x.session.id), notes = [];
    s.on('event', (e) => { if (e.type === 'note') notes.push(e.text); });
    const again = await s.executeTask('second', { task: '1:T1' });
    assert.deepEqual([again.status, again.text, await p.x.here('early.txt'), await p.x.here('late.txt')], ['done', 'nothing there', 'newer, by somebody else', null]);
    assert.equal(await get(p.x.there, 'early.txt'), 'newer, by somebody else');
    assert.match(notes.join(' '), /late\.txt/);
    assert.match(notes.join(' '), /Studio/);
    const refs = await (await p.x.helper.repo('p')).git(['for-each-ref', '--format=%(refname)', 'refs/simul/left']);
    assert.equal(refs.trim().split('\n').length, 1, 'the old files are still there');
  });

  test('what was left there belongs to its part and never gets into another one', async (t) => {
    const p = {}; p.x = await pair(t, async (s) => { if (s.text !== 'first') return (await s.read('late.txt')) || 'nothing there'; cut(p.x); await fs.writeFile(path.join(s.cwd, 'late.txt'), 'of the first part'); return ''; });
    await p.x.session.executeTask('first', { task: '1:T1' });
    const again = await (await p.x.back(p.x.session.id)).executeTask('second', { task: '1:T2' });
    assert.deepEqual([again.status, again.text, await p.x.here('late.txt')], ['done', 'nothing there', null]);
  });

  test('nothing is said when nothing was left behind', async (t) => {
    const p = await pair(t, async (s) => { await s.write('b.txt', s.text); return 'Done.'; }), notes = [];
    await p.session.executeTask('one');
    cut(p);
    const s = await p.back();
    s.on('event', (e) => { if (e.type === 'note') notes.push(e.text); });
    await fs.writeFile(path.join(p.work, 'b.txt'), 'changed here');
    assert.equal((await s.executeTask('two')).status, 'done');
    assert.deepEqual([notes, await p.here('b.txt')], [[], 'two']);
  });
});

describe('the whole team', { concurrency: 3 }, () => {
  // The hub does this in the app.
  const watch = (r) => r.computers.on('change', () => { if (r.team.closed) return; const a = r.state().agents[FAR], on = r.computers.agents().length > 0; if (on && a.state === 'offline') r.team.back(FAR); else if (!on && a.state === 'ready') r.team.away(FAR, 'offline', 'Studio is not connected.'); });
  const own = (r) => async (s, kind) => { const id = kind.match(/^(?:Task|Fix) (T\d)/)?.[1]; if (!id) return undefined; for (let i = 0; i < 4; i++) { await s.write(`${id}.txt`, `${id} line ${i} by ${s.agent}\n`); await wait(60); } r.last[id] = `${id} line 3 by ${s.agent}\n`; return `${id} is done.`; };

  test('a connection that breaks again and again: every part is finished once, and nothing old gets into the project', async (t) => {
    const many = { ...plan, tasks: Array.from({ length: 6 }, (_, i) => ({ ...plan.tasks[i % 3], id: `T${i + 1}`, title: `Part ${i + 1}`, files: [`T${i + 1}.txt`], uses: [], needs: [] })) };
    const x = { last: {} }, f = own(x), r = await room(t, { antigravity: f, 'claude-code': f, codex: f }, { plan: many, far: ['codex'] });
    watch(r);
    let cuts = 0;
    const seed = Date.now() % 1000, times = Array.from({ length: 12 }, (_, i) => 60 + ((seed * (i + 3) * 7919) % 380));
    const breaking = (async () => { await until(() => r.turns.some((q) => /^Task/.test(q.kind))); for (const ms of times) { await wait(ms); if (!r.team.working) return; if (r.helper.line && !r.helper.line.closed) { cut(r); cuts++; } } })();
    const s = await go(r);
    await breaking;
    assert.equal(s.run.state, 'done', `seed ${seed}: ${s.run.text}`);
    assert.ok(cuts >= 2, `only ${cuts} breaks`);
    const merged = s.merges.filter((m) => m.ok).map((m) => m.task);
    assert.deepEqual([...merged].sort(), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'], `seed ${seed}`);
    for (const id of merged) assert.equal(await r.out(`${id}.txt`), x.last[id], `seed ${seed}, ${id}`);
  });

  test('a computer that is taken out in the middle: the others finish its part', async (t) => {
    let first = true;
    const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind) && first) { first = false; r.computers.remove(r.computers.list()[0].id); return new Promise(() => {}); } return undefined; } }, { plan, far: ['codex'] });
    const s = await go(r);
    assert.deepEqual([s.run.state, s.tasks.T3.owner === FAR], ['done', false], s.run.text);
    await until(() => r.helper.status().trouble);
  });

  test('simul ai is closed in the middle of a part that is built there, and goes on with it later', async (t) => {
    const r = await room(t, { codex: async (s, kind, here) => { if (!/^Task T3/.test(kind) || r.later) return undefined; await s.write('tests/T3.txt', 'half\n'); await here.wrote(FAR, 'tests/T3.txt'); r.half = true; await s.wait(60e3); return undefined; } }, { plan, far: ['codex'] });
    await r.team.start({ request: 'Build it.', mode: 'team' });
    await until(() => r.half);
    await r.team.close();
    r.later = true;
    const team = await Team.open({ dir: path.join(r.dir, 'simul'), project: r.project, agents: r.list, tools: r.team.tools, settings: r.team.settings, checks: r.team.checks });
    t.after(() => team.close());
    assert.equal(team.run.state, 'stopped');
    await team.resume();
    await team.finished;
    assert.equal(team.run.state, 'done', json(team.run.text));
    assert.ok(team.state.tasks.T3.merged);
    assert.equal(await get(r.project, 'tests/T3.txt'), 'half\n', 'what was there was not thrown away');
  });
});

test('only what is new travels', async (t) => {
  const p = await pair(t, async (s) => { await s.write('small.txt', s.text); return 'Done.'; }, { 'big.bin': randomBytes(3e6).toString('base64'), 'a.txt': 'a' });
  let bytes = 0;
  const { line } = p.session, { request } = line;
  line.request = function count(method, params, ...more) { if (method === 'pack') bytes += params.data.length; return request.call(this, method, params, ...more); };
  await p.session.executeTask('one');
  const whole = bytes;
  bytes = 0;
  await fs.writeFile(path.join(p.work, 'a.txt'), 'changed here');
  await p.session.executeTask('two');
  assert.ok(whole > 3e6 && bytes < 5000, `${whole} characters first, then ${bytes}`);
});

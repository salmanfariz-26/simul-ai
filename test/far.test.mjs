// Agents on another computer. Two homes on this one stand for two computers, and everything between them is real: the
// invitation, the encrypted line, the files, the messages and the tools.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { Practice } from '../agents/practice.mjs';
import { AgentError } from '../agents/session.mjs';
import { computerName } from '../link/computers.mjs';
import { dial } from '../link/line.mjs';
import { readInvitation } from '../link/invite.mjs';
import { Repo } from '../team/repo.mjs';
import { Tools } from '../team/tools.mjs';
import { folder } from './fakes/folder.mjs';
import { mode } from './fakes/install.mjs';
import { approve, go, json, PLAN, room, studio, until, versions, wait } from './fakes/team.mjs';

const get = (dir, p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => null);
const FAR = 'codex-on-studio';
const plan = (own = {}) => ({ ...PLAN, tasks: PLAN.tasks.map((x) => ({ ...x, owner: x.owner === 'codex' ? FAR : x.owner, ...own[x.id] })) });
const two = async (t, o = {}) => { const r = await studio({ dir: folder('far'), tools: new Tools(), agents: [new Practice({ id: 'codex', title: 'Codex', play: () => 'Fine.' })], ...o }); t.after(() => r.close()); return r; };

// A conversation with an agent there about a small project here.
async function pair(t, play, before) {
  const dir = folder('far'), project = path.join(dir, 'project'), r = await studio({ dir, tools: new Tools(), agents: [new Practice({ id: 'codex', title: 'Codex', play })] });
  t.after(() => r.close());
  before?.(r);
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, 'a.txt'), 'a');
  const repo = await Repo.open({ dir: path.join(dir, 'p'), project });
  await repo.snapshot();
  const work = await repo.workspace(FAR), talk = (name = FAR) => r.computers.agent(FAR).createSession({ cwd: work, copy: { repo, name, project: 'p' }, tools: { token: 'x'.repeat(32) }, access: 'write', brief: 'b' });
  return { ...r, repo, work, talk, session: await talk(), here: (p) => get(work, p), away: (p) => get(path.join(r.there, 'lent', 'p', 'work', FAR), p) };
}
// Lets something happen around a part of the other computer's work.
const around = (o, name, f) => { const was = o[name].bind(o); o[name] = (...a) => f(() => was(...a), ...a); };

describe('getting to know each other', { concurrency: 4 }, () => {
  test('one line of text brings a computer in, and its agents take part from then on', async (t) => {
    const { computers, helper } = await two(t);
    assert.deepEqual(computers.agents().map((a) => [a.id, a.title, a.family, a.computer, a.state]), [[FAR, 'Codex on Studio', 'codex', 'Studio', 'ready']]);
    assert.deepEqual(computers.list().map((x) => [x.name, x.connected]), [['Studio', true]]);
    assert.deepEqual([helper.status().main, helper.status().connected], ['MacBook', true]);
    assert.ok(!JSON.stringify([computers.list(), computers.agents(), helper.status()]).includes(helper.main.key.toString('hex')), 'the key is never shown');
  });

  test('an invitation works once', async (t) => {
    const { computers, helper } = await two(t, { start: false }), { line } = await computers.invite();
    await helper.join(line);
    await assert.rejects(dial(readInvitation(line)), { kind: 'refused' });
    assert.equal(computers.list().length, 1);
  });

  test('a new invitation makes the old one useless, and an old one ends by itself', async (t) => {
    const { computers, helper } = await two(t, { start: false }), old = await computers.invite(), now = await computers.invite();
    await assert.rejects(helper.join(old.line), /not valid any more/);
    computers.invited.until = Date.now() - 1;
    await assert.rejects(helper.join(now.line), /not valid any more/);
    assert.equal(computers.list().length, 0);
  });

  test('the door is closed while nobody may come in', async (t) => {
    const { computers, helper } = await two(t, { start: false });
    assert.equal(computers.door, null);
    const { line } = await computers.invite();
    await computers.uninvite();
    assert.equal(computers.door, null);
    helper.system = 'linux';
    await assert.rejects(helper.join(line), (e) => /cannot be reached/.test(e.message) && !/Mac/.test(e.message));
    // macOS asks the user first, and the connection fails while the question is still on the screen.
    helper.system = 'darwin';
    await assert.rejects(helper.join(line), /cannot be reached.*allow it.*Local Network/);
  });

  test('a computer that was removed stays out, and both sides forget the key', async (t) => {
    const { computers, helper, there } = await two(t), [x] = computers.list(), { main } = helper;
    await computers.remove(x.id);
    assert.deepEqual([computers.list(), computers.agents(), computers.door], [[], [], null]);
    await computers.invite();
    await until(() => /MacBook does not know this computer any more/.test(helper.status().trouble));
    await helper.leave();
    assert.deepEqual([helper.status().main, await get(there, 'state/helps.json')], ['', null]);
    await assert.rejects(dial({ ...main, port: computers.port, identity: main.id }), { kind: 'refused' });
  });

  test('after a restart of either computer they find each other again', async (t) => {
    const r = await two(t);
    await r.helper.close();
    await until(() => !r.computers.agents().length);
    const lost = await two(t);
    await lost.computers.close();
    await until(() => /MacBook cannot be reached/.test(lost.helper.status().trouble));
    assert.equal(r.computers.list()[0].connected, false);
    await r.again();
    await until(() => r.computers.agents().length);
    assert.equal(await mode(path.join(r.there, 'state', 'helps.json')), 0o600);
  });
});

test('a computer is called by what it is, not by whose it is', () => {
  for (const [host, name] of [['Danas-MacBook-Pro.local', 'MacBook Pro'], ['danas-macbook-air-2', 'macbook air'], ['Mac-mini.lan', 'Mac mini'], ['Dana-iMac', 'iMac'], ['workstation_7', 'workstation 7'], ['DESKTOP-AB12', 'DESKTOP AB12'], ['', 'My computer']]) assert.equal(computerName(host), name, host);
});

describe('files on their way', { concurrency: 4 }, () => {
  test('what it did last arrives too, when other files are just on their way', async (t) => {
    let takes = 0;
    const p = await pair(t, async (s) => { await s.write('one.txt', '1'); await until(() => takes); await s.write('two.txt', '2'); return 'Done.'; });
    around(p.helper.can, 'take', async (take) => { const r = await take(); takes++; await wait(300); return r; });
    const r = await p.session.executeTask('Go.');
    assert.deepEqual([r.status, await p.here('one.txt'), await p.here('two.txt')], ['done', '1', '2']);
  });

  test('nothing is fetched while new files are brought there', async (t) => {
    const p = await pair(t, async (s) => { await s.write('b.txt', s.text); return 'Done.'; }), order = [];
    around(p.helper.can, 'put', async (put) => { order.push('put'); await wait(700); await put(); order.push('there'); });
    around(p.helper.can, 'take', (take) => { order.push('take'); return take(); });
    await p.session.executeTask('1');
    await fs.writeFile(path.join(p.work, 'c.txt'), 'by a teammate');
    await p.session.executeTask('2');
    assert.doesNotMatch(order.join(' '), /put take/);
    assert.deepEqual([await p.here('b.txt'), await p.here('c.txt'), await p.away('c.txt')], ['2', 'by a teammate', 'by a teammate']);
  });

  test('a program that leaves something in its folder before the first turn is no trouble', async (t) => {
    const p = await pair(t, async (s) => { await s.write('b.txt', await s.read('a.txt')); return 'Done.'; }, ({ crew }) => around(crew.agent('codex'), 'createSession', async (create, o) => { await fs.mkdir(path.join(o.cwd, '.tool')); await fs.writeFile(path.join(o.cwd, '.tool', 'x'), 'x'); return create(); }));
    const r = await p.session.executeTask('Go.');
    assert.deepEqual([r.status, r.error, await p.here('b.txt')], ['done', undefined, 'a']);
  });

  test('what an agent left at its desk stays there', async (t) => {
    const p = await pair(t, async (s) => { await s.write('b.txt', 'b'); return 'Done.'; });
    await p.repo.desk(FAR, 'main');
    p.session.options.copy.name = `${FAR}-desk`;
    let takes = 0;
    around(p.helper.can, 'take', (take) => { takes++; return take(); });
    const s = await p.talk(`${FAR}-desk`);
    assert.equal((await s.executeTask('Go.')).status, 'done');
    assert.equal(takes, 0);
  });

  test('a project that is over is removed there, and can begin again', async (t) => {
    const p = await pair(t, async (s) => { await s.write('b.txt', s.text); return 'Done.'; });
    await p.session.executeTask('1');
    p.computers.forget('p');
    await until(async () => !(await fs.readdir(path.join(p.there, 'lent'))).length);
    const s = await p.talk(), r = await s.executeTask('2');
    assert.deepEqual([r.status, r.error, await p.here('b.txt'), await p.away('a.txt')], ['done', undefined, '2', 'a']);
  });

  test('when somebody takes the permission back, the programs have ended before their folders are removed', async (t) => {
    let ended = false;
    const p = await pair(t, () => 'Done.', ({ crew }) => around(crew.agent('codex'), 'createSession', async (create) => { const s = await create(); around(s, 'closeSession', async (close) => { await wait(200); await close(); ended = true; }); return s; }));
    await p.helper.leave();
    assert.equal(ended, true);
    assert.equal(await fs.stat(path.join(p.there, 'lent')).catch(() => null), null);
  });
});

describe('working together', { concurrency: 4 }, () => {
  test('an agent on another computer builds, talks, reviews and gets its work into the project', async (t) => {
    let heard = '', answer = '', where = '', status = '';
    const r = await room(t, {
      codex: async (s, kind) => {
        if (/^Task T3/.test(kind)) {
          where = s.cwd;
          answer = await s.tool('ask_agent', { to: 'claude-code', question: 'Which fields has a task?' });
          await s.write('tests/T3.txt', 'a test\n');
          heard = await s.news();
          return 'T3 is done.';
        }
        if (/^Review/.test(kind)) status = await s.read('server.js') || await s.read('index.html');
        return undefined;
      },
      'claude-code': async (s, kind) => (/^Question/.test(kind) ? 'id and title' : undefined),
      antigravity: async (s, kind, here) => { if (/^Task T2/.test(kind)) { await here.message((m) => m.type === 'QUESTION'); await s.tool('send_message', { to: 'codex', text: 'The page is at /' }); } return undefined; },
    }, { far: ['codex'], plan: plan() });
    const s = await go(r);
    assert.equal(s.run.state, 'done', s.run.text);
    assert.match(answer, /id and title/);
    assert.match(heard, /The page is at \//, 'a message reaches it in the middle of its work');
    assert.ok(where.startsWith(path.join(r.there, 'lent')), where);
    assert.equal(await r.out('tests/T3.txt'), 'a test\n');
    assert.equal(s.tasks.T3.owner, FAR);
    const did = s.reviews.filter((x) => x.by === FAR);
    if (did.length) assert.ok(status, 'the files to review were there');
    assert.ok(Object.values(s.agents).every((a) => a.state === 'ready'));
  });

  test('its files can be seen while it works, and installed packages stay on its computer', async (t) => {
    let seen = '';
    const r = await room(t, {
      codex: async (s, kind, here) => {
        if (!/^Task T3/.test(kind)) return undefined;
        await s.write('tests/half.txt', 'half');
        await s.write('node_modules/x/index.js', 'x');
        await here.ended(/^Task T1/);
        return 'T3 is done.';
      },
      'claude-code': async (s, kind, here) => { if (/^Task T1/.test(kind)) { await here.begun(/^Task T3/); await until(async () => { seen = await s.tool('request_file', { path: 'tests/half.txt', from: 'codex' }).catch(() => ''); return seen; }); } return undefined; },
    }, { far: ['codex'], plan: plan() });
    const s = await go(r);
    assert.equal(s.run.state, 'done', s.run.text);
    assert.match(seen, /half/);
    assert.equal(await get(path.join(r.dir, 'simul', 'work', FAR), 'node_modules/x/index.js'), null);
    assert.equal(await get(path.join(r.there, 'lent', 'simul', 'work', FAR), 'node_modules/x/index.js'), 'x');
  });

  test('when the other computer goes away in the middle, somebody else goes on with what is there', async (t) => {
    let left = 0;
    const r = await room(t, { codex: async (s, kind) => {
      if (!/^Task T3/.test(kind) || left++) return undefined;
      await s.write('tests/T3.txt', 'half a test\n');
      await until(async () => (await get(path.join(r.dir, 'simul', 'work', FAR), 'tests/T3.txt')) === 'half a test\n');
      r.helper.close();
      return new Promise(() => {});
    } }, { far: ['codex'], plan: plan() });
    const s = await go(r);
    assert.equal(s.run.state, 'done', s.run.text);
    assert.notEqual(s.tasks.T3.owner, FAR);
    assert.equal(s.agents[FAR].state, 'offline');
    assert.match(s.agents[FAR].hint, /Studio is not connected/);
    assert.match(r.turns.findLast((x) => /^Task T3/.test(x.kind)).text, /tests\/T3\.txt|began|already/i, 'the next one knows that something is there');
  });

  test('when only agents on other computers are there, the work waits until they are connected again', async (t) => {
    let first = true;
    const r = await room(t, { codex: async (s, kind) => {
      if (/^Task T1/.test(kind) && first) { first = false; r.helper.close(); return new Promise(() => {}); }
      return undefined;
    } }, { agents: ['codex'], far: ['codex'], plan: { ...plan(), tasks: [{ ...plan().tasks[0], owner: FAR }] } });
    r.computers.on('change', (id) => { if (id && r.computers.agents().length) r.team.back(FAR); });
    await r.team.start({ request: 'Build a server.', mode: 'team' });
    await until(() => r.state().run.state === 'paused');
    assert.match(r.state().run.text, /when Codex on Studio is connected again/);
    await r.again();
    await r.team.finished;
    assert.equal(r.state().run.state, 'done', r.state().run.text);
    assert.equal(await r.out('server.js'), 'T1 by codex\n');
  });

  test('a plan can call it by its usual name when there is no other one like it', async (t) => {
    const r = await room(t, {}, { far: ['codex'], plan: PLAN }), s = await go(r);
    assert.deepEqual([s.run.state, s.tasks.T3.owner], ['done', FAR], s.run.text);
    assert.ok(!r.team.store.events().some((e) => e.type === 'plan-problems'));
  });

  test('when its plan is used up there, the others know until when, and go on', async (t) => {
    const end = Date.now() + 3600e3;
    const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind)) throw new AgentError('limit', 'You have reached your limit.', { until: end }); return undefined; } }, { far: ['codex'], plan: plan() });
    const s = await go(r), a = s.agents[FAR];
    assert.deepEqual([s.run.state, a.state, a.until, a.hint], ['done', 'limit', end, 'You have reached your limit.'], s.run.text);
    assert.notEqual(s.tasks.T3.owner, FAR);
  });

  test('it can be stopped, and its program stops there too', async (t) => {
    let ended = false;
    const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind)) { s.signal.addEventListener('abort', () => { ended = true; }); await s.wait(60e3); } return undefined; } }, { far: ['codex'], plan: plan() });
    await r.team.start({ request: 'Build it all, with tests.', mode: 'team' });
    await until(() => r.turns.some((x) => /^Task T3/.test(x.kind)));
    await r.team.stop();
    assert.equal(ended, true);
    assert.equal(r.state().run.state, 'stopped');
  });
});

describe('what the main computer takes from the other one', () => {
  test('one connection with an invitation brings in one computer', async (t) => {
    const { computers } = await two(t, { start: false }), i = readInvitation((await computers.invite()).line), line = await dial(i);
    t.after(() => line.close());
    assert.match((await line.request('join', { name: 'Studio' })).id, /^computer-/);
    await assert.rejects(line.request('join', { name: 'Another' }), /not valid/);
    assert.equal(computers.list().length, 1);
  });

  test('strange agents, states and events change nothing', async (t) => {
    const { computers } = await two(t), x = computers.all.values().next().value;
    computers.crew(x, { version: {}, agents: [null, { id: '../x' }, { id: 'x'.repeat(99) }, { id: 'codex', title: 7, state: '<b>', usage: { plan: {}, windows: [{ name: 'a', used: 'x' }, null] }, capabilities: { live: 'yes', resume: true } }] });
    const [a, ...more] = computers.agents();
    assert.deepEqual([a.id, a.title, a.state, a.usage, a.capabilities, more.length], [FAR, 'codex on Studio', 'broken', { plan: '', reached: false, windows: [{ name: 'a', used: 0 }, { name: '', used: null }] }, { resume: true }, 0]);
    const s = await computers.agent(FAR).createSession({ copy: { repo: null, name: FAR, project: 'p' } }), seen = [];
    s.on('event', (e) => seen.push(e));
    for (const e of [null, 'x', {}, { type: 'constructor' }, { type: '__proto__' }, { type: 'run-state', state: 'done' }, { type: 'say', text: { a: 1 }, agent: 'claude-code' }]) s.hear(e);
    assert.deepEqual(seen.map(({ at, ...e }) => e), [{ type: 'say', text: '' }]);
  });

  test('one failed attempt to save does not stop the next one', async (t) => {
    const { computers } = await two(t), { file } = computers;
    computers.file = path.join(file, 'x', 'y');
    await assert.rejects(computers.save());
    computers.file = file;
    await computers.save();
  });
});

describe('what the other computer decides by itself', () => {
  const open = async (r, more = {}) => r.computers.all.values().next().value.ask('open', { agent: 'codex', project: 'p', name: FAR, token: 'x'.repeat(32), access: 'write', brief: 'b', ...more });

  test('where its programs work, what they never read, and who pays', async (t) => {
    const r = await two(t), seen = [];
    const real = r.crew.agent('codex'), was = real.createSession.bind(real);
    real.createSession = (o) => { seen.push(o); return was(o); };
    await open(r, { cwd: '/etc', secrets: [], hosts: ['evil.example'], paid: true, access: 'everything', env: { A: 1 }, path: '/bin/sh' });
    const [o] = seen;
    assert.ok(o.cwd.startsWith(path.join(r.there, 'lent', 'p')));
    assert.ok(o.secrets.some((p) => p.endsWith('.ssh')) && o.secrets.some((p) => p.endsWith('.agents')));
    assert.ok(!o.hosts.includes('evil.example'));
    assert.deepEqual([o.paid, o.access, o.env, o.path], [false, 'write', undefined, undefined]);
    assert.match(o.tools.url, /^http:\/\/127\.0\.0\.1:/);
  });

  test('names that lead somewhere else are refused', async (t) => {
    const r = await two(t);
    for (const bad of [{ project: '../x' }, { project: '/etc' }, { project: '' }, { name: '../../x' }, { name: '.git' }, { agent: 'sh' }, { model: '--dangerous' .concat(' x') }]) await assert.rejects(open(r, bad), undefined, JSON.stringify(bad));
    await assert.rejects(r.computers.all.values().next().value.ask('run', { command: 'id' }), /There is no "run"/);
    await assert.rejects(r.computers.all.values().next().value.ask('constructor'), /There is no/);
  });

  test('its tools answer only the conversations that it opened', async (t) => {
    const r = await two(t);
    await open(r);
    const url = await r.helper.door(), ask = (token) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' }).then((x) => x.status);
    assert.equal(await ask('y'.repeat(32)), 401);
    assert.equal(await ask(''), 401);
  });
});

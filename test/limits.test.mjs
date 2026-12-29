// The right agent and the right model for each part, and the limits that the user sets.
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { counting } from '../agents/limits.mjs';
import { Record } from '../team/record.mjs';
import { chooseAgent } from '../team/tasks.mjs';
import { approve, go, json, PLAN, room, until, versions, wait } from './fakes/team.mjs';

const each = (f) => ({ antigravity: f, 'claude-code': f, codex: f });
const HOUR = 3600e3;
// Every turn is likely to need so many tokens.
const EACH = (n) => ({ guess: { planning: n, building: n, talking: n, reviewing: n, joining: n, final: n, antigravity: {}, 'claude-code': {}, codex: {} } });
const plan = (...tasks) => ({ ...PLAN, interfaces: [], tasks: tasks.map((t, i) => ({ id: `T${i + 1}`, title: `Part ${i + 1}`, kind: 'backend', goal: 'It exists', files: [`f${i + 1}.txt`], needs: [], uses: [], done_when: ['it is there'], ...t })) });
const tells = (s, windows) => s.session.tell({ type: 'limits', plan: 'plus', reached: false, windows });

describe('choosing with evidence, and limits', { concurrency: 4 }, () => {

// ---- the record ----

test('results are kept for each agent and for each model that it used, with the time it took', () => {
  const r = new Record('');
  for (const first of [true, true, false]) r.part('codex', 'backend', first, { by: 'small one', ms: 60e3 });
  r.part('codex', 'backend', true, { by: 'big one', ms: 240e3 });
  assert.equal(r.rate('codex', 'backend').toFixed(2), '0.67');
  assert.equal(r.rate('codex', 'backend', 'small one').toFixed(2), '0.60');
  assert.equal(r.rate('codex', 'backend', 'big one'), null, 'one result says nothing yet');
  assert.equal(r.time('codex', 'backend'), 105e3);
  assert.equal(r.time('codex', 'frontend'), null);
  r.part('codex', 'docs', true);
  assert.equal(r.time('codex', 'docs'), null, 'nobody knows how long it took');
});

// ---- who does a part ----

const A = { id: 'a', title: 'A', state: 'ready' }, B = { id: 'b', title: 'B', state: 'ready' };
const used = (a, n, more) => ({ ...a, limits: { windows: [{ name: '5 hours', used: n, ...more }] } });

test('an agent with more left of its plan is asked first, and a limit that has started again does not count', () => {
  const task = { kind: 'backend' };
  assert.equal(chooseAgent(task, [used(A, 70), used(B, 10)]).id, 'b');
  assert.equal(chooseAgent(task, [used(A, 30), used(B, 10)]).id, 'a', 'as long as there is plenty, it makes no difference');
  assert.equal(chooseAgent(task, [used(A, 99, { until: Date.now() - 1 }), B]).id, 'a');
  assert.match(chooseAgent(task, [used(A, 90)]).why, /90% of its plan is used/);
  assert.equal(chooseAgent(task, [used(A, 50), used(B, 10)], { reserve: 40 }).id, 'b', 'half of the plan is nearly all of what it may use');
});

test('when two are equally good, the faster one is asked, by real times', () => {
  const task = { kind: 'backend' }, time = (id) => ({ a: 10 * 60e3, b: 4 * 60e3 })[id];
  const c = chooseAgent(task, [A, B], { time });
  assert.equal(c.id, 'b');
  assert.match(c.why, /4 min/);
  assert.equal(chooseAgent(task, [A, B], { time, rate: (id) => ({ a: 0.9, b: 0.4 })[id] }).id, 'a', 'being right counts more than being fast');
  assert.equal(chooseAgent(task, [A, B], { time: (id) => (id === 'b' ? 60e3 : null) }).id, 'a', 'a time alone says nothing');
});

test('a limit that belongs to another model does not count', () => {
  const claude = [{ name: '5 hours', used: 10 }, { name: '7 days, Opus', used: 90, only: 'opus' }], of = (list, model) => counting(list, model).map((w) => w.used);
  assert.deepEqual(of(claude, 'claude-opus-5-6'), [10, 90]);
  assert.deepEqual(of(claude, 'claude-haiku-5-5'), [10]);
  const gemini = [{ name: 'Gemini 4 Neon', used: 95, only: 'Gemini 4 Neon' }, { name: 'Gemini 4', used: 40, only: 'Gemini 4' }, { name: 'Claude Sonnet', used: 5, only: 'Claude Sonnet' }];
  assert.deepEqual(of(gemini, 'gemini-4-neon-high'), [95]);
  assert.deepEqual(of(gemini, 'gemini-4'), [40]);
  assert.deepEqual(of(gemini, 'something new'), [5], 'it is not stopped by a limit that may not be its own');
  assert.deepEqual(of([], 'x'), []);
});

// ---- a share of the plan that stays with the user ----

test('an agent stops at the share of its plan that the user keeps back, and the others go on', async (t) => {
  const end = Date.now() + HOUR;
  const r = await room(t, { codex: async (s, kind) => { if (/^Task T1/.test(kind)) tells(s, [{ name: '5 hours', used: 81, until: end }]); return undefined; } }, { settings: { reserve: 20 }, plan: plan({ owner: 'codex' }, { owner: 'codex', needs: ['T1'] }, { owner: 'claude-code' }) });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(s.tasks.T1.owner, 'codex', 'what it was building when it got there is finished');
  assert.notEqual(s.tasks.T2.owner, 'codex');
  assert.deepEqual([s.agents.codex.state, s.agents.codex.until, s.agents.codex.kept], ['limit', end, true]);
  assert.match(s.agents.codex.hint, /20%/);
  assert.equal(s.log.filter((l) => l.agent === 'codex' && /20%.*for yourself/.test(l.text)).length, 1, 'the user is told once');
});

test('without a share that is kept back, a plan is used until its end', async (t) => {
  const r = await room(t, { codex: async (s) => { tells(s, [{ name: '5 hours', used: 97, until: Date.now() + HOUR }]); return undefined; } });
  assert.equal((await go(r)).agents.codex.state, 'ready');
});

test('an agent is there again when its limit starts again', async (t) => {
  const r = await room(t, {}, { settings: { backMs: 10 } }), state = (id) => r.state().agents[id].state;
  r.team.away('codex', 'limit', 'x', Date.now() + 200);
  r.team.away('claude-code', 'limit', 'x');
  await until(() => state('codex') === 'ready');
  assert.equal(state('claude-code'), 'limit', 'nobody knows when this one ends');
});

test('when everybody has used what they may use, the work waits, until the user gives the kept share free', async (t) => {
  const r = await room(t, each(async (s, kind) => { if (/^Task/.test(kind)) tells(s, [{ name: '5 hours', used: 85, until: Date.now() + HOUR }]); return undefined; }), { settings: { reserve: 20 }, plan: plan({ owner: 'codex' }, { owner: 'claude-code' }, { owner: 'antigravity' }) });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.state().run.state !== 'running');
  assert.deepEqual([r.state().run.state, r.state().run.why], ['paused', 'limit'], r.state().run.text);
  assert.match(r.state().run.text, /you keep back 20%/);
  await r.team.allow({ reserve: 0 });
  assert.deepEqual(Object.values(r.state().agents).map((a) => a.state), ['ready', 'ready', 'ready']);
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
  assert.ok(r.state().reviews.every((x) => !x.self), 'and the reviews were done by somebody else');
});

test('when that is so at the very beginning, the work waits too, also when nobody knows until when', async (t) => {
  const r = await room(t, {}, { settings: { reserve: 50 } });
  for (const [id, used] of [['codex', 91], ['claude-code', 62], ['antigravity', 75]]) { r.team.store.add('limits', { agent: id, plan: 'pro', reached: false, windows: [{ name: '7 days', used }] }); r.agents[id].getUsage = async () => ({ plan: 'pro', windows: [{ name: '7 days', used }] }); }
  await r.team.start({ request: 'Build a task manager with a server, a page and tests.', mode: 'auto' });
  await until(() => r.state().run.state !== 'running');
  assert.deepEqual([r.state().run.state, r.state().run.why, r.state().run.way], ['paused', 'limit', null], r.state().run.text);
  assert.match(r.state().run.text, /you keep back 50%/);
  assert.doesNotMatch(r.state().run.text, /by itself/, 'it does not promise a time that it does not know');
  await r.team.allow({ reserve: 0 });
  await r.team.finished;
  assert.deepEqual([r.state().run.state, r.state().run.way.name], ['done', 'trio'], 'everybody is there when the way is chosen');
});

test('an agent that left the rest of its plan to the user comes back when newer numbers say that there is more', async (t) => {
  const r = await room(t, {}, { settings: { reserve: 50 } }), limits = (used) => { r.team.store.add('limits', { agent: 'codex', plan: 'pro', reached: false, windows: [{ name: '7 days', used }] }); r.team.hold('codex'); return [r.state().agents.codex.state, !!r.state().agents.codex.kept]; };
  assert.deepEqual(limits(51), ['limit', true]);
  assert.deepEqual(limits(52), ['limit', true]);
  assert.deepEqual(limits(3), ['ready', false]);
  r.team.away('codex', 'limit', 'The program itself said so.');
  assert.deepEqual(limits(3), ['limit', false], 'what the program itself said counts more than its numbers');
});

test('what is left of a plan is asked again during the work, but not all the time', async (t) => {
  const r = await room(t, {}, { settings: { reserve: 30, usageMs: 60e3 } });
  let asked = 0;
  r.agents['claude-code'].getUsage = async () => { asked++; return { plan: 'max', reached: false, windows: [{ name: '5 hours', used: 75, until: Date.now() + HOUR }] }; };
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(asked, 1);
  assert.equal(s.agents['claude-code'].limits.windows[0].used, 75);
  assert.equal(s.agents['claude-code'].state, 'limit');
});

test('a review waits a little for somebody who will be back soon, instead of leaving it to the author', async (t) => {
  const r = await room(t, { codex: async (s, kind) => { if (/^Task/.test(kind)) await s.write('f1.txt', 'x'); return undefined; }, 'claude-code': async (s, kind) => { if (/^Plan/.test(kind)) tells(s, [{ name: '5 hours', used: 100, until: Date.now() + 1500 }]); return undefined; } }, { agents: ['codex', 'claude-code'], settings: { backMs: 10, roles: { backend: 'codex' } }, plan: plan({ owner: 'codex' }) });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(s.reviews.map((x) => [x.by, !!x.self]), [['claude-code', false]]);
});

// The limit is over, and simul ai has not asked the program again yet. The author got the review in exactly these moments.
test('a review also waits in the short time between the end of a limit and the return', async (t) => {
  let until = 0;
  const r = await room(t, { codex: async (s, kind) => { if (/^Task/.test(kind)) { while (Date.now() < until + 50) await wait(10); await s.write('f1.txt', 'x'); } return undefined; }, 'claude-code': async (s, kind) => { if (/^Plan/.test(kind)) tells(s, [{ name: '5 hours', used: 100, until: until = Date.now() + 400 }]); return undefined; } }, { agents: ['codex', 'claude-code'], settings: { backMs: 1500, roles: { backend: 'codex' } }, plan: plan({ owner: 'codex' }) });
  const s = await go(r);
  assert.deepEqual(s.reviews.map((x) => [x.by, !!x.self]), [['claude-code', false]]);
});

// ---- a limit in tokens ----

test('the work pauses at a limit in tokens, and goes on when more are allowed', async (t) => {
  const r = await room(t, each(async (s) => { s.session.turn.usage = { input: 1000, cached: 50000, output: 500, total: 51500 }; return undefined; }), { settings: { budget: EACH(1500) } });
  await r.team.start({ request: 'Build a task manager with a server, a page and tests.', mode: 'team', budget: { tokens: 6000 } });
  await until(() => r.state().run.state !== 'running');
  const { run } = r.state();
  assert.deepEqual([run.state, run.why, run.over], ['paused', 'budget', 'tokens'], run.text);
  assert.match(run.text, /6,000 tokens/);
  assert.equal(run.fresh % 1500, 0, 'text that is only read again does not count');
  assert.ok(run.fresh > 0 && run.fresh <= 6000, String(run.fresh));
  await r.team.allow({ tokens: 1e6 });
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
  assert.ok(r.state().run.budget.tokens > 1e6);
});

test('a limit in turns also holds when several agents begin at the same moment', async (t) => {
  // Three want to make a proposal at once, but only two turns are allowed.
  const r = await room(t, {}, { settings: { turns: 2 } });
  await r.team.start({ request: 'Build a task manager with a server, a page and tests.', mode: 'team' });
  await until(() => r.state().run.state === 'paused' && Object.values(r.state().agents).every((a) => !Object.keys(a.doing).length));
  assert.equal(r.state().run.turns, 2);
  assert.equal(r.turns.length, 2);
});

test('a limit in tokens is noticed in the middle of a turn, when the program tells what it has used', async (t) => {
  let go;
  const held = new Promise((ok) => { go = ok; }), tell = (s, input) => { s.session.turn.usage = { input, cached: 0, output: 0, total: input }; s.session.tell({ type: 'usage', turn: { ...s.session.turn.usage } }); };
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task/.test(kind)) { tell(s, 900); await wait(50); tell(s, 6500); await held; } return undefined; } }, { settings: { budget: EACH(100) } });
  await r.team.start({ request: 'Build a task manager with a server, a page and tests.', mode: 'trio', budget: { tokens: 6000 } });
  await until(() => r.state().run.state !== 'running');
  assert.deepEqual([r.state().run.state, r.state().run.over], ['paused', 'tokens'], 'while the turn still runs');
  assert.ok(r.turns.find((x) => x.agent === 'claude-code' && /^Task/.test(x.kind)).to === undefined);
  assert.ok(r.team.spent() >= 6500);
  go();
  await r.team.allow({ tokens: 1e6 });
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
  assert.ok(r.state().run.budget.tokens >= 1e6 + 6500, 'what the running turn had used is not given away twice');
});

test('with a fixed number of corrections a part is given up after them, and nobody else starts it once more', async (t) => {
  const no = (s) => json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'index.html', line: 1, description: `Still wrong, ${s.text.length}` }], checked: ['read it'], notChecked: [] });
  const r = await room(t, each(async (s, kind) => (/^Review.*T2/.test(kind) ? no(s) : /^Fix/.test(kind) ? (await s.write('index.html', `try ${Math.random()}\n`), 'Changed.') : undefined)), { settings: { corrections: 1 } });
  const s = await go(r, undefined, 'trio');
  assert.equal(s.run.state, 'incomplete');
  assert.equal(s.tasks.T2.state, 'FAILED');
  assert.match(s.tasks.T2.why, /1 correction/);
  assert.equal(r.turns.filter((x) => /^(Fix|Task) T2/.test(x.kind)).length, 2, 'built once, corrected once');
});

// Found in a rehearsal of the small live test: bringing a part together with the rest counted as its one correction.
test('a mistake that only shows when the parts are together may still be corrected, when one correction is allowed', async (t) => {
  const text = (dir, f) => { try { return readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const run = async (dir) => { const all = ['server.js', 'index.html'].map((f) => text(dir, f)), bad = all.every(Boolean) && !all.some((x) => /right now/.test(x)); return { ok: !bad, command: 'npm test', output: bad ? 'not ok 1 - they fit' : '', summary: bad ? '1 test failed: they fit' : '1 passed', passed: bad ? 0 : 1, failed: bad ? 1 : 0 }; };
  const r = await room(t, each(async (s, kind) => (/^Fix/.test(kind) ? (await s.write(/T1/.test(kind) ? 'server.js' : 'index.html', 'right now\n'), 'Changed.') : undefined)), { settings: { corrections: 1 }, checks: { run }, plan: { ...PLAN, tasks: PLAN.tasks.slice(0, 2).map((x) => ({ ...x, needs: [], uses: [] })), interfaces: [] } });
  const s = await go(r, undefined, 'trio');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(r.turns.filter((x) => /^Fix/.test(x.kind)).length, 1);
});

test('a finished part that was corrected before is not opened again, when only one correction is allowed', async (t) => {
  const said = [], report = (s) => s.tool('report_problem', { about: 'T1', problem: `It loses tasks, seen ${said.length}.` }).then((x) => said.push(x), (e) => said.push(e.message));
  const r = await room(t, { codex: async (s, kind, here) => { if (/^Task T3/.test(kind)) { await until(() => here.state().tasks.T1.merged); await report(s); await report(s); } return undefined; } }, { settings: { corrections: 1 } });
  await go(r, undefined, 'trio');
  assert.match(said[0], /new task T4/);
  assert.match(said[1], /only 1 correction/i);
  assert.equal(Object.values(r.state().tasks).filter((x) => x.fixes === 'T1').length, 1);
});

// ---- a model for each kind of part ----

const LEVELS = Object.fromEntries(['antigravity', 'claude-code', 'codex'].map((id) => [id, { small: { model: 'tiny', effort: 'low' }, hard: { model: 'giant' } }]));
const model = (s) => s.session.options.model || 'usual';

test('small parts go to the lighter model and hard parts to the stronger one, each in a conversation of its own', async (t) => {
  const seen = [];
  const r = await room(t, each(async (s, kind) => { seen.push([kind, model(s), s.session.options.effort || '', s.session.id, s.agent]); return undefined; }), { settings: { levels: LEVELS, roles: { backend: 'codex' } }, plan: plan({ owner: 'codex', risk: 'low' }, { owner: 'codex', risk: 'high' }, { owner: 'codex' }, { owner: 'claude-code', kind: 'docs' }) });
  const s = await go(r), at = (re) => seen.find(([k]) => re.test(k));
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(at(/^Task T1/).slice(1, 3), ['tiny', 'low']);
  assert.deepEqual(at(/^Task T2/).slice(1, 3), ['giant', '']);
  assert.equal(at(/^Task T3/)[1], 'usual');
  assert.ok(seen.filter(([k]) => !/^Task/.test(k)).every(([, m]) => m === 'usual'), 'planning and reviewing is done by the usual one');
  assert.equal(new Set(seen.filter(([k, , , , a]) => /^Task/.test(k) && a === 'codex').map((x) => x[3])).size, 3);
  assert.deepEqual([s.tasks.T1.model, s.tasks.T2.model, s.tasks.T3.model], ['tiny, effort low', 'giant', '']);
});

test('a small change goes to the lighter model, and so does an instruction that everybody finds small', async (t) => {
  const by = {}, seen = (name) => each(async (s, kind) => { if (/^Task T1/.test(kind)) by[name] = model(s); if (kind === 'Proposal') return json({ size: name === 'everybody' || s.agent === 'codex' ? 'small' : 'medium', approach: 'x', parts: [] }); return undefined; });
  const small = await room(t, seen('change'), { files: { 'index.html': '<h1>Hi</h1>' }, settings: { levels: LEVELS } });
  assert.equal((await go(small, 'Rename the title to Hello.', 'auto')).run.way.name, 'pair');
  const all = await room(t, seen('everybody'), { settings: { levels: LEVELS } });
  assert.equal((await go(all, 'Make a page that says hello.')).run.way.name, 'pair');
  const user = await room(t, seen('chosen'), { settings: { levels: LEVELS } });
  assert.equal((await go(user, 'Make a page that says hello.', 'pair')).run.state, 'done');
  assert.deepEqual(by, { change: 'tiny', everybody: 'tiny', chosen: 'usual' });
});

test('when the lighter model was not enough, the usual one goes on with what is there', async (t) => {
  const seen = [], record = new Record('');
  let looked = 0;
  const r = await room(t, each(async (s, kind) => {
    if (/T1/.test(kind) && !/^Review/.test(kind)) { seen.push([kind, model(s), s.text]); await s.write('f1.txt', `${await s.read('f1.txt') || ''}${model(s)}\n`); return `Made by ${model(s)}.`; }
    if (/^Review of T1/.test(kind) && !looked++) return approve(s, { status: 'CHANGES_REQUIRED', issues: [{ severity: 'major', file: 'f1.txt', description: 'The second half is missing.' }] });
    return undefined;
  }), { record, settings: { levels: LEVELS }, plan: plan({ owner: 'codex', risk: 'low' }, { owner: 'claude-code' }) });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(seen.map(([k, m]) => [/^Task T1/.test(k), m]), [[true, 'tiny'], [true, 'usual']]);
  assert.match(seen[1][2], /lighter model.*f1\.txt.*Made by tiny/s, 'it knows what is there and why it was asked');
  assert.match(seen[1][2], /The second half is missing/);
  assert.equal(await r.out('f1.txt'), 'tiny\nusual\n');
  assert.equal(s.tasks.T1.owner, 'codex');
  const row = record.rows.codex.backend;
  assert.deepEqual([row.by['tiny, effort low'].parts, row.by['tiny, effort low'].first], [1, 0]);
  assert.deepEqual([row.by.usual.parts, row.by.usual.first], [1, 1]);
});

test('a lighter model with clearly worse results gets no more of these parts', async (t) => {
  const record = new Record('');
  for (let i = 0; i < 4; i++) { record.part('codex', 'backend', false, { by: 'tiny, effort low' }); record.part('codex', 'backend', true, { by: 'usual' }); record.part('codex', 'docs', true, { by: 'tiny, effort low' }); }
  const seen = {};
  const r = await room(t, each(async (s, kind) => { const [, id] = kind.match(/^Task (T\d)/) || []; if (id) seen[id] = model(s); return undefined; }), { record, settings: { levels: LEVELS, roles: { backend: 'codex', docs: 'codex' } }, plan: plan({ owner: 'codex', risk: 'low' }, { owner: 'codex', risk: 'low', kind: 'docs' }) });
  assert.equal((await go(r)).run.state, 'done');
  assert.deepEqual(seen, { T1: 'usual', T2: 'tiny' });
});

test('a model that is not there does not stop the agent: its usual one does the work, and the user is told', async (t) => {
  const seen = [];
  const r = await room(t, each(async (s, kind) => { if (/^Task/.test(kind)) seen.push([kind.slice(0, 7), model(s)]); if (model(s) === 'tiny') throw Object.assign(new Error('The model tiny does not exist.'), { kind: 'model' }); return undefined; }), { settings: { levels: LEVELS, roles: { backend: 'codex' } }, plan: plan({ owner: 'codex', risk: 'low' }, { owner: 'codex', risk: 'low' }) });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(seen, [['Task T1', 'tiny'], ['Task T1', 'usual'], ['Task T2', 'usual']]);
  assert.equal(s.agents.codex.state, 'ready');
  assert.equal(s.log.filter((l) => /tiny/.test(l.text) && l.agent === 'codex' && l.level === 'warn').length, 1);
});

test('a part that keeps failing gets a last try with the stronger model before it is given up', async (t) => {
  const seen = [];
  const r = await room(t, { codex: async (s, kind) => { if (!/T1/.test(kind) || /^Review/.test(kind)) return undefined; seen.push(model(s)); await s.write(model(s) === 'giant' ? 'good.txt' : 'try.txt', `${seen.length}`); return 'done'; } }, {
    agents: ['codex'], settings: { levels: LEVELS }, plan: plan({ owner: 'codex' }), checks: { run: async (dir) => (existsSync(path.join(dir, 'try.txt')) || existsSync(path.join(dir, 'good.txt')) ? { ok: existsSync(path.join(dir, 'good.txt')), command: 'npm test', output: existsSync(path.join(dir, 'good.txt')) ? 'ok' : 'not ok 1 - it works', summary: '' } : { skipped: true, why: 'nothing there yet' }) } });
  await r.team.start({ request: 'Build it.', mode: 'pair' });
  await r.team.finished;
  const s = r.state();
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(seen, ['usual', 'usual', 'giant']);
  assert.ok(s.log.every((l) => !/could not be finished/.test(l.text)));
});

const LIST = async () => [{ id: 'middle' }, { id: 'big', name: 'Big' }].map((m) => ({ name: m.id, efforts: [], ...m }));
const none = each(async (s) => { if (model(s) === 'gone') throw Object.assign(new Error('The model gone does not exist.'), { kind: 'model' }); return undefined; });

test('when the chosen model of an agent cannot be used, the user hears why and what else there is, and nothing is switched', async (t) => {
  const r = await room(t, none, { settings: { models: { codex: 'gone' } } });
  r.agents.codex.listModels = LIST;
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(s.agents.codex.state, 'broken');
  assert.ok(r.turns.filter((x) => x.agent === 'codex').length <= 1, 'it did nothing with another model');
  const told = s.log.filter((l) => l.agent === 'codex' && l.level === 'warn').map((l) => l.text).join(' ');
  assert.match(told, /"gone".*does not exist.*middle, Big/);
});

test('it goes on with its usual model when the user decided that before, and says so', async (t) => {
  const r = await room(t, none, { settings: { models: { codex: 'gone' }, efforts: { codex: 'high' }, instead: { codex: true } } });
  r.agents.codex.listModels = LIST;
  const s = await go(r);
  assert.deepEqual([s.run.state, s.agents.codex.state], ['done', 'ready']);
  assert.equal(s.log.filter((l) => l.agent === 'codex' && /"gone".*usual model/.test(l.text)).length, 1, json(s.log));
  assert.ok(s.run.history.some((h) => h.agent === 'codex' && h.status === 'done'));
});

test('which model answered is kept with every turn, and the user is told once when it was another one', async (t) => {
  const r = await room(t, each(async (s) => { if (s.agent === 'codex') s.session.worked('other', 'program', 'mine'); if (s.agent === 'claude-code') s.session.worked('claude-x', 'answer'); return undefined; }));
  const s = await go(r), of = (id) => s.run.history.filter((h) => h.agent === id && h.status === 'done').map((h) => h.model);
  assert.ok(of('codex').length > 1 && of('codex').every((m) => m.id === 'other' && m.set === 'mine'));
  assert.ok(of('claude-code').every((m) => m.id === 'claude-x' && m.from === 'answer'));
  assert.ok(of('antigravity').every((m) => m === undefined), 'what nobody said is not made up');
  assert.deepEqual([s.agents.codex.answered.id, s.agents['claude-code'].answered.id, s.agents.antigravity.answered], ['other', 'claude-x', undefined]);
  assert.equal(s.log.filter((l) => l.agent === 'codex' && l.level === 'warn' && /mine.*other/.test(l.text)).length, 1);
});

test('the model that is really at work can be seen', async (t) => {
  const seen = [];
  const r = await room(t, each(async (s, kind, here) => { if (/^Task T[12]/.test(kind)) { await until(() => here.state().agents[s.agent].model === (s.session.options.model || '')); seen.push(here.state().agents[s.agent].model); } return undefined; }), { settings: { levels: LEVELS, models: { codex: 'middle' }, roles: { backend: 'codex' } }, plan: plan({ owner: 'codex', risk: 'low' }, { owner: 'codex', needs: ['T1'] }) });
  assert.equal((await go(r)).run.state, 'done');
  assert.deepEqual(seen, ['tiny', 'middle']);
});

});

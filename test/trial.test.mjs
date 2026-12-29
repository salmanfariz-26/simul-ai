// The trials: one task, the same checks for everybody, and evidence for each thing that is said about a run. Scripts play
// the developers here, so these tests prove what the trials measure and refuse, and nothing about real AIs.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openBox } from '../box/box.mjs';
import { backend, frontend, tests } from '../example/app.mjs';
import { Checks } from '../team/checks.mjs';
import { accept, browser } from '../trial/accept.mjs';
import { folder } from './fakes/folder.mjs';

const box = await openBox(), checks = new Checks({ box }), locked = { skip: box.ok ? false : box.why }, chrome = await browser();
const names = { api: '/api/tasks', flag: 'done' };
const API = { list: { method: 'GET', path: '/api/tasks' }, add: { method: 'POST', path: '/api/tasks' }, change: { method: 'PATCH', path: '/api/tasks/{id}' }, remove: { method: 'DELETE', path: '/api/tasks/{id}' }, fields: { id: 'id', title: 'title', done: 'done' } };
async function app(change = {}) {
  const dir = folder('trial'), files = { ...Object.fromEntries(Object.entries({ ...backend, ...frontend, ...tests }).map(([f, make]) => [f, make({ ...names, checked: true, safe: true })])), 'api.json': JSON.stringify(API), ...change };
  for (const [f, text] of Object.entries(files)) if (text !== null) { await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await fs.writeFile(path.join(dir, f), text); }
  return dir;
}
const not = (r, value = false) => r.criteria.filter((c) => c.ok === value).map((c) => c.id);

test('a finished app meets every point, each one with what was seen', locked, async () => {
  const r = await accept(await app(), { checks });
  assert.deepEqual(not(r), [], JSON.stringify(r.criteria, null, 1));
  assert.deepEqual(not(r, null), chrome ? [] : ['shown', 'safe']);
  assert.equal(r.ok, !!chrome);
  assert.ok(r.criteria.every((c) => c.proof));
});

test('mistakes are found by trying the app out: a missing check of the title, tasks that are lost, a page that runs HTML', locked, async () => {
  const [open, lost, unsafe] = await Promise.all([
    app({ 'store.mjs': backend['store.mjs']({ ...names, checked: false }) }),
    app({ 'store.mjs': backend['store.mjs']({ ...names, checked: true }).replace('await fs.rename(', 'if (0) await fs.rename(') }),
    app({ 'public/app.js': frontend['public/app.js']({ ...names, safe: false }) }),
  ]).then((all) => Promise.all(all.map((dir) => accept(dir, { checks }))));
  assert.deepEqual(not(open), ['refuse', 'tests']);
  assert.ok(not(lost).includes('lasting'));
  if (chrome) assert.ok(not(unsafe).includes('safe'));
  assert.ok(![open, lost, unsafe].some((r) => r.ok));
});

test('a page that takes only what its own server sends is shown tasks of this server, and none that were made up', { skip: locked.skip || (chrome ? false : 'no browser') }, async () => {
  const strict = `{ const real = fetch; globalThis.fetch = async (...a) => { const r = await real(...a), list = await r.clone().json(); if (Array.isArray(list) && !list.every((t) => typeof t.id === 'string' && t.made)) throw new Error('The server returned an unexpected task list.'); return r; }; }\n`;
  const r = await accept(await app({
    'store.mjs': backend['store.mjs']({ ...names, checked: true }).replace('t.id)) + 1', 'Number(t.id))) + 1').replace('id: next++,', 'id: String(next++), made: Date.now(),'),
    'server.mjs': backend['server.mjs'](names).replace('id = Number(', 'id = ('),
    'public/app.js': strict + frontend['public/app.js']({ ...names, safe: true }),
  }), { checks });
  assert.deepEqual(r.criteria.filter((c) => ['add', 'change', 'remove', 'shown', 'safe'].includes(c.id) && !c.ok), []);
});

test('what could not be checked is open and never counts as met', locked, async () => {
  const [none, empty] = await Promise.all([accept(await app(), { checks, chrome: '' }), accept(folder('trial'), { checks, chrome: '' })]);
  assert.deepEqual(not(none, null), ['shown', 'safe']);
  assert.equal(none.ok, false);
  assert.equal(empty.met, 0);
  assert.deepEqual(not(empty), ['start', 'tests']);
});

test('without a locked box nothing of the project is started, and nothing is claimed', async () => {
  const r = await accept(await app(), { checks: new Checks({ box: { ok: false, why: 'not here' } }) });
  assert.equal(r.met, 0);
  assert.equal(r.unknown, r.of);
  assert.match(r.criteria[0].proof, /not here/);
});

// ---- whole trials with simulated developers ----

import http from 'node:http';
import { AGENTS } from '../agents/index.mjs';
import { Practice } from '../agents/practice.mjs';
import { Tools } from '../team/tools.mjs';
import { evidence, judge, post } from '../trial/evidence.mjs';
import { timeline } from '../trial/timeline.mjs';
import { developer } from '../trial/practice.mjs';
import { run, SETUPS } from '../trial/run.mjs';
import { asComparison, asPage } from '../trial/words.mjs';
import { TITLES } from './fakes/team.mjs';

const tools = new Tools({ handlers: {} }), server = http.createServer((q, r) => tools.serve(q, r));
await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
tools.url = `http://127.0.0.1:${server.address().port}/mcp`;
server.unref();
const crew = (setup, play = developer(SETUPS[setup].agents, { build: 1 })) => SETUPS[setup].agents.map((id) => new Practice({ id, title: TITLES[id], play, speed: 0.3 }));
const trial = (setup, more = {}) => run(setup, { agents: crew(setup), kind: 'simulated', dir: folder(`trial-${setup}`), tools, checks, chrome: '', ...more });
const shown = (r, value = true) => r.evidence.points.filter((p) => p.shown === value).map((p) => p.id);

test('one agent, two and three get the same task, and all are measured in the same way', locked, async () => {
  const all = await Promise.all(['A', 'D', 'E'].map((s) => trial(s))), [one, two, three] = all;
  for (const r of all) { assert.equal(r.state, 'done', r.text); assert.deepEqual(not(r.accepted), [], JSON.stringify(r.accepted.criteria)); assert.ok(r.numbers.seconds > 0 && r.numbers.firstFile > 0 && r.numbers.firstDone > 0 && r.machine.memory > 0); }
  assert.equal(one.numbers.turns, 1);
  assert.equal(one.evidence, null);
  assert.ok(two.numbers.turns > 1 && three.numbers.messages.between > 0 && three.numbers.together > 0);
  assert.equal(one.numbers.tokens, null, 'what nobody told stays unknown');
  const page = asComparison(all);
  assert.match(page, /no AI was asked/);
  assert.match(page, /Tokens told by the programs \| unknown \| unknown \| unknown/);
  assert.match(page, /Only live runs can answer the question/);
});

test('a simulated run shows what simul ai did, and never passes for a live one', locked, async () => {
  const dir = folder('trial-proof'), r = await trial('E', { dir });
  assert.deepEqual(shown(r, false), ['programs', 'signin', 'models', 'works'], 'works: without a browser two points are open');
  assert.equal(r.evidence.complete, false);
  assert.match(await fs.readFile(path.join(dir, 'performance.md'), 'utf8'), /## Seen by simul ai/);
  assert.match(r.evidence.points.find((p) => p.id === 'effect').proof.join(), /api\/tasks.*public\/app\.js by Antigravity/);
  assert.match(r.evidence.points.find((p) => p.id === 'answered').proof.join(), /Antigravity asked Claude Code/);
  assert.deepEqual(r.evidence.verdicts.map((v) => [v.id, v.value]), [['connected', null], ['models', null], ['talked', true], ['worked', true], ['app', false], ['full', false], ['part', true]]);
  assert.match(await fs.readFile(path.join(dir, 'timeline.md'), 'utf8'), /Antigravity \| asked Claude Code, m\d+/);
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'result.json'), 'utf8')), page = await fs.readFile(path.join(dir, 'report.md'), 'utf8');
  assert.equal(saved.kind, 'simulated');
  assert.match(page, /This was no live run/);
  assert.ok((await fs.readFile(path.join(dir, 'events.jsonl'), 'utf8')).split('\n').length > 50);
});

test('a run stops at once when an agent opens with another model than the preview named', async () => {
  const known = (model) => SETUPS.S.agents.map((id) => ({ id, title: TITLES[id], state: 'ready', pays: 'plan', version: '1', ...(id === 'codex' ? { model } : {}) }));
  const go = (model) => { const agents = crew('S', async () => new Promise(() => {})); const open = agents[2].open.bind(agents[2]); agents[2].open = (o, id) => open({ ...o, model: 'gpt-6.1-terra' }, id); const dir = folder('trial-model'); return trial('S', { dir, agents, known: known(model), settings: { ms: 3000 } }).then(async (r) => ({ ...r, page: await fs.readFile(path.join(dir, 'performance.md'), 'utf8') })); };
  const [other, same] = await Promise.all([go('gpt-6.3-astra'), go('gpt-6.1-terra')]);
  assert.match(other.text, /Codex.*gpt-6\.3-astra.*gpt-6\.1-terra/);
  assert.match(same.text, /The time for this trial/);
  assert.match(other.page, /So the run was stopped\. Everything so far is saved/);
  assert.doesNotMatch(other.page, /You stopped the work/, 'nobody did that');
});

test('the small test goes through all of its steps in the rehearsal: a question, its answer in the page, a mistake and its correction', locked, async () => {
  const r = await trial('S', { agents: crew('S', developer(SETUPS.S.agents, { build: 1, small: true })), chrome: undefined, settings: { turns: 15 } });
  assert.equal(r.state, 'done', r.text);
  assert.deepEqual(r.accepted.criteria.filter((c) => c.ok === false), []);
  assert.deepEqual(r.accepted.criteria.filter((c) => c.ok === null).map((c) => c.id), chrome ? [] : ['shown', 'safe', 'choice']);
  assert.deepEqual(r.evidence.steps.filter((x) => !x.ok).map((x) => x.text), chrome ? [] : ['The finished app is checked as a whole']);
  assert.equal(r.evidence.steps.length, 10);
  assert.equal(r.evidence.demands.length, 15);
  assert.deepEqual(r.evidence.demands.filter((x) => x.ok !== true).map((x) => x.text), [], JSON.stringify(r.evidence.demands));
  assert.match(r.evidence.demands[14].proof, /no model/i, 'a script has none, and that is said');
  assert.ok(r.numbers.turns <= 15, `${r.numbers.turns} turns`);
  assert.equal(r.evidence.complete, false, 'scripts are no live run');
  if (chrome) assert.deepEqual(r.evidence.verdicts.filter((v) => v.value).map((v) => v.id), ['talked', 'worked', 'app', 'part']);
});

test('a page that guessed the priorities does not pass, although everything else works', async () => {
  const { steps, REQUEST } = await import('../trial/small.mjs'), title = (id) => TITLES[id], owners = { backend: 'claude-code', frontend: 'antigravity', tests: 'codex' };
  assert.match(REQUEST, /ask_agent/);
  const s = { messages: {}, interfaces: {}, tasks: {}, run: {} }, files = [{ path: 'public/app.js', by: ['antigravity'], text: "['low', 'medium', 'high']" }];
  const at = (messages, text) => steps({ s: { ...s, messages }, events: [{ type: 'commit', by: 'antigravity', at: 9, files: ['x'] }], files: [{ ...files[0], text }], api: { priorities: ['oak', 'elm', 'fir'] }, owners, title }).slice(1, 4).map((x) => x.ok);
  const ask = { id: 'm1', type: 'QUESTION', from: 'antigravity', to: ['claude-code'], text: 'Which priorities are there?', answered: 'm2', delivery: {} }, answer = (from, ms) => ({ id: 'm2', type: 'ANSWER', from, to: ['antigravity'], text: 'oak, elm, fir', reply_to: 'm1', delivery: { antigravity: { state: 'delivered', at: ms } } });
  assert.deepEqual(at({}, "['low', 'medium', 'high']"), [false, false, false]);
  assert.deepEqual(at({ m1: ask, m2: answer('claude-code', 5) }, "['oak', 'elm', 'fir']"), [true, true, true]);
  assert.deepEqual(at({ m1: ask, m2: answer('codex', 5) }, "['oak', 'elm', 'fir']"), [true, false, false], 'somebody else answered');
  assert.deepEqual(at({ m1: ask, m2: answer('claude-code', 12) }, "['oak', 'elm', 'fir']"), [true, true, false], 'the page was finished before');
});

// What the old rule took for a success: some question was answered, and four others were not.
test('one answer does not stand for the questions that nobody answered', async () => {
  const agents = ['claude-code', 'codex'].map((id) => ({ id, title: TITLES[id], state: 'ready', pays: 'plan', version: '1' }));
  let n = 0;
  const e = (type, x) => ({ n: ++n, at: n * 10, type, ...x }), ask = (id) => [e('message', { id, from: 'codex', to: ['claude-code'], kind: 'QUESTION', text: `Question ${id}, about something else each time ${'xyzuvw'[id.at(-1)].repeat(9)}`, task: 'T1', thread: 't', reply_to: null, needs: 'answer' }), e('delivery', { id, agent: 'claude-code', state: 'delivered', how: 'live' })];
  const events = [e('team', { agents }), e('run', { id: 1, request: 'x', mode: 'team' }), e('task', { id: 'T1', title: 'Part', owner: 'codex', kind: 'other' }), e('turn', { agent: 'codex', seat: 'work', task: 'T1', what: 'building' }), ...[1, 2, 3, 4, 5].flatMap((i) => ask(`m${i}`)),
    e('message', { id: 'm6', from: 'claude-code', to: ['codex'], kind: 'ANSWER', text: 'Yes.', task: 'T1', thread: 't', reply_to: 'm1', needs: '' }), e('delivery', { id: 'm6', agent: 'codex', state: 'delivered', how: 'live' }), e('turn-end', { agent: 'codex', seat: 'work', task: 'T1', status: 'done', usage: {} }), e('merge', { task: 'T1', by: 'codex', ok: true, commit: 'c', files: [] }), e('run-state', { state: 'done', text: '' })];
  const r = await evidence({ kind: 'live', events, agents, machine: { started: [] }, accepted: { ok: true, met: 1, of: 1, criteria: [] }, project: folder('trial') });
  const p = r.points.find((x) => x.id === 'answered');
  assert.equal(p.shown, false);
  assert.equal(p.proof.filter((x) => /unresolved/.test(x)).length, 4, p.proof.join('\n'));
  assert.equal(r.verdicts.find((v) => v.id === 'talked').value, false);
  assert.match(r.verdicts.find((v) => v.id === 'talked').why, /m2 from Codex to Claude Code is open/);
  assert.equal(r.verdicts.find((v) => v.id === 'worked').value, false, 'no collaboration without communication');
  assert.equal(r.complete, false);
});

// The case of the reviewer: a name that nobody knows, told by the program itself.
test('a model that cannot be checked is neither confirmed nor wrong, and takes nothing from the other results', async () => {
  const ids = ['antigravity', 'claude-code', 'codex'], agents = ids.map((id) => ({ id, title: TITLES[id], state: 'ready', pays: 'plan', version: '1' })), right = { antigravity: { id: 'gemini-4-neon', from: 'program' }, 'claude-code': { id: 'claude-opus-5-6', from: 'answer' }, codex: { id: 'gpt-6', from: 'program' } };
  const models = async (change) => {
    let n = 0;
    const e = (type, x) => ({ n: ++n, at: n * 10, type, ...x }), work = (agent, model) => [e('turn', { agent, seat: 'work', task: 'T1', what: 'building' }), e('turn-end', { agent, seat: 'work', task: 'T1', status: 'done', usage: {}, told: true, model })];
    const events = [e('team', { agents }), e('run', { id: 1, request: 'x', mode: 'team' }), ...Object.entries({ ...right, ...change }).flatMap(([id, m]) => [].concat(m || []).flatMap((x) => work(id, x))), e('run-state', { state: 'done', text: '' })];
    const r = await evidence({ kind: 'live', events, agents, machine: { started: [] }, accepted: { ok: true, met: 1, of: 1, criteria: [] }, project: folder('trial') });
    return { point: r.points.find((p) => p.id === 'models'), verdict: r.verdicts.find((v) => v.id === 'models'), app: r.points.find((p) => p.id === 'works').shown };
  };
  assert.equal((await models({})).point.shown, true);
  for (const m of [{ id: 'unlisted-v1', from: 'program' }, { id: 'gemini-4-neon', from: 'call' }, { id: 'gemini-4-neon', from: 'setting' }]) {
    const r = await models({ antigravity: m });
    assert.deepEqual([r.point.shown, r.verdict.value, r.app], [null, null, true], JSON.stringify(m));
    assert.match(r.verdict.why, /Antigravity.*could not be checked/s);
  }
  assert.equal((await models({ antigravity: null })).point.shown, null, 'who did not work shows nothing');
  const mixed = await models({ antigravity: [{ id: 'gemma-3', from: 'program' }, { id: 'gemini-4-neon', from: 'program' }] });
  assert.deepEqual([mixed.point.shown, mixed.verdict.value], [false, false], 'a wrong model at the beginning counts to the end');
  assert.match(mixed.point.proof.join(), /gemma-3 instead of a Gemini model/);
});

test('each verdict stands for itself, and only a live run in which nothing is missing is fully verified', () => {
  const ids = ['programs', 'signin', 'models', 'files', 'together', 'messages', 'delivered', 'answered', 'effect', 'tasks', 'merges', 'tests', 'corrections', 'works'], talk = { open: [], meaningful: 3 };
  const of = (kind, change = {}, steps = null) => Object.fromEntries(judge({ kind, talk, steps, points: ids.map((id) => ({ id, claim: id, shown: true, proof: [], ...(id in change ? { shown: change[id] } : {}) })) }).map((v) => [v.id, v.value]));
  assert.deepEqual(of('live'), { connected: true, models: true, talked: true, worked: true, app: true, full: true, part: false });
  assert.deepEqual(of('live', { corrections: null, answered: null }).full, true, 'no occasion is no mistake');
  assert.deepEqual(of('live', { models: false }), { connected: true, models: false, talked: true, worked: true, app: true, full: false, part: true });
  assert.deepEqual(of('live', { models: null }), { connected: true, models: null, talked: true, worked: true, app: true, full: false, part: true }, 'unknown is not confirmed, and the other results stand');
  assert.deepEqual(of('live', { together: false }).full, false);
  assert.deepEqual(of('live', {}, [{ text: 'a', ok: false }]).full, false);
  assert.deepEqual(of('live', { works: false }), { connected: true, models: true, talked: true, worked: true, app: false, full: false, part: true });
  assert.deepEqual(of('pretend'), { connected: null, models: null, talked: true, worked: true, app: true, full: false, part: true });
});

test('the timeline names what could be seen, with the model that answered, and nothing about thoughts', () => {
  const list = timeline([{ at: 1000, type: 'team', agents: [{ id: 'codex', title: 'Codex' }] }, { at: 2000, type: 'run', id: 1, request: 'x', mode: 'team' }, { at: 2500, type: 'turn', agent: 'codex', seat: 'work', task: 'T1', what: 'building' }, { at: 2600, type: 'say', agent: 'codex', text: 'I think about secrets.' }, { at: 4000, type: 'turn-end', agent: 'codex', seat: 'work', task: 'T1', status: 'done', usage: { input: 1200, output: 34 }, model: { id: 'gpt-x', from: 'program' } }]);
  assert.deepEqual(list.map((x) => [x.at, x.who]), [[0, 'You'], [0.5, 'Codex'], [2, 'Codex']]);
  assert.match(list[2].what, /gpt-x, told by its program.*1,234 new tokens/);
  assert.doesNotMatch(JSON.stringify(list), /secrets/);
});

test('a message that nobody had any use for is told, and one that was missed counts against the run', () => {
  const agents = ['claude-code', 'codex'], turn = (n, agent, seat) => ({ n, at: n, type: 'turn', agent, seat, task: 'T1', what: 'building' });
  const mail = (n, id, type = 'DEPENDENCY_READY') => ({ n, at: n, type: 'message', id, from: 'claude-code', to: ['codex'], kind: type, text: 'It is finished.', task: 'T1', thread: 't1', reply_to: null, needs: '' });
  const got = (n, id) => ({ n, at: n, type: 'delivery', id, agent: 'codex', state: 'delivered', how: 'live' });
  const at = [turn(1, 'codex', 'work'), mail(2, 'm1'), got(3, 'm1')];
  assert.deepEqual(post(at, agents), { sent: 1, arrived: 1, late: 0, missed: 0 });
  assert.deepEqual(post([...at, mail(4, 'm2'), turn(5, 'codex', 'desk'), turn(6, 'claude-code', 'work')], agents), { sent: 2, arrived: 1, late: 1, missed: 0 }, 'codex built nothing any more');
  assert.deepEqual(post([...at, mail(4, 'm2'), turn(5, 'codex', 'work')], agents), { sent: 2, arrived: 1, late: 0, missed: 1 }, 'codex went on without it');
});

test('a trial that cannot go on ends, and says why instead of waiting', locked, async () => {
  const limit = async () => { throw Object.assign(new Error('The usage limit of the plan is reached.'), { kind: 'limit', until: Date.now() + 3600e3 }); };
  const [one, team, short] = await Promise.all([trial('C', { agents: crew('C', limit) }), trial('D', { agents: crew('D', limit) }), trial('D', { settings: { turns: 3 } })]);
  for (const r of [one, team, short]) { assert.notEqual(r.state, 'done'); assert.equal(r.accepted.ok, false); assert.match(asPage(r), /What went wrong/); }
  assert.match(one.error.message, /usage limit/);
  assert.match(team.text, /limit/);
  assert.match(short.text, /budget of 3 turns/);
});

// What a turn is expected to need, for every kind of work the same.
const EACH = (n) => ({ planning: n, building: n, talking: n, reviewing: n, joining: n, final: n, 'claude-code': {}, codex: {}, antigravity: {} });

test('the limits of the small test really end it: tokens in the middle of a turn, and the time', locked, async () => {
  const script = developer(SETUPS.S.agents, { build: 1, small: true });
  const spends = async (s) => { if (/^# Task T1/m.test(s.text)) { for (let i = 1; i <= 40; i++) { s.session.turn.usage = { input: i * 5000, cached: 0, output: 0, total: i * 5000 }; s.session.tell({ type: 'usage', turn: { ...s.session.turn.usage } }); await s.wait(100); } } return script(s); };
  const [tokens, time] = await Promise.all([trial('S', { agents: crew('S', spends), settings: { tokens: 50000, budget: { guess: EACH(3000) } } }), trial('S', { agents: crew('S', script), settings: { ms: 2500 } })]);
  assert.match(tokens.text, /50,000 tokens/);
  assert.ok(tokens.numbers.tokens.input >= 50000 && tokens.numbers.tokens.input <= 60000, `${tokens.numbers.tokens.input}: the turn was stopped in the middle, and what it had used is counted`);
  assert.match(time.text, /time for this trial/);
  assert.ok(time.numbers.seconds < 6, `${time.numbers.seconds} s`);
  for (const r of [tokens, time]) { assert.notEqual(r.state, 'done'); assert.equal(r.evidence.verdicts.find((v) => v.id === 'full').value, false); }
});

// Tokens as in the first live run (29 December 2026), and careful guesses for what did not happen in it.
const COST = { Plan: 21000, 'Task T1': 30000, 'Task T2': 54000, 'Task T3': 26000, 'Task T4': 20000, 'Fix T1': 15000, 'Fix T3': 15000, Review: 23000, 'Final check': 23000, Question: 8000, 'Open messages': 8000 }, seen = new Set();
const costly = (play) => async (s) => {
  const kind = s.text.match(/^# ([^\n:,]*)/)[1], name = Object.keys(COST).find((k) => kind.startsWith(k)), again = `${s.session.id} ${name}`, all = name === 'Review' && seen.has(again) ? 12000 : COST[name] || 3000;
  seen.add(again);
  const tell = (n) => { s.session.turn.usage = { input: Math.round(n * 0.8), cached: n * 5, output: Math.round(n * 0.2), total: n * 6 }; s.session.tell({ type: 'usage', turn: { ...s.session.turn.usage } }); };
  tell(Math.round(all / 2));
  const out = await play(s);
  tell(all);
  return out;
};

test('with what the first live run cost, the small test comes to its end inside of its limit, and a smaller one ends in an orderly way and can go on', locked, async () => {
  const play = () => crew('S', costly(developer(SETUPS.S.agents, { build: 1, small: true }))), dir = folder('trial-short');
  const [whole, short] = await Promise.all([trial('S', { agents: play(), settings: { turns: 15, tokens: SMALL.tokens } }), trial('S', { agents: play(), dir, settings: { turns: 15, tokens: 150000 } })]);
  assert.equal(whole.state, 'done', whole.text);
  assert.ok(whole.used.tokens > 200000 && whole.used.tokens <= SMALL.tokens, `${whole.used.tokens}`);
  assert.deepEqual(whole.accepted.criteria.filter((c) => c.ok === false), []);
  assert.equal(whole.trial, null, 'a finished run needs no trial version');
  // The same work with the old limit.
  assert.notEqual(short.state, 'done');
  assert.ok(short.used.tokens <= 150000, `${short.used.tokens}: nothing begins that does not fit any more`);
  assert.match(short.text, /budget of 150,000 tokens does not reach/);
  assert.ok(short.trial.joined.includes('T1') && short.trial.todo.length > 0, 'also a part that was finished lies in the folder, and nobody has to look for it');
  assert.equal(short.trial.accepted.of, 15, 'what is there is tried out, apart from the result');
  assert.match(await fs.readFile(path.join(dir, 'report.md'), 'utf8'), /## What is there so far[^]*not the result[^]*Still missing/);
  // It goes on in the same folder, with what is there and with more to use.
  const more = await trial('S', { agents: play(), dir, goOn: true, settings: { turns: 15, tokens: 260000 } });
  assert.equal(more.state, 'done', more.text);
  assert.deepEqual(more.accepted.criteria.filter((c) => c.ok === false), []);
  const events = (await fs.readFile(path.join(dir, 'events.jsonl'), 'utf8')).split('\n').map((l) => JSON.parse(l)), plans = events.filter((e) => e.type === 'turn' && /writing the plan/.test(e.what));
  assert.equal(plans.length, 1, 'nothing that was finished is done again');
  assert.match(await fs.readFile(path.join(dir, 'earlier-1', 'report.md'), 'utf8'), /does not reach/, 'what was written about the first part stays');
});

test('several runs of a setup are told with the middle, the average, the ends and how much they differ', () => {
  const r = (setup, seconds, sent) => ({ setup, title: setup, kind: 'simulated', state: 'done', agents: [{ id: 'codex', title: 'Codex' }, ...(setup === 'D' ? [{ id: 'claude-code', title: 'Claude Code' }] : [])], accepted: { ok: true, met: 13, of: 13 }, machine: { memory: 100, cpu: 2 },
    numbers: { seconds, firstFile: 1, firstDone: 2, together: 3, turns: 4, sent, tokens: null, firstTry: 1, corrections: 0, conflicts: 0, messages: { between: 0, useful: 0 }, repeated: { all: 0 }, time: null, idleOf: { codex: 7, ...(setup === 'D' ? { 'claude-code': 9 } : {}) } } });
  const text = asComparison([10, 20, 30, 40, 100].flatMap((x) => [r('A', x, 1000), r('D', x / 2, 5000)]), { times: 5 });
  assert.match(text, /Whole time \| 30 s \(10 s to 1 min 40 s, average 40 s, spread 35\.4 s\)/);
  assert.match(text, /Codex without work \| 7 s \| 7 s/);
  assert.match(text, /Claude Code without work \|  \| 9 s/);
  assert.match(text, /Each setup ran 5 times/);
  assert.match(text, /The times overlap/, 'five runs that differ so much settle nothing');
  assert.match(asComparison([r('A', 30, 1000), r('D', 10, 5000)]), /Fewer than five runs/);
});

// ---- the report about how it went ----

test('the 15 points of the demonstration: what is missing is named, and a failure that nobody was told is not hidden', async () => {
  const { demands } = await import('../trial/small.mjs'), title = (id) => TITLES[id], owners = { backend: 'claude-code', frontend: 'antigravity', tests: 'codex' };
  const point = (id, shown, proof = []) => ({ id, shown, proof }), points = [point('files', true), point('together', false, ['0 s']), point('merges', true), point('corrections', null), point('models', null, ['Antigravity: set to gemini-x, not checked'])], steps = Array(10).fill({ ok: true, proof: '' });
  const of = (events, more = {}) => demands({ points, steps, events, files: [{ path: 'server.mjs', by: ['claude-code'] }, { path: 'public/index.html', by: ['claude-code'] }], owners, accepted: { ok: false, met: 3, of: 15 }, title, ...more }).map((x) => x.ok);
  const bad = { type: 'check', ok: false, at: 5, summary: '1 of 3 tests failed' };
  assert.deepEqual(of([]), [false, true, true, true, true, true, true, false, true, true, null, null, null, false, true], 'the page was not made by Antigravity');
  assert.equal(of([bad])[11], false, 'nobody was told');
  assert.equal(of([bad, { type: 'task-state', state: 'CHANGES_REQUIRED', at: 6, why: 'Its tests fail' }])[11], true);
  assert.equal(of([{ ...bad, early: true }])[11], null, 'tests that wait for a part of somebody else are no failure yet');
  assert.equal(of([{ type: 'delivered', at: 9 }])[13], true);
  assert.equal(of([], { accepted: null })[9], false, 'it was not tried out');
  const tried = (ok) => of([], { accepted: { ok, met: 3, of: 15, criteria: [{ id: 'shown', ok, proof: 'x' }] } })[10];
  assert.deepEqual([tried(true), tried(false), tried(null)], [true, false, null], 'the page in the running app');
});

test('tests of a part alone, which still waits for another part, are no tests of the common version', async () => {
  const { steps } = await import('../trial/small.mjs'), owners = { backend: 'claude-code', frontend: 'antigravity', tests: 'codex' };
  const of = (events) => { const x = steps({ s: { messages: {}, interfaces: {}, tasks: {} }, events, files: [], api: null, owners, accepted: null, title: (id) => TITLES[id] })[7]; return [x.ok, x.proof]; }, check = { type: 'check', at: 5, command: 'npm test', summary: '1 of 1 test failed' };
  assert.deepEqual(of([{ ...check, ok: false, early: true }]), [false, 'No tests ran on it']);
  assert.deepEqual(of([{ ...check, ok: false, early: true }, { ...check, ok: true, summary: '4 passed' }]), [true, 'npm test: 4 passed']);
});

import { performance } from '../trial/performance.mjs';

const RUN = () => {
  let n = 0;
  const e = (at, type, x) => ({ n: ++n, at: at * 1000, type, ...x }), turn = (from, to, agent, seat, what, total, status = 'done') => [e(from, 'turn', { agent, seat, task: 'T1', what }), e(to, 'turn-end', { agent, seat, task: 'T1', status, ms: (to - from) * 1000, usage: total ? { input: total, total } : {} })];
  const agents = ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: TITLES[id] })), msg = (at, x) => e(at, 'message', { task: 'T1', thread: 't', reply_to: null, needs: '', ...x });
  return [e(0, 'team', { agents }), e(0, 'run', { id: 1, request: 'x', mode: 'trio' }), e(1, 'task', { id: 'T1', title: 'Server', owner: 'claude-code', kind: 'backend' }), ...turn(1, 5, 'claude-code', 'work', 'writing the plan', 20000), ...turn(5, 30, 'claude-code', 'work', 'building T1', 5000), ...turn(6, 20, 'antigravity', 'work', 'building T2'),
    msg(7, { id: 'm1', from: 'antigravity', to: ['claude-code'], kind: 'QUESTION', text: 'Which words?', needs: 'answer' }), msg(8, { id: 'm2', from: 'codex', to: ['claude-code'], kind: 'QUESTION', text: 'Which port?', needs: 'answer' }), msg(9, { id: 'm3', from: 'claude-code', to: ['antigravity'], kind: 'ANSWER', text: 'oak', reply_to: 'm1' }), e(10, 'delivery', { id: 'm3', agent: 'antigravity', state: 'delivered', how: 'live' }),
    e(28, 'commit', { by: 'claude-code', task: 'T1', commit: 'c1', files: [{ path: 'server.js', status: 'new', add: 9, del: 0 }] }), ...turn(30, 36, 'codex', 'desk', 'reviewing T1', 15000), e(38, 'merge', { task: 'T1', by: 'claude-code', ok: true, commit: 'c2', files: [{ path: 'server.js', status: 'new', add: 9, del: 0 }] }), e(50, 'run-state', { state: 'incomplete', text: 'The limit was reached.' })];
};

test('the report about the performance keeps apart what was seen, told, estimated and not told', () => {
  const events = RUN(), result = { setup: 'S', title: 'x', kind: 'live', state: 'incomplete', text: 'The limit was reached.', events, accepted: { met: 9, of: 12, unknown: 1, criteria: [{ text: 'It has a page', ok: false, proof: 'none' }] },
    agents: [{ id: 'antigravity', title: 'Antigravity', before: [], after: [] }, { id: 'claude-code', title: 'Claude Code', before: [{ name: '5 hours', used: 21 }], after: [{ name: '5 hours', used: 29 }] }, { id: 'codex', title: 'Codex', before: [{ name: '5 hours', used: 16 }], after: [] }] };
  const p = performance(result), of = (what) => { const r = p.rows.find((x) => x.what === what); return r && [r.value, r.known]; };
  assert.deepEqual(of('Whole time'), ['50 s', 'seen']);
  assert.deepEqual([of('First useful result'), of('First finished part')], [['after 28 s', 'seen'], ['after 38 s', 'seen']]);
  assert.deepEqual(of('Turns'), ['4: Antigravity 1, Claude Code 2, Codex 1', 'seen']);
  assert.deepEqual(of('Questions that needed an answer'), ['2 asked, 1 answered, 1 open', 'seen']);
  assert.deepEqual([of('Files of Claude Code'), of('Files of Codex')], [['new: server.js', 'seen'], ['none', 'seen']]);
  assert.deepEqual(of('Tokens of all together'), ['40,000, without Antigravity, which did not tell any', 'told']);
  assert.deepEqual(of('Tokens of Claude Code'), ['25,000 in 2 turns, the first turn of its conversation 20,000', 'told']);
  assert.deepEqual(of('Tokens of Antigravity'), ['not told', 'none']);
  assert.equal(of('Text for Antigravity')[1], 'estimated');
  assert.deepEqual(of('Plan of Claude Code'), ['5 hours: 21% before, 29% after', 'told']);
  assert.deepEqual([of('Plan of Antigravity')[1], of('Plan of Codex')[1]], ['none', 'none'], 'half of it is no result');
  assert.deepEqual([of('Planning'), of('Building'), of('Reviewing')], [['4 s', 'seen'], ['39 s', 'seen'], ['6 s', 'seen']]);
  assert.match(of('Waiting')[0], /Antigravity 36 s, Claude Code 21 s, Codex 44 s/);
  assert.deepEqual(of('Bringing the parts together'), ['2 s for 1 part, and 12 s from the last one to the end', 'seen']);
  assert.deepEqual(of('Tried out at the end'), ['9 of 12 points met, 2 not met, 1 not checked', 'seen']);
  assert.match(p.text, /## Seen by simul ai[^]*## Told by the programs[^]*## Estimated[^]*## Not available/);
  assert.match(p.text, /A live run/);
  assert.match(p.text, /one run.*no general/is);
  assert.match(p.text, /Remaining problems[^]*Which port\?[^]*It has a page/);
  assert.match(performance({ ...result, kind: 'simulated' }).text, /no AI was asked/);
  const more = (list) => { const x = performance({ ...result, events: [...events.slice(0, -1), ...list.map((e, i) => ({ n: 90 + i, at: 40000, ...e })), events.at(-1)] }).rows; return (what) => x.find((r) => r.what === what)?.value; };
  const waiting = more([{ type: 'check', ok: false, early: true, command: 'npm test', summary: 'x', task: 'T1', commit: 'c1' }, { type: 'check', ok: true, command: 'npm test', summary: 'x', task: 'T1', commit: 'c1' }]);
  assert.match(waiting('Tests of the project'), /^2 runs, 1 passed, 0 failed, 1 could not pass yet, because it needed parts that were not finished/);
  const half = more([{ type: 'task', id: 'T2', title: 'Page', owner: 'antigravity' }, { type: 'commit', by: 'antigravity', task: 'T2', commit: 'c5', files: [{ path: 'index.html', status: 'new', add: 9, del: 0 }] }]);
  assert.equal(half('Files of Antigravity'), 'none. Not brought together: index.html');
  assert.equal(half('Files of Claude Code'), 'new: server.js');
  assert.match(half('Messages between the agents'), /^3: 3 written, 0 files taken over/);
  const judged = performance({ ...result, evidence: { verdicts: [{ text: 'Functional application successful', value: true, why: '' }, { text: 'Real model participation confirmed', value: null, why: 'Antigravity does not tell it' }], demands: [{ text: 'It is delivered', ok: false, proof: 'No' }] } }).text;
  assert.match(judged, /## Verdicts[^]*Yes \| Functional application successful[^]*Not known \| Real model participation confirmed \| Antigravity does not tell it/);
  assert.match(judged, /## The points of the demonstration[^]*Not shown \| 1\. It is delivered/);
});

// ---- live runs only with a yes ----

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { allowed, estimate, hindrances, LIMITS, limitsFor, SMALL, workload } from '../trial/live.mjs';
import { install, installed, NAMES } from './fakes/install.mjs';

test('a live run needs a yes for exactly this work', () => {
  const work = { setups: ['E'], times: 1, models: {}, efforts: {}, limits: LIMITS }, { code } = workload(work);
  assert.throws(() => allowed(work), new RegExp(`--approved ${code}`));
  allowed({ ...work, approved: code });
  for (const other of [{ times: 2 }, { setups: ['A', 'E'] }, { models: { codex: 'big' } }, { needs: { codex: { families: ['reasoning'] } } }, { limits: { ...LIMITS, tokens: 9e9 } }]) assert.throws(() => allowed({ ...work, ...other, approved: code }), /needs a new yes/);
});

test('an agent that is not ready, that is paid by use, or whose plan is almost used up keeps a live run from starting', () => {
  const ok = (id) => ({ id, title: TITLES[id], version: '1.0', path: `/bin/${id}`, state: 'ready', pays: 'plan', usage: { windows: [{ name: '5 hours', used: 20 }] } }), all = SETUPS.E.agents.map(ok);
  assert.deepEqual(hindrances(['E'], all), []);
  const [a, b, c] = hindrances(['E'], [{ ...all[0], state: 'signin', hint: 'Not signed in.', command: 'agy' }, { ...all[1], pays: 'key' }, { ...all[2], usage: { windows: [{ name: '7 days', used: 80 }] } }]);
  assert.match(a, /Antigravity 1\.0 at \/bin\/antigravity: signin\. Not signed in\. Command: agy/);
  assert.match(b, /never use anything that is paid by use/);
  assert.match(c, /80% of 7 days is used/);
  assert.deepEqual(hindrances(['A'], all.slice(1)), [], 'who is not needed does not matter');
});

test('the small test has small limits of its own, says which of them cannot be held exactly, and has another code', () => {
  assert.deepEqual([limitsFor(['S']), limitsFor(['E']), limitsFor(['S', 'E'])], [SMALL, LIMITS, LIMITS]);
  assert.deepEqual(SMALL, { turns: 15, tokens: 300000, minutes: 15, reserve: 30 });
  const w = workload({ setups: ['S'] }), text = w.lines.join('\n');
  assert.equal(w.turns, 15);
  assert.match(text, /after 15 turns/);
  assert.match(text, /300,000 tokens/);
  assert.match(text, /15 minutes/);
  assert.match(text, /antigravity after each answer of its model/);
  assert.match(text, /what the call that is running then uses/);
  const e = estimate('S');
  assert.ok(e.tokens > 200000 && e.tokens < SMALL.tokens, `${e.tokens}`);
  assert.match(text, new RegExp(`likely to need about ${e.tokens.toLocaleString('en-US')} tokens`));
  assert.match(text, /two real runs/);
  assert.match(text, /cannot be held for it/);
  assert.match(text, /corrected once/);
  assert.match(text, /verified in part at most/);
  assert.match(text, /nothing is tried again by itself/);
  assert.notEqual(w.code, workload({ setups: ['E'], limits: SMALL }).code);
  const on = workload({ setups: ['S'], goOn: { folder: '/x/S', tokens: 120000, turns: 6 } });
  assert.notEqual(on.code, w.code, 'going on needs a yes of its own');
  assert.match(on.lines.join('\n'), /goes on with .*\/x\/S.*120,000 tokens.*300,000 more/s);
});

test('a limit that only counts for one model keeps a live run from starting too, when it is the model that works', () => {
  const a = { id: 'antigravity', title: 'Antigravity', state: 'ready', pays: 'plan', model: 'gemini-4-neon', usage: { windows: [{ name: 'Gemini 4 Neon', only: 'Gemini 4 Neon', used: 90 }, { name: 'Other', only: 'Other', used: 5 }] } };
  assert.match(hindrances(['B'], [a])[0], /90% of Gemini 4 Neon is used/);
  assert.deepEqual(hindrances(['B'], [a], LIMITS, { antigravity: 'other' }), []);
});

test('a model that is known to be wrong keeps a live run from starting, and an unknown one is told', () => {
  const a = (model) => ({ id: 'antigravity', title: 'Antigravity', state: 'ready', pays: 'plan', model, usage: { windows: [] } });
  assert.match(hindrances(['B'], [a('gemma-3')])[0], /set to gemma-3.*needs a Gemini model/);
  assert.deepEqual(['gemini-4-neon', 'unlisted-v1', ''].map((m) => hindrances(['B'], [a(m)])), [[], [], []]);
  assert.match(hindrances(['B'], [a('gemini-4-neon')], LIMITS, { antigravity: 'claude-opus' })[0], /needs a Gemini model/, 'also when it is chosen on the command line');
  const text = workload({ setups: ['S'], known: [a('unlisted-v1')] }).lines.join('\n');
  assert.match(text, /antigravity needs a Gemini model.*Its usual model is unlisted-v1.*cannot tell/s);
  assert.match(text, /claude-code needs a Claude model/);
  assert.match(text, /codex needs a model of OpenAI/);
  const code = (x) => workload({ setups: ['S'], known: [x] }).code;
  assert.equal(code({ ...a('gemini-4-neon'), version: '2', usage: { windows: [{ name: '5 hours', used: 50 }] } }), code(a('gemini-4-neon')), 'the code is not about this moment');
  assert.notEqual(code(a('gemini-4-neon')), code(a('gemini-4-argon')), 'but a yes is for the models that were named');
});

test('from the command line a live run without the yes says what it would do, and asks no model', async () => {
  const dir = folder('trial-cli'), bin = await install(path.join(dir, 'bin'), NAMES), log = path.join(dir, 'log.jsonl');
  const r = await new Promise((ok) => { execFile(process.execPath, [fileURLToPath(new URL('../trial/index.mjs', import.meta.url)), '--live', '--setups', 'E', '--reserve', '20', '--out', path.join(dir, 'out')], { env: { PATH: bin, HOME: dir, SHELL: '/bin/false', FAKE_LOG: log, ...Object.fromEntries(AGENTS.map((K) => [K.override, installed(bin, K.program)])) } }, (e, out, err) => ok({ code: e?.code || 0, out, err })); });
  assert.equal(r.code, 1);
  assert.match(r.out, /A team stops after 40 turns/);
  assert.match(r.out, /antigravity needs a Gemini model\. Its usual model is gemini-a[.,]/);
  assert.match(r.out, /claude-code needs a Claude model\. Its usual model is claude-/);
  assert.match(r.err, /need your yes first.*--approved [0-9a-f]{8}/s);
  assert.equal(await fs.stat(path.join(dir, 'out')).catch(() => null), null, 'nothing was made');
  assert.doesNotMatch(await fs.readFile(log, 'utf8'), /session\/prompt|turn\/start/, 'nobody was asked anything');
});

// How many agents a task needs. Plain rules decide, their reasons are told, and what nobody knows is not guessed.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { advise, areasOf, WAYS } from '../team/advice.mjs';
import { summary } from '../team/history.mjs';
import { go, json, PLAN, room } from './fakes/team.mjs';

const ALL = [{ id: 'antigravity', title: 'Antigravity', state: 'ready' }, { id: 'claude-code', title: 'Claude Code', state: 'ready' }, { id: 'codex', title: 'Codex', state: 'ready' }];
const ask = (request, more = {}) => advise({ request, files: 0, agents: ALL, ...more });
const FULL = 'Create a task manager with a web page, a Node.js server, storage in a file and automated tests.';

test('the areas of a task are read from its words', () => {
  assert.deepEqual(areasOf(FULL), ['frontend', 'backend', 'data', 'tests']);
  assert.deepEqual(areasOf('Make the README clearer'), ['docs']);
  assert.deepEqual(areasOf('Speed up the search'), []);
});

test('each kind of task gets the smallest group that fits it', () => {
  assert.equal(ask('Fix the typo in the title', { files: 9 }).name, 'pair');
  assert.equal(ask('Make the page load faster and nicer on phones, with larger buttons', { files: 9 }).name, 'pair', 'one area cannot be split');
  assert.equal(ask('Add a page for invoices and the API endpoints for it', { files: 9 }).name, 'checked');
  assert.equal(ask(FULL).name, 'trio');
  assert.equal(ask('Build me an app for my shop').name, 'team', 'nobody said what belongs to it, so the proposals settle that');
  assert.equal(ask('Let them compete: find the shortest route between 50 cities').name, 'compete');
  assert.equal(ask('Add a page for invoices and the API endpoints for it', { files: 9, agents: ALL.slice(0, 2) }).name, 'duo');
  assert.equal(ask(FULL, { agents: ALL.slice(0, 1) }).name, 'solo');
  for (const r of [ask(FULL), ask('Fix the typo', { files: 2 })]) assert.ok(WAYS[r.name] && r.why.length > 20 && !/undefined|NaN/.test(json(r)), json(r));
});

test('a clear task gets one shared plan, however long it is, and proposals are for what is not settled', () => {
  const long = `${FULL} ${'Every task has a title, a day and a colour, and the list can be sorted by each of them. '.repeat(30)}`;
  assert.deepEqual([ask(long).name, ask(long).complexity.size], ['trio', 'large']);
  assert.match(ask(long).why, /clear/);
  assert.equal(ask('Build a platform from scratch: a web page, a Node.js server with an API, and automated tests.').name, 'trio', 'a large word is no open question');
  for (const open of ['I am not sure how to split it up.', 'Which database fits best?', 'Suggest the architecture for it.', 'Rewrite what is there.', 'You decide how it is stored.']) {
    const r = ask(`${FULL} ${open}`);
    assert.deepEqual([r.name, /not settled/.test(r.why)], ['team', true], open);
  }
  assert.equal(ask(long, { depth: 'deep' }).name, 'team', 'who wants everything discussed gets it');
});

test('depth moves it: fast needs no proposals, deep wants them', () => {
  assert.equal(ask('Build me an app for my shop', { depth: 'fast' }).name, 'trio');
  assert.equal(ask(FULL, { depth: 'deep' }).name, 'team');
});

test('every agent has its role with a reason, and those who are left out have one too', () => {
  const r = ask('Add a page for invoices and the API endpoints for it', { files: 9 });
  assert.deepEqual(r.agents.map((a) => [a.id, a.role]), [['antigravity', 'builds'], ['claude-code', 'builds'], ['codex', 'reviews']]);
  assert.ok(r.agents.every((a) => a.why));
  assert.match(r.agents[0].why, /no results of its own yet/i, 'a habit is not sold as a measurement');
  assert.deepEqual([r.crew.builders, r.crew.reviewers], [['antigravity', 'claude-code'], ['codex']]);
  const small = ask('Fix the typo in the title', { files: 9 });
  assert.equal(small.agents.filter((a) => a.role === 'is not needed').length, 1);
  assert.ok(small.agents.find((a) => a.role === 'is not needed').why);
});

test('real results decide who does what, and what the user decided counts most', () => {
  const rate = (id, kind) => ({ 'codex frontend': 0.9, 'antigravity frontend': 0.3 }[`${id} ${kind}`] ?? null), text = 'Add a page for invoices and the API endpoints for it';
  const r = ask(text, { rate });
  assert.match(r.agents.find((a) => a.id === 'codex').why, /90% of its frontend work/);
  assert.equal(r.agents.find((a) => a.id === 'codex').role, 'builds');
  assert.match(ask(text, { rate, roles: { frontend: 'antigravity' } }).agents.find((a) => a.id === 'antigravity').why, /You gave frontend to Antigravity/);
});

test('an agent at the end of its plan is not planned for, and one that does not tell is named as that', () => {
  const used = (n) => ({ windows: [{ name: '5 hours', used: n }] });
  const r = ask(FULL, { reserve: 30, agents: [{ ...ALL[0], limits: null }, { ...ALL[1], limits: used(75) }, { ...ALL[2], limits: used(10) }] });
  assert.equal(r.name, 'duo');
  assert.match(r.agents.find((a) => a.id === 'claude-code').why, /75%.*30%/);
  assert.match(r.allowance.join(' '), /Antigravity does not tell/);
});

test('without enough runs of the same kind no time is given, and it says so', () => {
  const r = ask(FULL), e = r.estimates.find((x) => x.name === 'trio');
  assert.deepEqual([e.seconds, e.basis, e.runs], [null, 'rule', 0]);
  assert.ok(e.turns[0] > 0 && e.turns[1] >= e.turns[0]);
  assert.match(r.note, /not enough|no earlier/i);
  assert.deepEqual(r.estimates.map((x) => x.name), ['solo', 'pair', 'duo', 'checked', 'trio', 'compete', 'team']);
});

const run = (way, seconds, more = {}) => ({ way, size: 'medium', areas: ['frontend', 'backend', 'data', 'tests'], agents: 3, seconds, turns: 12, sent: 40000, tokens: 90000, state: 'done', proof: 'verified', corrections: 1, time: { planning: 30, talking: 5, reviewing: 40, building: 300, testing: 10 }, together: 100, ...more });

test('three comparable runs give a time, with its spread', () => {
  const r = ask(FULL, { history: [run('trio', 100), run('trio', 140), run('trio', 120), run('trio', 5000, { size: 'small' }), run('pair', 300)] }), e = r.estimates.find((x) => x.name === 'trio');
  assert.deepEqual([e.seconds, e.range, e.basis, e.runs], [120, [100, 140], 'history', 3]);
  assert.equal(r.estimates.find((x) => x.name === 'pair').seconds, null, 'one run is no basis');
});

test('own runs overrule the rule when a smaller group was as good and faster, and only then', () => {
  const three = (way, s, more) => [run(way, s, more), run(way, s + 10, more), run(way, s + 20, more)];
  const r = ask(FULL, { history: [...three('trio', 400), ...three('pair', 200)] });
  assert.equal(r.name, 'pair');
  assert.match(r.why, /3 earlier runs/);
  assert.equal(ask(FULL, { history: [...three('trio', 400), ...three('pair', 200, { proof: 'finished' })] }).name, 'trio', 'faster but less often verified');
  assert.equal(ask(FULL, { history: [...three('trio', 400), run('pair', 100)] }).name, 'trio', 'one run is no basis');
});

test('how much the parts depend on each other is told', () => {
  assert.equal(ask('Fix the typo in the title', { files: 9 }).complexity.links, 0);
  const r = ask(FULL);
  assert.deepEqual([r.complexity.size, r.complexity.parts, r.complexity.links], ['medium', 3, 3]);
});

describe('in a team', { concurrency: 3 }, () => {
const names = (r) => r.turns.map((x) => x.kind.replace(/:.*/, '').replace(/ T\d+/, ''));
const kinds = (r, re) => r.turns.filter((x) => re.test(x.kind));

test('three in parallel: one plan without proposals, all three build, and each part is read by somebody else', async (t) => {
  const r = await room(t, {}, { plan: PLAN }), s = await go(r, undefined, 'trio');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual([kinds(r, /^Proposal/).length, kinds(r, /^Plan/).length, new Set(kinds(r, /^Task/).map((x) => x.agent)).size], [0, 1, 3]);
  assert.match(kinds(r, /^Plan/)[0].text, /The user wants:[^]*task manager/, 'who plans has to know what is wanted');
  assert.match(kinds(r, /^Plan/)[0].text, /It is empty|files:/, 'and what is there');
  assert.ok(Object.values(s.tasks).every((x) => x.verdict.full));
  assert.deepEqual(s.run.way.name, 'trio');
});

test('two developers and a reviewer: the third one never builds, and reads both parts', async (t) => {
  const two = { ...PLAN, tasks: PLAN.tasks.slice(0, 2) }, r = await room(t, {}, { plan: two }), s = await go(r, 'Build a page and a server for tasks.', 'checked');
  assert.equal(s.run.state, 'done', s.run.text);
  const [who] = s.run.way.crew.reviewers;
  assert.deepEqual([kinds(r, /^Task/).filter((x) => x.agent === who).length, new Set(kinds(r, /^Review/).map((x) => x.agent)).has(who), kinds(r, /^Review/).every((x) => x.agent === who)], [0, true, true], names(r).join(', '));
});

test('two in parallel: the third one is not asked at all', async (t) => {
  const two = { ...PLAN, tasks: PLAN.tasks.slice(0, 2) }, r = await room(t, {}, { plan: two }), s = await go(r, 'Build a page and a server for tasks.', 'duo');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(new Set(r.turns.map((x) => x.agent)).size, 2);
  assert.ok(Object.values(s.tasks).every((x) => x.verdict.full), 'they read the work of each other');
});

test('one developer: one turn, the tests still run, and it is never called verified', async (t) => {
  const r = await room(t, {}, { checks: { run: async () => ({ ok: true, command: 'npm test', output: '', summary: '3 passed' }) } }), s = await go(r, 'Build a page.', 'solo');
  assert.deepEqual([s.run.state, r.turns.length, s.checks.some((c) => c.ok), s.run.proof], ['done', 1, true, 'finished']);
  assert.match(s.run.open.join(' '), /one agent worked alone/);
});

test('when a builder of the group falls out, the one who only had to review goes on with its part', async (t) => {
  const two = { ...PLAN, tasks: PLAN.tasks.slice(0, 2) };
  const r = await room(t, { antigravity: async (s, kind) => { if (/^Task/.test(kind)) throw Object.assign(new Error('You hit your limit'), { kind: 'limit' }); return undefined; } }, { plan: two, settings: { roles: { frontend: 'antigravity', backend: 'claude-code' } } });
  const s = await go(r, 'Build a page and a server for tasks.', 'checked');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(Object.values(s.tasks).every((x) => x.merged));
});

test('automatic: the way, its reasons and the roles are written down, and the user can still have all three', async (t) => {
  const small = await room(t, {}, { files: { 'a.js': '1' } }), s = await go(small, 'Fix the typo in the title', 'auto');
  assert.deepEqual([s.run.way.name, s.run.way.advice.agents.length], ['pair', 3]);
  const all = await room(t, {}, { files: { 'a.js': '1' }, plan: PLAN }), s2 = await go(all, 'Fix the typo in the title', 'trio');
  assert.equal(new Set(all.turns.map((x) => x.agent)).size, 3, s2.run.text);
});

test('a finished run is remembered with what it needed, a practice run is not', async (t) => {
  const list = [], r = await room(t, {}, { plan: PLAN, history: { list, add: (x) => list.push(x) } });
  await go(r, FULL, 'trio');
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].way, list[0].size, list[0].agents, list[0].state], ['trio', 'medium', 3, 'done']);
  assert.ok(list[0].seconds > 0 && list[0].turns > 5 && list[0].time.building > 0);
  assert.equal(summary([]), null);
});
});

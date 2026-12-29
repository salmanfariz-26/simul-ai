// The numbers of a run: worked out from what was written down while it happened, and from nothing else.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { describe, test } from 'node:test';
import { kindOfTurn, measure } from '../team/measure.mjs';
import { go, PLAN, room } from './fakes/team.mjs';

// Events as they are written down. The first number of each one is the second in which it happens.
const events = (list) => list.map(([at, type, more], i) => ({ n: i + 1, at: at * 1000, type, ...more }));
const turn = (from, to, agent, what, more = {}) => { const seat = more.seat || (/^(build|fix|solv)/.test(what) ? 'work' : 'desk'); return [[from, 'turn', { agent, seat, what, task: more.task || null, ...(more.again ? { again: true } : {}) }], [to, 'turn-end', { agent, seat, task: more.task || null, status: 'done', ms: (to - from) * 1000, sent: more.sent || 0, usage: more.usage || {} }]]; };
const run = (...parts) => { const all = [[0, 'team', { agents: ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: id, state: 'ready' })) }], [0, 'run', { id: 1, request: 'x', mode: 'team' }], ...parts.flatMap((p) => (Array.isArray(p[0]) ? p : [p]))]; return measure(events(all.map((e, i) => [e, i]).sort(([a, i], [b, j]) => a[0] - b[0] || i - j).map(([e]) => e))); };
const mail = (at, id, from, to, kind, more = {}) => [at, 'message', { id, from, to: [].concat(to), kind, text: more.text || `text of ${id}`, thread: 't1', task: null, reply_to: null, ...more }];
const commit = (at, by, task, id, files = ['a.js']) => [at, 'commit', { by, task, commit: id, base: '0', files: files.map((path) => ({ path, add: 1, del: 0 })) }];

test('the time is told apart by what it was used for', () => {
  const m = run(turn(0, 4, 'claude-code', 'making a proposal'), turn(0, 6, 'codex', 'making a proposal'), turn(6, 16, 'claude-code', 'building', { task: 'T1' }), turn(8, 12, 'codex', 'answering Claude Code'), turn(18, 20, 'codex', 'reviewing T1', { task: 'T1' }), [21, 'check', { ok: true, ms: 1000, commit: 'c' }], [22, 'run-state', { state: 'done' }]);
  assert.equal(m.seconds, 22);
  assert.deepEqual(Object.fromEntries(Object.entries(m.time).map(([k, t]) => [k, [t.sum, t.wall, t.turns]])), { planning: [10, 6, 2], talking: [4, 4, 1], building: [10, 10, 1], reviewing: [2, 2, 1], testing: [1, 1, 1] });
  assert.equal(m.idle, 3, 'from 16 to 18 and from 21 to 22 nobody did anything');
  assert.deepEqual(Object.keys(m.idleOf).sort(), ['antigravity', 'claude-code', 'codex'], 'each agent by itself');
  assert.ok(Object.values(m.idleOf).every((x) => x >= m.idle - 1 && x <= m.seconds), JSON.stringify(m.idleOf));
  assert.equal(m.together, 8, 'two at the same time from 0 to 4 and from 8 to 12');
  assert.equal(m.turns, 5);
});

test('every kind of turn that simul ai starts belongs to one of the groups', async () => {
  for (const f of await fs.readdir(new URL('../team/', import.meta.url))) for (const [, a, b] of (await fs.readFile(new URL(`../team/${f}`, import.meta.url), 'utf8')).matchAll(/(?:what: |turn\(p, .*what: |say\(.*, |author\(.*, )(?:'([^']+)'|`([^`$]+)\$)/g)) if (!/Installing/.test(a || '')) assert.ok(kindOfTurn({ what: a || b }), `${f}: ${a || b}`);
  assert.equal(kindOfTurn({ what: 'something new' }), '');
});

test('when something useful came for the first time, and when the first part was finished', () => {
  const m = run(turn(0, 9, 'codex', 'building', { task: 'T1' }), commit(7, 'codex', 'T1', 'c0', []), commit(9, 'codex', 'T1', 'c1'), [12, 'merge', { ok: true, task: 'T1', by: 'codex', commit: 'm', files: [], conflicts: [] }], [15, 'run-state', { state: 'done' }]);
  assert.deepEqual([m.firstUseful, m.firstDone], [9, 12]);
  const none = run([5, 'run-state', { state: 'failed' }]);
  assert.deepEqual([none.firstUseful, none.firstDone], [null, null]);
});

test('parts that were right at the first try, corrections and conflicts', () => {
  const state = (at, id, state) => [at, 'task-state', { id, state }];
  const m = run([0, 'task', { id: 'T1' }], [0, 'task', { id: 'T2' }], state(1, 'T1', 'RUNNING'), state(1, 'T2', 'RUNNING'), state(2, 'T2', 'CHANGES_REQUIRED'), state(3, 'T2', 'RUNNING'), [4, 'merge', { ok: false, task: 'T1', conflicts: ['a.js'], files: [] }], [5, 'merge', { ok: true, task: 'T1', commit: 'm1', conflicts: [], files: [] }], [6, 'merge', { ok: true, task: 'T2', commit: 'm2', conflicts: [], files: [] }], [7, 'run-state', { state: 'done' }]);
  assert.deepEqual([m.parts, m.finished, m.firstTry, m.corrections, m.conflicts], [2, 2, 1, 1, 1]);
});

test('tokens are only counted when the programs told them', () => {
  const m = run(turn(0, 1, 'codex', 'building', { usage: { input: 100, cached: 40, output: 10, total: 150 }, sent: 500 }), turn(1, 2, 'antigravity', 'building', { sent: 700 }), [3, 'run-state', { state: 'done' }]);
  assert.deepEqual(m.tokens, { input: 100, cached: 40, output: 10, total: 150 });
  assert.deepEqual(m.silent, ['antigravity'], 'this one told nothing, so the sum is not complete');
  assert.equal(m.sent, 1200);
  assert.equal(run(turn(0, 1, 'antigravity', 'building'), [3, 'run-state', { state: 'done' }]).tokens, null);
});

describe('what the messages led to', () => {
  const of = (...parts) => run(...parts, [99, 'run-state', { state: 'done' }]).messages;
  test('a question that was answered solved something, one that was not did not', () => {
    const m = of(mail(1, 'm1', 'codex', 'claude-code', 'QUESTION', { needs: 'answer' }), mail(2, 'm2', 'claude-code', 'codex', 'ANSWER', { reply_to: 'm1' }), mail(3, 'm3', 'codex', 'claude-code', 'QUESTION', { needs: 'answer', text: 'something else' }), mail(4, 'm4', 'simul', 'codex', 'ANSWER', { reply_to: 'm3', text: 'Claude Code could not answer. Decide it yourself.' }));
    assert.deepEqual([m.outcomes.dependency, m.outcomes.none, m.between, m.useful], [2, 1, 3, 2]);
    assert.equal(m.fromSimul, 1);
  });
  test('an interface counts when somebody built with it afterwards', () => {
    const i = mail(1, 'm1', 'claude-code', 'antigravity', 'INTERFACE'), got = [1, 'delivery', { id: 'm1', agent: 'antigravity', state: 'delivered', how: 'live' }];
    assert.equal(of(i, got, commit(5, 'antigravity', 'T2', 'c1')).outcomes.change, 1);
    assert.equal(of(i, got).outcomes.none, 1, 'nobody built anything after that');
    assert.equal(of(commit(0, 'antigravity', 'T2', 'c1'), i, got).outcomes.none, 1, 'it was built before that');
  });
  test('a reported mistake is a defect, and a review that asks for a change is a correction once the part was changed', () => {
    const bug = mail(1, 'm1', 'codex', 'claude-code', 'BUG_REPORT', { task: 'T1' }), found = mail(3, 'm2', 'antigravity', 'claude-code', 'REVIEW_RESULT', { task: 'T1' });
    assert.deepEqual(((o) => [o.defect, o.correction, o.none])(of(bug, commit(2, 'claude-code', 'T1', 'c1'), found, commit(4, 'claude-code', 'T1', 'c2')).outcomes), [1, 1, 0]);
    assert.deepEqual(((o) => [o.defect, o.correction, o.none])(of(commit(0, 'claude-code', 'T1', 'c0'), bug, found).outcomes), [0, 0, 2]);
  });
  test('a saved decision is a decision, and plain talk without a visible effect is told as that', () => {
    const m = of(mail(1, 'm1', 'codex', ['antigravity', 'claude-code'], 'DECISION'), mail(2, 'm2', 'codex', 'antigravity', 'DIRECT_MESSAGE'));
    assert.deepEqual([m.outcomes.decision, m.outcomes.none, m.useful, m.between], [1, 1, 1, 2]);
  });
  test('requests for a review are counted apart, and so is what goes to the user', () => {
    const m = of(mail(1, 'm1', 'codex', 'antigravity', 'REVIEW_REQUEST'), mail(2, 'm2', 'codex', 'user', 'ANSWER'), mail(3, 'm3', 'user', 'codex', 'DIRECT_MESSAGE'));
    assert.deepEqual([m.between, m.reviews], [0, 1]);
  });
  test('the same question again is a repeated request, and so is asking for a readable answer', () => {
    const m = run(mail(1, 'm1', 'codex', 'claude-code', 'QUESTION', { text: 'Which port does the server use for the tasks?' }), mail(2, 'm2', 'antigravity', 'claude-code', 'QUESTION', { text: 'Which port does the server use for the tasks' }), mail(3, 'm3', 'codex', 'claude-code', 'QUESTION', { text: 'How are dates written in the file?' }), turn(4, 5, 'codex', 'reviewing T1', { again: true }), [6, 'retry', { agent: 'codex' }], [9, 'run-state', { state: 'done' }]);
    assert.deepEqual(m.repeated, { questions: 1, answers: 1, tries: 1, all: 3 });
  });
});

test('a real run of the team can be measured, and only the last run counts', async (t) => {
  const r = await room(t, {}, { plan: PLAN });
  await go(r);
  const one = measure(r.team.store.events());
  await go(r, 'Change the title.', 'pair');
  const m = measure(r.team.store.events());
  assert.deepEqual([one.parts, one.finished, one.firstTry], [3, 3, 3]);
  assert.ok(one.sent > 5000 && one.firstUseful > 0 && one.firstDone >= one.firstUseful && one.seconds >= one.firstDone, JSON.stringify(one));
  assert.ok(one.time.planning.turns >= 4 && one.time.building.turns === 3 && one.time.reviewing.turns >= 4, JSON.stringify(one.time));
  assert.deepEqual([m.parts, m.time.planning.turns], [1, 0]);
  assert.equal(one.turns, r.turns.length - m.turns);
});

test('the time in which a run waited for the word of the user is told apart, and does not count as work', () => {
  const m = run(turn(0, 10, 'codex', 'building', { task: 'T1' }), [6, 'run-state', { state: 'paused', why: 'budget', over: 'tokens' }], [100, 'run-state', { state: 'running' }], turn(100, 105, 'codex', 'reviewing T1', { task: 'T1' }), [106, 'run-state', { state: 'stopped' }], [500, 'run-state', { state: 'running' }], turn(500, 504, 'codex', 'checking the whole project'), [505, 'run-state', { state: 'done' }]);
  assert.deepEqual([m.seconds, m.waited, m.turns], [21, 484, 3], 'the turn that still ran after the stop counts to its end');
  assert.equal(m.idle, 2);
});

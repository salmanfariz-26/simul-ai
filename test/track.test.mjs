// What became of every message. One answer must never stand for several questions, and an answer only counts when it
// came from the right agent, about the right question, in time, and back to the one who asked.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { communication } from '../team/track.mjs';
import { proofOf } from '../team/report.mjs';
import { empty, reduce } from '../team/state.mjs';
import { go, json, PLAN, room } from './fakes/team.mjs';

// A run in which Claude Code (T1) and Antigravity (T2) build. It is written with the real events and read by the real reducer.
function story(f, { end = true } = {}) {
  const s = empty();
  let at = 1000, n = 0;
  const add = (type, e = {}) => { reduce(s, { type, at: at += 10, n: ++n, ...e }); return s; };
  add('team', { agents: ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: { antigravity: 'Antigravity', 'claude-code': 'Claude Code', codex: 'Codex' }[id], state: 'ready' })) });
  add('run', { id: 1, request: 'x', mode: 'team' });
  add('interface', { name: 'tasks API', version: 1, text: 'GET /tasks', by: 'claude-code' });
  add('task', { id: 'T1', title: 'Server', owner: 'claude-code', uses: [], provides: ['tasks API'] });
  add('task', { id: 'T2', title: 'Page', owner: 'antigravity', uses: ['tasks API'] });
  let m = 0;
  const x = {
    add, s, turn: (agent, task = null, seat = 'work') => add('turn', { agent, seat, task, what: 'building' }), over: (agent, seat = 'work') => add('turn-end', { agent, seat, status: 'done' }),
    say: (from, to, kind, text, more = {}) => { const id = `m${++m}`; add('message', { id, from, to: [].concat(to), kind, text, task: null, thread: more.reply_to ? s.messages[more.reply_to]?.thread || 't0' : `t${m}`, reply_to: null, needs: '', ...more }); return id; },
    got: (id, agent, how = 'live') => add('delivery', { id, agent, state: 'delivered', how }),
    ask: (text = 'Which fields does a task have?', more = {}) => { const id = x.say('antigravity', 'claude-code', 'QUESTION', text, { task: 'T2', needs: 'answer', ...more }); x.got(id, 'claude-code'); return id; },
    reply: (id, more = {}) => { const a = x.say(more.from || 'claude-code', more.to || 'antigravity', 'ANSWER', more.text || 'id and title', { reply_to: id }); if (more.arrives !== false) x.got(a, 'antigravity', 'tool'); return a; },
    merge: (task) => add('merge', { ok: true, task, commit: `c-${task}`, files: [] }),
  };
  x.turn('claude-code', 'T1'); x.turn('antigravity', 'T2');
  f(x);
  if (end) { for (const a of ['claude-code', 'antigravity']) if (s.agents[a].doing.work) x.over(a); for (const t of ['T1', 'T2']) if (!s.tasks[t].merged && !/CANCELLED/.test(s.tasks[t].state)) x.merge(t); add('run-state', { state: 'done' }); }
  return { ...x, c: communication(s) };
}
const of = (c, id) => c.list.find((x) => x.id === id), steps = (c, id) => of(c, id).steps.map((x) => x.state);

test('five questions with only one answer: four stay open, and the collaboration is no success', () => {
  let ids;
  const { c } = story((x) => { ids = ['Which port?', 'Which folder?', 'What does a deleted task give back?', 'Is the title trimmed?', 'How long may a title be?'].map((q) => x.ask(q)); x.reply(ids[2]); });
  assert.deepEqual(ids.map((id) => of(c, id).state), ['unresolved', 'unresolved', 'resolved', 'unresolved', 'unresolved']);
  assert.deepEqual([c.ok, c.required.asked, c.required.resolved, c.open.length], [false, 5, 1, 4]);
});

test('all required questions answered', () => {
  let ids;
  const { c } = story((x) => { ids = ['Which port?', 'Which folder?'].map((q) => x.ask(q)); ids.forEach((id) => x.reply(id)); });
  assert.deepEqual([c.ok, c.required.asked, c.required.resolved, c.open], [true, 2, 2, []]);
  assert.deepEqual(steps(c, ids[0]).filter((x) => x !== 'acknowledged'), ['created', 'queued', 'delivered', 'answered', 'resolved']);
  assert.ok(of(c, ids[0]).steps.every((x, i, all) => !i || x.at >= all[i - 1].at), 'in the order in which it happened');
});

test('an answer from somebody who was not asked does not count', () => {
  let q;
  const { c } = story((x) => { q = x.ask(); x.reply(q, { from: 'codex' }); });
  assert.deepEqual([c.ok, of(c, q).state, of(c, q).wrong.map((w) => w.why)], [false, 'unresolved', ['unintended']]);
});

test('an answer that went to somebody else than the one who asked does not count', () => {
  let q;
  const { c, s } = story((x) => { q = x.ask(); x.reply(q, { to: 'codex', arrives: false }); });
  assert.deepEqual([c.ok, of(c, q).state, of(c, q).wrong.map((w) => w.why), s.messages[q].answered], [false, 'unresolved', ['misdirected'], null]);
});

test('two answers to one question do not answer the other one, and the second one counts as a duplicate', () => {
  let a, b;
  const { c } = story((x) => { a = x.ask('Which port?'); b = x.ask('Which folder?'); x.reply(a); x.reply(a, { text: 'The folder is data' }); });
  assert.deepEqual([of(c, a).state, of(c, a).wrong.map((w) => w.why), of(c, b).state, c.ok], ['resolved', ['duplicate'], 'unresolved', false]);
});

test('an answer that names no question of this run is told as lost', () => {
  const { c } = story((x) => { x.reply('m99'); });
  assert.deepEqual(c.strays.map((x) => x.from), ['claude-code']);
});

test('a blocking question that expired stays open, unless the answer still came in time', () => {
  let a, b;
  const help = (x) => { const id = x.say('antigravity', 'claude-code', 'HELP_REQUEST', 'The page stays white', { task: 'T2', needs: 'answer' }); x.got(id, 'claude-code', 'turn'); x.add('expired', { id }); return id; };
  const one = story((x) => { a = help(x); }), two = story((x) => { b = help(x); x.reply(b); });
  assert.deepEqual([of(one.c, a).kind, of(one.c, a).state, one.c.ok], ['blocking', 'expired', false]);
  assert.deepEqual([of(two.c, b).state, steps(two.c, b).includes('expired'), two.c.ok], ['resolved', true, true]);
});

test('a question about an interface that nobody answers is an open interface request', () => {
  let q;
  const { c } = story((x) => { q = x.ask('Does the tasks API give the date?'); });
  assert.deepEqual([of(c, q).kind, of(c, q).state, c.ok], ['interface', 'unresolved', false]);
});

test('an answer after the work that needed it was finished is late, and does not count', () => {
  let q;
  const late = story((x) => { q = x.ask(); x.over('antigravity'); x.reply(q); });
  assert.deepEqual([of(late.c, q).state, of(late.c, q).late, late.c.ok], ['answered', true, false]);
  const again = story((x) => { q = x.ask(); x.over('antigravity'); x.reply(q); x.turn('antigravity', 'T2'); });
  assert.deepEqual([of(again.c, q).state, again.c.ok], ['resolved', true], 'the same part was built on after the answer');
});

test('an answer that never came back to the one who asked does not count', () => {
  let q;
  const { c } = story((x) => { q = x.ask(); x.reply(q, { arrives: false }); });
  assert.deepEqual([of(c, q).state, of(c, q).late, c.ok], ['answered', true, false]);
});

test('an optional question may stay without an answer', () => {
  let q;
  const { c } = story((x) => { q = x.ask('Do you like blue?', { optional: true }); x.add('expired', { id: q }); const r = x.ask(); x.reply(r); });
  assert.deepEqual([of(c, q).kind, of(c, q).state, c.ok], ['optional', 'expired', true]);
});

test('a question can be taken back, replaced, or fall away with its task', () => {
  let a, b, c1, d;
  const { c } = story((x) => {
    a = x.ask('Which port?'); x.add('settled', { id: a, by: 'antigravity' });
    b = x.ask('Which fields does one task have, please?'); d = x.ask('Which fields does one task have?'); x.reply(d);
    x.add('task', { id: 'T9', title: 'Extra', owner: 'antigravity', uses: [] }); c1 = x.ask('And this?', { task: 'T9' }); x.add('task-state', { id: 'T9', state: 'CANCELLED' });
  });
  assert.deepEqual([a, b, c1, d].map((id) => of(c, id).state), ['cancelled', 'superseded', 'cancelled', 'resolved']);
  assert.equal(c.ok, true);
});

test('information that comes too late is no mistake, a change of what is required that was missed is one', () => {
  let info, change;
  const late = story((x) => { x.over('antigravity'); info = x.say('claude-code', 'antigravity', 'DEPENDENCY_READY', 'T1 is there'); const q = x.say('codex', 'claude-code', 'QUESTION', 'Which port?', { needs: 'answer' }); x.got(q, 'claude-code'); const r = x.say('claude-code', 'codex', 'ANSWER', '3000', { reply_to: q }); x.got(r, 'codex'); });
  assert.deepEqual([of(late.c, info).state, of(late.c, info).ok, late.c.ok], ['expired', true, true]);
  const missed = story((x) => { x.over('antigravity'); change = x.say('claude-code', 'antigravity', 'INTERFACE', 'The interface "tasks API" changed.', { change: true, about: 'tasks API' }); });
  assert.deepEqual([of(missed.c, change).kind, of(missed.c, change).state, missed.c.ok], ['critical', 'unresolved', false], 'its part was built on the old one, and it never heard of it');
  const heard = story((x) => { change = x.say('claude-code', 'antigravity', 'INTERFACE', 'The interface "tasks API" changed.', { change: true, about: 'tasks API' }); x.got(change, 'antigravity'); });
  assert.deepEqual([of(heard.c, change).state, heard.c.ok], ['resolved', true]);
});

test('a request for a review ends with a review, and a correction with the corrected part', () => {
  let r, f, r2;
  const { c } = story((x) => {
    r = x.say('claude-code', 'codex', 'REVIEW_REQUEST', 'Please review T1', { task: 'T1' }); x.got(r, 'codex', 'turn'); x.add('review', { task: 'T1', by: 'codex', commit: 'a', status: 'CHANGES_REQUIRED', issues: [], files: [] });
    f = x.say('codex', 'claude-code', 'REVIEW_RESULT', 'The server falls over', { task: 'T1' }); x.got(f, 'claude-code', 'turn');
    r2 = x.say('antigravity', 'codex', 'REVIEW_REQUEST', 'Please review T2', { task: 'T2' }); x.got(r2, 'codex', 'turn');
  });
  assert.deepEqual([r, f, r2].map((id) => [of(c, id).kind, of(c, id).state]), [['review', 'resolved'], ['correction', 'resolved'], ['review', 'unresolved']]);
});

test('a run in which nothing that mattered was said is no successful communication', () => {
  assert.deepEqual([story(() => {}).c.ok, story(() => {}).c.meaningful], [false, 0]);
  const only = story((x) => { const r = x.say('claude-code', 'codex', 'REVIEW_REQUEST', 'Please review T1', { task: 'T1' }); x.got(r, 'codex', 'turn'); x.add('review', { task: 'T1', by: 'codex', commit: 'a', status: 'APPROVED', issues: [], files: [] }); });
  assert.deepEqual([only.c.ok, only.c.meaningful], [false, 0], 'simul ai asks for reviews by itself');
});

test('while the work goes on, a question is only on its way', () => {
  let q;
  const { c } = story((x) => { q = x.ask(); }, { end: false });
  assert.deepEqual([of(c, q).state, c.ok], ['delivered', null]);
});

describe('in a real team', { concurrency: 3 }, () => {
test('a question that nobody answers in time expires, is written down, and keeps the run from counting as verified', async (t) => {
  let said = '';
  const r = await room(t, { antigravity: async (s, kind) => { if (/^Task T2/.test(kind)) said = await s.tool('ask_agent', { to: 'claude-code', question: 'Which fields does a task have?' }); return undefined; }, 'claude-code': async (s, kind) => { if (/^(Question|Open)/.test(kind)) { await s.wait(1500); throw Object.assign(new Error('gone'), { kind: 'other' }); } return undefined; } }, { plan: PLAN, settings: { askMs: 200 } });
  const s = await go(r), c = communication(s), q = c.list.find((x) => x.type === 'QUESTION');
  assert.match(JSON.stringify(said), /not answered yet/);
  assert.ok(q.steps.some((x) => x.state === 'expired'));
  assert.equal(c.ok, false);
  assert.equal(proofOf(s).proof, 'finished');
  assert.match(proofOf(s).open.join('\n'), /Antigravity asked Claude Code.*Which fields/);
});

test('who asked can take a question back, and says so', async (t) => {
  const r = await room(t, { antigravity: async (s, kind) => { if (/^Task T2/.test(kind)) { await s.tool('ask_agent', { to: 'claude-code', question: 'Which fields does a task have?' }); await s.tool('answer_message', { id: Object.values(r.state().messages).find((m) => m.type === 'QUESTION').id, text: 'I found it in the interface.' }); } return undefined; }, 'claude-code': async (s, kind) => { if (/^(Question|Open)/.test(kind)) await s.wait(1200); return undefined; } }, { plan: PLAN, settings: { askMs: 200 } });
  const s = await go(r), q = communication(s).list.find((x) => x.type === 'QUESTION');
  assert.equal(q.state, 'cancelled', json(q));
});

test('an optional question is marked as one', async (t) => {
  const r = await room(t, { antigravity: async (s, kind) => { if (/^Task T2/.test(kind)) await s.tool('ask_agent', { to: 'claude-code', question: 'Do you like blue?', optional: true }); return undefined; } }, { plan: PLAN });
  const s = await go(r), q = communication(s).list.find((x) => x.type === 'QUESTION');
  assert.deepEqual([q.kind, q.state], ['optional', 'resolved']);
});
});

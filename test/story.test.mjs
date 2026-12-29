// What people see is worked out from the events, on the server and in the browser by the same code. Here it is
// checked without a browser: first the state, then the words.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { Hub } from '../server/hub.mjs';
import { abilities, achieved, allowance, answeredBy, arrived, busyTogether, coverage, deeds, doing, ending, entry, line, overview, parseDiff, parts, phases, progress, taskTone, taskWord, traffic, WAY, tree, verdict, waves } from '../public/story.js';
import { MODES } from '../team/modes.mjs';
import { divided } from '../team/budget.mjs';
import { empty, reduce } from '../team/state.mjs';
import { folder } from './fakes/folder.mjs';

const play = (list) => { let n = 0; const s = empty(), out = []; for (const [type, data = {}, at = 1000 * ++n] of list) { const e = { n: out.length + 1, at, type, ...data }; reduce(s, e); out.push(e); } return { s, events: out }; };
const TEAM = [['team', { agents: ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: { antigravity: 'Antigravity', 'claude-code': 'Claude Code', codex: 'Codex' }[id], state: 'ready' })) }], ['run', { id: 1, request: 'Build it', mode: 'team', budget: { turns: 20 } }]];
const text = (e) => JSON.stringify(e);

describe('the state', () => {
  test('every turn is kept with its beginning and its end, so that work at the same time can be shown', () => {
    const { s } = play([...TEAM, ['turn', { agent: 'codex', seat: 'work', task: 'T1', what: 'building' }, 5000], ['turn', { agent: 'antigravity', seat: 'desk', what: 'answering Codex' }, 6000],
      ['turn-end', { agent: 'codex', seat: 'work', task: 'T1', status: 'done', ms: 4000, usage: { total: 70 } }, 9000], ['turn', { agent: 'codex', seat: 'work', task: 'T2', what: 'building' }, 9500]]);
    assert.deepEqual(s.run.history, [
      { agent: 'codex', seat: 'work', task: 'T1', what: 'building', from: 5000, to: 9000, status: 'done', tokens: 70, fresh: 0 }, { agent: 'antigravity', seat: 'desk', task: null, what: 'answering Codex', from: 6000, to: 0 },
      { agent: 'codex', seat: 'work', task: 'T2', what: 'building', from: 9500, to: 0 }]);
  });

  test('every way of working has a name and steps on the page', () => {
    for (const mode of Object.keys(MODES)) { assert.ok(WAY[mode], mode); if (mode !== 'auto') assert.ok(phases({ mode, state: 'running', phase: '' }).length, mode); }
  });

  test('the budget is told by kind of work, and what is missing after a stop has its own words', () => {
    const run = ['run', { id: 1, request: 'x', mode: 'trio', budget: { tokens: 100000, turns: 15, shares: { planning: 10, building: 45, talking: 5, reviewing: 22, joining: 6, final: 12 } } }], turn = (what, fresh) => [['turn', { agent: 'codex', seat: 'work', what }], ['turn-end', { agent: 'codex', seat: 'work', status: 'done', ms: 1, usage: { input: fresh, cached: 9e5, output: 0, total: fresh + 9e5 } }]];
    const saved = { id: 1, run: 1, why: 'The budget does not reach.', light: false, parts: [], questions: [], trial: { dir: '/x/check', joined: ['T1', 'T2'], clashes: [], check: { ok: true, command: 'npm test', summary: '3 passed' } }, budget: { forecast: { tokens: 69250, turns: 3, list: [] } }, todo: ['Review T1, by somebody else than Codex.'] };
    const { s, events } = play([TEAM[0], run, ...turn('writing the plan', 8000), ...turn('building T1', 50000), ['run-state', { state: 'paused', why: 'budget', over: 'tokens', text: 'x' }], ['saved', saved]]);
    assert.deepEqual(divided(s.run).map((x) => [x.phase, x.used, x.share, x.turns]).slice(0, 3), [['planning', 8000, 10000, 1], ['building', 50000, 45000, 1], ['talking', 0, 5000, 0]], 'text from the cache does not count');
    assert.deepEqual(divided({ ...s.run, budget: { turns: 5 } }), [], 'without a limit there are no shares');
    assert.equal(allowance(s, 1e6), 90000, 'what the rest is likely to need, and a quarter for corrections');
    assert.equal(allowance({ run: {} }, 1e6), 1e6);
    const told = entry(events.at(-1), s);
    assert.match(told.title, /saved everything so far.*T1 and T2 lie together.*tests passed/);
    assert.match(text(told.more), /Review T1, by somebody else/);
    assert.match(text(told.more), /\/x\/check/);
    assert.equal(entry({ ...events.at(-1), light: true }, s), null, 'what is only kept in between is no news');
  });

  test('what the user allows, and an agent that leaves the rest of its plan to the user, are told in plain words', () => {
    const { s, events } = play([...TEAM, ['budget', { turns: 200 }], ['budget', { tokens: 2.5e6 }], ['budget', { reserve: 0 }], ['agent', { id: 'codex', state: 'limit', kept: true, hint: 'x', until: 0 }]]);
    assert.deepEqual(events.filter((e) => e.type === 'budget').map((e) => entry(e, s).title), ['may use 200 turns now.', 'may use 2.5 million tokens now.', 'may also use the share of the plans that you kept back.']);
    assert.deepEqual([overview(s, 'codex', 1).state, overview(s, 'codex', 1).kept], ['Leaves the rest to you', true]);
    assert.deepEqual([s.run.budget.turns, s.run.budget.tokens, s.run.reserve], [200, 2.5e6, 0]);
  });

  test('files that stay with the user are named with the reason, and so is what the user gives to the team', () => {
    const kept = (n, more = []) => ['kept', { files: [...Array.from({ length: n }, (_, i) => ({ path: `k${i}.pem`, why: 'Files like this usually hold passwords or keys.', give: true })), ...more] }];
    const { s, events } = play([...TEAM, kept(1, [{ path: 'data/', why: 'It is on your list .simulignore.' }]), ['given', { path: 'k0.pem' }], kept(9), kept(0)]);
    const [first, given, many, none] = events.slice(TEAM.length).map((e) => entry(e, s));
    assert.equal(first.title, 'keeps k0.pem and data/ away from the agents. Under Files you can give the team what they need.');
    assert.deepEqual(first.more[0].value, ['k0.pem: Files like this usually hold passwords or keys.', 'data/: It is on your list .simulignore.']);
    assert.deepEqual([given.from, given.title], ['user', 'gave the team k0.pem.']);
    assert.match(many.title, /^keeps k0\.pem, k1\.pem, k2\.pem and 6 more away/);
    assert.equal(none, null);
    assert.deepEqual([s.kept, s.given], [[], ['k0.pem']]);
  });

  test('a part that goes to another model of the agent says so', () => {
    const task = (id, more) => [['task', { id, title: 'a', owner: 'codex', chosen: '', ...more }], ['task-state', { id, state: 'RUNNING' }]];
    const { s, events } = play([...TEAM, ...task('T1', { level: 'small', model: 'gpt-6.1-mini, effort low' }), ...task('T2', { level: 'hard', model: 'gpt-6.1-pro', chosen: 'you gave it this' }), ...task('T3', { level: '', model: 'gpt-6.1' })]);
    assert.deepEqual(events.filter((e) => e.type === 'task-state').map((e) => entry(e, s).text), ['It uses its lighter model for this: gpt-6.1-mini, effort low.', 'You gave it this. It uses its stronger model for this: gpt-6.1-pro.', '']);
  });

  test('results tell how much was right at once and how long it took, for each model when an agent used several', () => {
    const row = (parts, first, more) => ({ parts, first, duels: 0, wins: 0, ...more });
    const rows = { codex: { backend: row(5, 4, { timed: 4, ms: 4 * 250e3, by: { usual: row(3, 3, { timed: 3, ms: 3 * 300e3 }), mini: row(2, 1, { timed: 1, ms: 100e3 }) } }), tests: row(1, 1, { by: { usual: row(1, 1) } }) }, antigravity: { frontend: row(2, 2, { by: { usual: row(2, 2) } }), docs: row(0, 0) } };
    assert.deepEqual(achieved(rows, ['frontend', 'backend', 'tests', 'docs']), {
      kinds: ['frontend', 'backend', 'tests'],
      rows: [
        { id: 'codex', model: '', cells: [null, { parts: 5, first: 4, ms: 250e3 }, { parts: 1, first: 1, ms: 0 }] },
        { id: 'codex', model: 'usual', cells: [null, { parts: 3, first: 3, ms: 300e3 }, { parts: 1, first: 1, ms: 0 }] }, { id: 'codex', model: 'mini', cells: [null, { parts: 2, first: 1, ms: 100e3 }, null] },
        { id: 'antigravity', model: '', cells: [{ parts: 2, first: 2, ms: 0 }, null, null] },
      ],
    });
  });

  test('news about one limit of a plan leaves what is known about the others', () => {
    const limits = (windows, more) => ['limits', { agent: 'claude-code', plan: '', reached: false, windows, ...more }];
    const { s } = play([...TEAM, limits([{ name: '5 hours', used: 42, until: 9 }, { name: '7 days', used: 17, until: 99 }], { plan: 'max' }), limits([{ name: '5 hours', used: 44, until: 9 }]), limits([{ name: '7 days', used: null, until: 100 }])]);
    assert.deepEqual(s.agents['claude-code'].limits, { plan: 'max', reached: false, windows: [{ name: '5 hours', used: 44, until: 9 }, { name: '7 days', used: 17, until: 100 }] });
  });

  test('a run that is over has no open turns, also after a crash', () => {
    const { s } = play([...TEAM, ['turn', { agent: 'codex', seat: 'work', task: 'T1', what: 'building' }, 5000], ['run-state', { state: 'stopped' }, 8000]]);
    assert.deepEqual([s.run.history[0].to, s.run.history[0].status, s.agents.codex.doing], [8000, 'stopped', {}]);
  });

  test('the files an agent is changing belong to its task, and trouble is shown until it is over', () => {
    const edit = (files, status = 'done', seat = 'work') => ['action', { agent: 'codex', seat, id: 'x', kind: 'edit', title: files[0], files, status }];
    const { s } = play([...TEAM, ['turn', { agent: 'codex', seat: 'work', task: 'T1' }], edit(['a.js']), edit(['b.js']), edit(['a.js']), edit(['no.js'], 'failed'), edit(['desk.js'], 'done', 'desk')]);
    assert.deepEqual(s.agents.codex.editing, { task: 'T1', files: ['b.js', 'a.js'] });
    const more = play([...TEAM, ['turn', { agent: 'codex', seat: 'work', task: 'T1' }], edit(['a.js']), ['retry', { agent: 'codex', seat: 'work', text: 'fetch failed' }]]).s;
    assert.match(more.agents.codex.trouble, /fetch failed/);
    reduce(more, { type: 'turn-end', at: 9, agent: 'codex', seat: 'work', status: 'done' });
    reduce(more, { type: 'turn', at: 10, agent: 'codex', seat: 'work', task: 'T2' });
    assert.deepEqual([more.agents.codex.trouble, more.agents.codex.editing], ['', { task: 'T2', files: [] }]);
  });
});

describe('the words', () => {
  test('messages say who does what to whom, and how they arrived', () => {
    const msg = (more) => ['message', { id: 'm1', from: 'antigravity', to: ['claude-code'], kind: 'QUESTION', text: 'Which fields?', task: 'T2', thread: 't1', ...more }];
    const { s, events } = play([...TEAM, msg(), ['delivery', { id: 'm1', agent: 'claude-code', state: 'delivered', how: 'live' }], msg({ id: 'm2', from: 'claude-code', to: ['antigravity'], kind: 'ANSWER', reply_to: 'm1', text: 'id, title, done' }),
      msg({ id: 'm3', from: 'codex', to: ['antigravity', 'claude-code'], kind: 'DECISION', text: 'x' }), msg({ id: 'm4', from: 'simul', to: ['codex'], kind: 'FIX_REQUEST', text: 'x' }), msg({ id: 'm5', from: 'user', to: ['codex'], kind: 'DIRECT_MESSAGE', text: 'x' }), msg({ id: 'm6', from: 'codex', to: ['user'], kind: 'DIRECT_MESSAGE', text: 'x' })]);
    const said = events.filter((e) => e.type === 'message').map((e) => { const x = entry(e, s); return [x.from, x.verb, x.to, x.after].join('|'); });
    assert.deepEqual(said, ['antigravity|asks|claude-code|', 'claude-code|answers|antigravity|', 'codex|decides for|all|', 'simul|asks|codex|for a fix', 'user|write to|codex|', 'codex|writes to|user|']);
    assert.equal(entry(events.find((e) => e.kind === 'ANSWER'), s).quote, 'Which fields?');
    assert.match(arrived(s.messages.m1, s), /in the middle of its work/);
    assert.match(arrived(s.messages.m3, s), /not read yet/i);
    assert.equal(arrived(s.messages.m6, s), '');
  });

  test('tests and reviews say exactly what happened, and never more', () => {
    const task = ['task', { id: 'T2', title: 'The page', owner: 'antigravity' }];
    const { s, events } = play([...TEAM, task, ['check', { task: 'T2', ok: true, command: 'node --test', summary: '7 tests passed.', commit: 'abc', ms: 900 }], ['check', { task: 'T2', ok: false, command: 'node --test', summary: '1 of 7 tests failed: x.', output: 'not ok', commit: 'abd', ms: 900 }],
      ['check', { task: null, skipped: true, command: 'node --test', why: 'there is no locked box on this computer', commit: 'abd' }], ['check', { task: 'T2', ok: false, early: true, summary: '1 failed', command: 'x', commit: 'q' }], ['check', { task: 'T2', ok: true, reused: true, summary: 'y', command: 'x', commit: 'q' }],
      ['review', { task: 'T2', by: 'codex', commit: 'abc', status: 'APPROVED', files: [{ path: 'a.js', version: 'v1', seen: true }], issues: [], checked: ['opened it'], notChecked: [] }], ['review', { task: 'T2', by: 'codex', commit: 'abc', status: 'CHANGES_REQUIRED', files: [], issues: [{ severity: 'major', file: 'a.js', line: 3, description: 'unsafe', recommendation: 'textContent' }], checked: [], notChecked: [] }],
      ['review', { task: 'T2', by: 'codex', commit: 'abc', status: 'VERIFICATION_FAILED', why: 'The review was not valid JSON.', files: [], issues: [], checked: [], notChecked: [] }], ['review', { task: 'T2', by: 'codex', commit: 'abc', status: 'REVIEW_TIMEOUT', why: 'No result after 1200 seconds.', files: [], issues: [], checked: [], notChecked: [] }], ['review', { task: 'T2', by: 'codex', commit: 'abd', status: 'APPROVED', carried: true, files: [], issues: [], checked: [], notChecked: [] }]]);
    const x = events.filter((e) => /check|review/.test(e.type)).map((e) => entry(e, s)).map((x) => x && `${x.tone}: ${x.title}`);
    assert.deepEqual(x, ['good: Tests of T2 The page: 7 tests passed.', 'bad: Tests of T2 The page: 1 of 7 tests failed: x.', 'wait: The whole project was not tested, because there is no locked box on this computer.',
      'wait: The tests of T2 The page cannot pass yet, because they need a part that is not finished.', null, 'good: approves T2 The page', 'bad: wants a change in T2 The page', 'wait: could not give a review of T2 The page that counts', 'wait: gave no review of T2 The page in time', null]);
    assert.match(text(entry(events.find((e) => e.status === 'CHANGES_REQUIRED'), s)), /a\.js:3.*unsafe.*textContent/);
  });

  test('a question that one agent answered is a conversation, not a part of the project', () => {
    const task = (more) => ['task', { id: 'T1', title: 'What is this?', owner: 'codex', needs: [], chat: [], ...more }], told = (list) => { const s = empty(), out = []; for (const [i, [type, data]] of list.entries()) { const e = { n: i + 1, at: i, type, ...data }; reduce(s, e); const x = entry(e, s); if (x) out.push(x.title || x.text); } return { out, s }; };
    const chat = [...TEAM.slice(0, 1), ['run', { id: 1, request: 'What is this?', mode: 'direct', budget: { turns: 20 } }], task(), ['task-state', { id: 'T1', state: 'RUNNING' }], ['merge', { task: 'T1', by: 'codex', ok: true, commit: 'c', files: [] }], ['message', { id: 'm1', from: 'codex', to: ['user'], kind: 'ANSWER', text: 'A list.' }], ['run-state', { state: 'done', text: 'A list.' }]];
    const { out, s } = told(chat);
    assert.deepEqual(out, ['What is this?', 'A list.'], 'the question and the answer, and nothing around them');
    assert.deepEqual(parts(s), []);
    const file = [{ path: 'a.js', status: 'new', add: 1, del: 0 }], built = told([...chat.slice(0, 4), ['commit', { task: 'T1', commit: 'c', base: 'b', files: file }], ['merge', { task: 'T1', by: 'codex', ok: true, commit: 'c', files: file }], ...chat.slice(5, 6), ['delivered', { files: ['a.js'], conflicts: [], commit: 'c' }], chat[6]]);
    assert.deepEqual(built.out.slice(1), ['T1 What is this? is part of the project now.', 'A list.', 'Codex has finished.']);
    assert.equal(parts(built.s).length, 1);
    assert.deepEqual([overview(s, 'codex', 0).duty, overview(s, 'codex', 0).checked, overview(built.s, 'codex', 0).duty], ['Talks with you', '', 'T1 What is this?']);
  });

  test('a message of several lines reads well in one line', () => {
    assert.equal(line('SQLite\n- fast\nTo Codex: one user is enough.\nBye'), 'SQLite. fast. To Codex: one user is enough. Bye');
    assert.equal(line('GET /tasks gives a list\n\n  POST /tasks:\n{ title }'), 'GET /tasks gives a list. POST /tasks: { title }');
    assert.equal(line('word '.repeat(50), 20).length, 20);
  });

  test('the phases of each way of working are shown in order, and the state of a task in plain words', () => {
    const { s } = play([...TEAM, ['phase', { name: 'proposals' }], ['phase', { name: 'plan', text: 'x' }]]);
    assert.deepEqual(phases(s.run).map((p) => `${p.title} ${p.at}`), ['Proposals past', 'Comparison past', 'Plan now', 'Build next', 'Final check next']);
    const small = play([...TEAM, ['phase', { name: 'proposals' }], ['way', { name: 'pair', why: 'small' }], ['phase', { name: 'build' }]]).s;
    assert.deepEqual(phases(small.run).map((p) => `${p.title} ${p.at}`), ['Proposals past', 'Build now']);
    reduce(small, { type: 'run-state', at: 2, state: 'done' });
    assert.ok(phases(small.run).every((p) => p.at === 'past'));
    assert.deepEqual([taskWord({ state: 'RUNNING' }), taskWord({ state: 'VERIFIED' }), taskWord({ state: 'VERIFIED', merged: 'x' }), taskWord({ state: 'CHANGES_REQUIRED' }), taskWord({ state: 'BLOCKED', needs: ['T1'] })], ['Being built', 'Approved', 'Finished', 'Needs a change', 'Waits for T1']);
    // When nobody works any more, a task is not "being built", whatever its last state was.
    assert.deepEqual([{ state: 'RUNNING' }, { state: 'BLOCKED', needs: ['T1'] }, { state: 'VERIFIED', merged: 'x' }, { state: 'CANCELLED' }].map((t) => taskWord(t, true)), ['Not finished yet', 'Not finished yet', 'Finished', 'Cancelled']);
  });

  test('the panel of an agent says how its task is checked, in one short line', () => {
    const task = (id, owner, more) => ['task', { id, title: 'x', owner, needs: [], ...more }], line = (s, id) => overview(s, id, 0).checked;
    const { s } = play([...TEAM, task('T1', 'codex'), task('T3', 'antigravity', { needs: ['T1'], state: 'BLOCKED' }), ['task-state', { id: 'T3', state: 'BLOCKED' }], ['commit', { task: 'T1', commit: 'c1', base: 'b', files: [] }], ['check', { task: 'T1', ok: true, commit: 'c1', summary: '7 tests passed.' }],
      ['review', { task: 'T1', by: 'antigravity', commit: 'c1', status: 'APPROVED', files: [], issues: [], checked: [], notChecked: [] }], ['task-state', { id: 'T1', state: 'VERIFIED' }]]);
    assert.deepEqual([line(s, 'codex'), line(s, 'antigravity')], ['T1: approved by Antigravity, 7 tests passed', 'T3: waits for T1']);
  });

  test('a task has come as far as its last finished step: built, tested, reviewed, part of the project', () => {
    assert.deepEqual([{ state: 'BLOCKED' }, { state: 'RUNNING' }, { state: 'VERIFYING' }, { state: 'REVIEWING' }, { state: 'CHANGES_REQUIRED' }, { state: 'VERIFIED' }, { state: 'VERIFIED', merged: 'x' }].map(progress), [0, 0, 1, 2, 0, 3, 4]);
  });

  test('what an agent does right now comes from its last real step', () => {
    const d = (now, what = 'building', task = 'T1') => doing({ now, what, task }, { tasks: { T1: { id: 'T1', title: 'Server' } } });
    assert.deepEqual([d({ kind: 'edit', title: 'a.js' }), d({ kind: 'command', title: 'npm test' }), d({ kind: 'read', title: 'b.js' }), d({ kind: 'search', title: 'cats' }), d(null), d(null, 'answering Codex', null)].map((x) => [x.text, x.sign]),
      [['Writing a.js', 'edit'], ['Running npm test', 'command'], ['Reading b.js', 'read'], ['Searching: cats', 'search'], ['Building T1 Server', 'think'], ['Answering Codex', 'think']]);
  });

  test('a list of changes becomes files with numbered lines', () => {
    const [a, b] = parseDiff('diff --git a/x.js b/x.js\nindex 1..2 100644\n--- a/x.js\n+++ b/x.js\n@@ -1,3 +1,3 @@ top\n one\n-two\n+TWO\n three\ndiff --git a/n b.txt b/n b.txt\nnew file mode 100644\nindex 0..1\n--- /dev/null\n+++ b/n b.txt\n@@ -0,0 +1 @@\n+hello\n\\ No newline at end of file\n');
    assert.deepEqual([a.path, a.add, a.del, b.path, b.add], ['x.js', 1, 1, 'n b.txt', 1]);
    assert.deepEqual(a.lines, [{ kind: 'at', text: 'top' }, { kind: '', a: 1, b: 1, text: 'one' }, { kind: 'del', a: 2, text: 'two' }, { kind: 'add', b: 2, text: 'TWO' }, { kind: '', a: 3, b: 3, text: 'three' }]);
    assert.deepEqual(b.lines.at(-1), { kind: 'note', text: 'No newline at end of file' });
  });

  test('tasks are laid out by what they wait for', () => {
    const t = (id, needs = [], uses = [], provides = []) => ({ id, needs, uses, provides });
    const g = waves(Object.fromEntries([t('T1', [], [], ['api']), t('T2', [], ['api']), t('T3', ['T1', 'T2']), t('T4', ['T4'])].map((x) => [x.id, x])));
    assert.deepEqual(g.columns, [['T1', 'T2', 'T4'], ['T3']]);
    assert.deepEqual(g.edges, [{ from: 'T1', to: 'T2', kind: 'uses', name: 'api' }, { from: 'T1', to: 'T3', kind: 'needs' }, { from: 'T2', to: 'T3', kind: 'needs' }]);
  });

  test('time at which several agents worked at once is counted from real turns', () => {
    const h = (agent, from, to, seat = 'work') => ({ agent, seat, from, to });
    assert.deepEqual(busyTogether([h('a', 0, 10), h('b', 5, 15), h('a', 8, 12, 'desk'), h('c', 9, 0)], 15), { any: 15, two: 10, all: 3 });
  });
});

describe('what was checked and what was said', () => {
  const file = (path, version, seen = true) => ({ path, version, seen }), review = (task, commit, by, status, files, more = {}) => ['review', { task, commit, by, status, files, issues: [], checked: [], notChecked: [], ...more }];
  const commit = (task, id, ...files) => ['commit', { task, commit: id, base: 'b', files: files.map((path) => ({ path, status: 'new', add: 1, del: 0 })) }];

  test('for every changed file it is known who read exactly this version, and what is still open', () => {
    const { s } = play([...TEAM, ['task', { id: 'T1', title: 'Server', owner: 'claude-code' }], ['task', { id: 'T2', title: 'Page', owner: 'antigravity' }], ['task', { id: 'T3', title: 'More', owner: 'codex' }],
      commit('T1', 'c1', 'server.mjs', 'store.mjs'), review('T1', 'c1', 'codex', 'APPROVED', [file('server.mjs', 'v1'), file('store.mjs', 'v2', false)]),
      commit('T2', 'c2', 'page.js'), review('T2', 'c2', 'codex', 'CHANGES_REQUIRED', [file('page.js', 'v3')], { issues: [{ file: 'page.js', severity: 'major', description: 'unsafe' }] }),
      review('T2', 'c2', 'claude-code', 'VERIFICATION_FAILED', [file('page.js', 'v3', false)]), commit('T3', 'c3', 'late.js')]);
    const row = (path) => { const { by, state, version, open, task } = coverage(s).find((r) => r.path === path); return [task, version, state, by.join(), open]; };
    assert.deepEqual([row('server.mjs'), row('store.mjs'), row('page.js'), row('late.js')], [['T1', 'v1', 'approved', 'codex', 0], ['T1', 'v2', 'unread', '', 0], ['T2', 'v3', 'changes', 'codex', 1], ['T3', '', 'unread', '', 0]]);
    // A new version of a file has not been read by anybody, whatever was said about the old one.
    for (const [type, data] of [commit('T1', 'c4', 'server.mjs', 'store.mjs')]) reduce(s, { type, at: 1, ...data });
    assert.deepEqual(row('server.mjs'), ['T1', '', 'unread', '', 0]);
    // An approval that goes along with a version whose content is the same still counts.
    for (const [type, data] of [review('T1', 'c4', 'codex', 'APPROVED', [file('server.mjs', 'v1'), file('store.mjs', 'v2')], { carried: true })]) reduce(s, { type, at: 1, ...data });
    assert.deepEqual(row('server.mjs'), ['T1', 'v1', 'approved', 'codex', 0]);
  });

  test('a file that two tasks changed counts with its last version', () => {
    const { s } = play([...TEAM, ['task', { id: 'T1', title: 'a', owner: 'codex' }], ['task', { id: 'T2', title: 'b', owner: 'antigravity' }], commit('T2', 'c1', 'x.js'), review('T2', 'c1', 'codex', 'APPROVED', [file('x.js', 'v1')]), commit('T1', 'c2', 'x.js')]);
    assert.deepEqual(coverage(s).map((r) => [r.path, r.task, r.state]), [['x.js', 'T1', 'unread']]);
  });

  test('messages are counted by who wrote to whom, and by how they really arrived', () => {
    const msg = (id, from, to) => ['message', { id, from, to, kind: 'QUESTION', text: 'x' }];
    const { s } = play([...TEAM, msg('m1', 'codex', ['antigravity']), ['delivery', { id: 'm1', agent: 'antigravity', state: 'delivered', how: 'live' }], msg('m2', 'codex', ['antigravity', 'claude-code']), ['delivery', { id: 'm2', agent: 'antigravity', state: 'delivered', how: 'tool' }], msg('m3', 'simul', ['codex']), msg('m4', 'claude-code', ['user'])]);
    const t = traffic(s);
    assert.deepEqual(t.ways, { live: 1, tool: 1, turn: 0, waiting: 1 });
    assert.deepEqual([t.pairs['codex antigravity'], t.pairs['codex claude-code'], t.pairs['antigravity codex'], t.sent.codex, t.got.antigravity], [2, 1, undefined, 2, 2]);
  });

  test('files become folders, with folders first', () => {
    assert.deepEqual(tree(['b.js', 'public/css/a.css', 'public/index.html', 'a.js']), [{ name: 'public', path: 'public', kids: [{ name: 'css', path: 'public/css', kids: [{ name: 'a.css', path: 'public/css/a.css' }] }, { name: 'index.html', path: 'public/index.html' }] }, { name: 'a.js', path: 'a.js' }, { name: 'b.js', path: 'b.js' }]);
  });
});

describe('nothing is called more certain than it is', () => {
  test('a finished run is only shown as good when it is verified', () => {
    const end = (more, files = [{ path: 'a' }]) => { const { s, events } = play([...TEAM, ['merge', { ok: true, by: 'codex', commit: 'c', files }], ['run-state', { state: 'done', text: 'Done.', ...more }]]); return [entry(events.at(-1), s), ending(s)]; };
    const [sure, one] = end({ proof: 'verified', open: [] }), [open, two] = end({ proof: 'finished', open: ['No tests ran.'] }), [old] = end({}), [none] = end({ proof: '' }, []);
    assert.deepEqual([sure.tone, one.tone, open.tone, two.tone, old.tone, none.tone], ['good', 'good', 'wait', 'wait', 'wait', 'good']);
    assert.match(sure.title, /^The team has finished\. Everything is verified\.$/);
    assert.match(open.title, /^The team has finished\. Not everything is verified\.$/);
    assert.deepEqual([open.open, old.title], [['No tests ran.'], 'The team has finished.']);
  });

  const s = { agents: { codex: { title: 'Codex' }, antigravity: { title: 'Antigravity' } } }, t = (state, more = {}) => ({ state: 'VERIFIED', commit: 'a', verdict: { commit: 'a', state, full: state === 'APPROVED', ok: true, need: 1, by: ['codex'], lacks: [], missed: [], text: state === 'APPROVED' ? '' : 'Why.', ...more } });

  test('only a complete review is shown as one', () => {
    assert.deepEqual(verdict(t('APPROVED'), s), { word: 'Fully reviewed', full: true, tone: 'good', text: '1 approval, from Codex. One was asked for.' });
    const rest = ['APPROVED_WITH_EXCEPTIONS', 'PARTIALLY_VERIFIED', 'SELF_REVIEWED', 'CHANGES_REQUIRED', 'VERIFICATION_FAILED'].map((x) => verdict(t(x), s));
    assert.deepEqual(rest.map((v) => [v.full, v.tone]), [[false, 'wait'], [false, 'wait'], [false, 'wait'], [false, 'bad'], [false, 'bad']]);
    assert.equal(new Set(rest.map((v) => v.word)).size, 5);
    assert.notEqual(verdict(t('APPROVED', { full: false }), s).word, 'Fully reviewed');
  });

  test('a verdict about an older version is not one about this version', () => {
    assert.equal(verdict({ ...t('APPROVED'), commit: 'b' }, s), null);
    assert.equal(verdict({ state: 'RUNNING' }, s), null);
  });

  test('a part that got in without all reviews looks different from one that has them', () => {
    assert.deepEqual([taskTone({ ...t('APPROVED'), merged: 'x' }), taskTone({ ...t('SELF_REVIEWED'), merged: 'x' })], ['good', 'lacks']);
    assert.notEqual(taskWord(t('SELF_REVIEWED')), 'Approved');
  });

  test('a model that is only set is never shown as the one that answered', () => {
    assert.match(answeredBy({ id: 'gemini-x', from: 'setting' }), /^Not known.*set to gemini-x/);
    assert.match(answeredBy({ id: 'gemini-x' }), /^Not known/);
    assert.equal(answeredBy({ id: 'gpt-b', from: 'program', set: 'gpt-a' }), 'gpt-b, as the program says. It was set to gpt-a');
    assert.equal(answeredBy({ id: 'opus', from: 'answer' }), 'opus, named in the answer itself');
    assert.match(answeredBy({ id: 'gemini-x', from: 'call' }), /^Not known.*called gemini-x/, 'the name of the call is no name of an answer');
    assert.equal(answeredBy(null), '');
    assert.deepEqual(abilities({ cancel: true, usage: false }), { can: 'be stopped', not: 'say what is left of its plan' });
  });
});

describe('the story of a whole practice run', () => {
  let all, s;
  before(async () => {
    const home = folder('story'), hub = await Hub.open({ home, userHome: home, folders: false, platform: 'linux', pace: 0.02 });
    const id = await hub.start({ practice: true }), team = await hub.team(id);
    await team.finished;
    all = [...team.store.events()];
    s = structuredClone(team.state);
    await hub.close();
  });

  test('tells the steps in the order in which they happened, with the questions, the mistake and the result', () => {
    const now = empty(), told = [];
    for (const e of all) { reduce(now, e); const x = entry(e, now); if (x) told.push(x); }
    const at = (re) => { const i = told.findIndex((x) => re.test(`${x.from} ${x.verb || ''} ${x.to || ''} ${x.title || ''} ${x.text || ''}`)); assert.ok(i >= 0, `${re} is not in the story`); return i; };
    const order = [at(/^user .*Create a task management/), at(/^antigravity .*proposes/), at(/ supports /), at(/^claude-code .*plan/), at(/starts T/), at(/^antigravity asks claude-code/), at(/shares .*tasks API/), at(/wants a change in T2/), at(/T2 .* is part of the project now/), at(/^simul .*The team has finished/)];
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.ok(told.length < all.length / 3, 'only what matters');
    assert.ok(told.every((x) => x.kind && (x.title || x.text)), text(told.find((x) => !x.title && !x.text)));
    assert.ok(!told.some((x) => /undefined|\[object|NaN/.test(text(x))), text(told.find((x) => /undefined|\[object|NaN/.test(text(x)))));
  });

  test('gives each agent a panel with everything about it', () => {
    const p = overview(s, 'antigravity', Date.now());
    assert.equal(p.title, 'Antigravity');
    assert.match(p.duty, /T2 The page/);
    assert.ok(p.in.text && p.out.text);
    assert.match(p.checked, /approved|tests/i);
    assert.ok(p.files.includes('public/app.js'));
  });

  test('shows the work of one agent step by step', () => {
    const mine = deeds(all, 'codex', s);
    assert.ok(mine.some((d) => d.kind === 'turn' && /T3/.test(d.title)));
    assert.ok(mine.some((d) => d.kind === 'action' && d.sign === 'command'));
    assert.ok(!mine.some((d) => d.kind === 'action' && d.status === 'started' && mine.some((o) => o !== d && o.id === d.id)), 'each step once');
    assert.ok(!mine.some((d) => /undefined|NaN/.test(text(d))));
    assert.ok(mine.some((d) => d.kind === 'say' && d.data), 'an answer that only simul ai reads is marked');
    assert.ok(mine.some((d) => d.kind === 'say' && !d.data), 'and what it says in words is not');
  });
});

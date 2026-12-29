// What a run used, by agent and by kind of work, and two runs beside each other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spending } from '../trial/spending.mjs';
import { asTable, compare } from '../trial/compare.mjs';

const events = (list) => list.map(([at, type, more], i) => ({ n: i + 1, at: at * 1000, type, ...more }));
const turn = (from, to, agent, what, usage = {}, more = {}) => [[from, 'turn', { agent, seat: 'work', what, task: 'T1', ...more }], [to, 'turn-end', { agent, seat: 'work', task: 'T1', status: more.status || 'done', ms: (to - from) * 1000, usage, ...(more.untold ? { untold: true } : {}) }]];
const RUN = (...more) => events([[0, 'team', { agents: ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: id })) }], [0, 'run', { id: 1, request: 'x', mode: 'trio', budget: { tokens: 100000, turns: 15, shares: { building: 50 } } }], ...more]);

test('fresh text, text from the cache and answers stay apart, and an agent that did not tell something does not get a zero', () => {
  const s = spending(RUN(...turn(1, 5, 'claude-code', 'writing the plan', { input: 900, cached: 5000, output: 100, written: 800, total: 6000 }, { expects: 1500, known: 'table' }), ...turn(5, 9, 'codex', 'building T1', { input: 2000, cached: 0, output: 500, thought: 200, total: 2500 }), ...turn(5, 9, 'antigravity', 'building T1', {}, { status: 'stopped' })));
  assert.deepEqual([s.used, s.cached, s.total, s.cut], [3500, 5000, 8500, 1]);
  assert.deepEqual([s.agents['claude-code'].written, s.agents['claude-code'].thought], [800, null]);
  assert.deepEqual([s.agents.codex.written, s.agents.codex.thought], [null, 200]);
  assert.deepEqual([s.agents.antigravity.silent, s.agents.antigravity.cut, s.agents.antigravity.fresh], [1, 1, 0]);
  assert.deepEqual([s.phases.planning.tokens, s.phases.building.tokens, s.phases.building.share, s.phases.building.turns], [1000, 2500, 50, 2]);
  assert.deepEqual(s.turns.map((t) => [t.expected, t.used]), [[1500, 1000], [null, 2500], [null, null]]);
});

test('thinking that an older version counted twice is taken out, by the sum that the program told itself', () => {
  const s = spending(RUN(...turn(1, 5, 'antigravity', 'building T1', { input: 100, cached: 50, output: 80, total: 200 })));
  assert.deepEqual([s.agents.antigravity.output, s.used], [50, 150]);
});

test('the same file asked for twice is counted, and a file that another agent has as well is not', () => {
  const ask = (at, id, from, to, path) => [at, 'message', { id, from, to: [to], kind: 'FILE_REQUEST', text: `${path} (version ${id})`, task: null, reply_to: null }];
  assert.deepEqual(spending(RUN(ask(1, 'm1', 'codex', 'claude-code', 'server.js'), ask(2, 'm2', 'codex', 'claude-code', 'server.js'), ask(3, 'm3', 'antigravity', 'claude-code', 'server.js'))).requests, { all: 3, again: 1 });
});

test('two runs stand beside each other with the difference, and a rehearsal never beside a live run', () => {
  const one = { result: { kind: 'live', state: 'incomplete', accepted: null }, events: RUN(...turn(1, 5, 'codex', 'building T1', { input: 4000, output: 0, total: 4000 }), [6, 'run-state', { state: 'incomplete' }]) };
  const two = { result: { kind: 'live', state: 'done', accepted: { met: 15, of: 15 } }, events: RUN(...turn(1, 3, 'codex', 'building T1', { input: 3000, output: 0, total: 3000 }), [4, 'run-state', { state: 'done' }]) };
  const row = (what) => { const r = compare(one, two).find((x) => x.what === what); return [r.a, r.b, r.diff]; };
  assert.deepEqual(row('Tokens that count for the limit'), [4000, 3000, '-25%']);
  assert.deepEqual(row('Finished'), [false, true, '']);
  assert.deepEqual(row('Points of the finished app met'), [null, 15, ''], 'what was not tried out has no number');
  assert.match(asTable(compare(one, two)), /\| Points of the finished app met \| not known \| 15 \|/);
  assert.throws(() => compare(one, { ...two, result: { ...two.result, kind: 'simulated' } }), /cannot be compared/);
});

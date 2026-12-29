// Where the text of a team comes from. The numbers have to be those of the text that was really sent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as prompts from '../team/prompts.mjs';
import { as, Lines, open, overhead, stageOf } from '../team/ledger.mjs';

const sum = (parts) => Object.values(parts).reduce((a, b) => a + b, 0);

test('a marked text comes out clean, and every character of it is counted once', () => {
  const { text, parts } = open(`# Task\n${as('task', `Build it.${as('files', 'a.js')}`)}\nEnd.${as('messages', '')}`);
  assert.equal(text, '# Task\nBuild it.a.js\nEnd.');
  assert.deepEqual(parts, { instructions: 12, task: 9, files: 4 });
  const odd = 'marks \uE000 of others \uE001 stay as they are';
  assert.equal(open(as('request', odd)).text, odd);
});

test('a line that a conversation had before is a repetition, in another conversation it is not', () => {
  const a = new Lines(), long = 'The interface is settled: GET /api/tasks gives a list of all tasks.';
  assert.equal(a.again(`${long}\nshort`), 0);
  assert.equal(a.again(`Again:\n  ${long}\nshort`), long.length);
  assert.equal(new Lines().again(long), 0);
});

test('every prompt tells what it is made of', () => {
  const t = { id: 'T1', title: 'Server', goal: 'A server.', done_when: ['It runs.'], files: ['server.mjs'] }, files = [{ path: 'server.mjs', version: 'abc', status: 'new', add: 3, del: 0 }];
  const all = {
    task: prompts.task({ t, request: 'An app', summary: 'A plan', tasks: [], memory: '- Decided: x', news: '[m1] hello' }),
    review: prompts.review({ t, author: 'Codex', commit: 'a'.repeat(40), files, diff: '+ a line', check: { command: 'npm test', ok: true, summary: '3 passed' }, memory: '- Decided: x', said: 'Done.' }),
    vote: prompts.vote({ others: [{ title: 'Codex', data: { approach: 'simple' } }] }), propose: prompts.propose({ request: 'An app', files: 'It is empty.' }),
  };
  const kinds = Object.fromEntries(Object.entries(all).map(([k, p]) => { const o = open(p); assert.equal(sum(o.parts), o.text.length); assert.doesNotMatch(o.text, /[\uE000-\uE002]/); return [k, Object.keys(o.parts).sort()]; }));
  assert.deepEqual(kinds.task, ['instructions', 'messages', 'plan', 'request', 'settled', 'task']);
  assert.deepEqual(kinds.review, ['changes', 'files', 'format', 'instructions', 'messages', 'settled', 'task', 'tests']);
  assert.deepEqual(kinds.vote, ['format', 'instructions', 'proposals']);
  assert.deepEqual(kinds.propose, ['format', 'instructions', 'project', 'request']);
});

test('the text of a run is told by stage, by kind and by agent', () => {
  const turn = (agent, seat, what, parts, repeated = 0) => [{ type: 'turn', agent, seat, what }, { type: 'turn-end', agent, seat, status: 'done', sent: sum(parts) - (parts.tools || 0), parts, repeated }];
  const o = overhead([{ type: 'run' }, ...turn('codex', 'desk', 'old', { rules: 1000 }), { type: 'run' }, ...turn('codex', 'desk', 'making a proposal', { rules: 100, format: 50, tools: 70 }), ...turn('codex', 'desk', 'reviewing T1', { changes: 200, format: 50 }, 50)]);
  assert.deepEqual([o.turns, o.sent, o.repeated, o.tools, o.known], [2, 400, 50, 70, true]);
  assert.deepEqual(o.stages.review, { turns: 1, sent: 250, repeated: 50, tools: 0, kinds: { changes: 200, format: 50 } });
  assert.equal(o.kinds.format, 100);
  assert.equal(o.agents.codex.sent, 400);
  assert.equal(overhead([{ type: 'run' }, { type: 'turn' }, { type: 'turn-end', sent: 5 }]).known, false, 'runs of older versions did not write this down');
  assert.deepEqual(['fixing', 'answering Codex', 'thinking about T1', 'bringing it together'].map(stageOf), ['correction', 'answering', 'discussion', 'building']);
});

test('an agent whose sandbox lets nothing reach a server of the project is told so before it tries', () => {
  const me = (servers) => ({ id: 'antigravity', family: 'antigravity', title: 'Antigravity', getCapabilities: () => ({ servers }) }), text = (servers) => prompts.brief({ me: me(servers), team: [me(servers)] });
  assert.match(text(false), /Nothing can connect to a server that you start here/);
  for (const servers of [true, undefined]) assert.doesNotMatch(text(servers), /Nothing can connect/);
});

test('an agent that can start a server is told to keep away from the other programs on this computer', () => {
  const me = (servers) => ({ id: 'codex', family: 'codex', title: 'Codex', getCapabilities: () => ({ servers }) }), text = (servers) => prompts.brief({ me: me(servers), team: [me(servers)] });
  for (const servers of [true, undefined]) assert.match(text(servers), /port 0.*only after your own server said that it listens/s);
  assert.doesNotMatch(text(false), /port 0/, 'it cannot start one');
});

// The acceptance example of the person who asked for simul ai, played by practice agents: "Create a task management web
// application with a frontend, backend, persistent storage and automated tests." Scripts play the developers, so this
// proves what simul ai does, not what an AI can do. The files, messages, merges, tests and mistakes are real.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { openBox } from '../box/box.mjs';
import { play, REQUEST } from '../example/team.mjs';
import { Checks } from '../team/checks.mjs';
import { go, room } from './fakes/team.mjs';

const box = await openBox(), checks = new Checks({ box });
const each = { antigravity: play, 'claude-code': play, codex: play };

test('three developers build the task manager together, and what they say to each other decides what they write', { skip: box.ok ? false : box.why }, async (t) => {
  const r = await room(t, each, { checks });
  const s = await go(r, REQUEST, 'team');
  assert.equal(s.run.state, 'done', s.run.text);
  const said = Object.values(s.messages), at = (f) => said.findIndex(f), turn = (a, k) => r.turns.find((x) => x.agent === a && k.test(x.kind));

  // Responsibilities, and all three at work at the same time.
  assert.deepEqual(['T1', 'T2', 'T3'].map((id) => s.tasks[id].owner), ['claude-code', 'antigravity', 'codex']);
  const [server, page, tests] = [turn('claude-code', /^Task T1/), turn('antigravity', /^Task T2/), turn('codex', /^Task T3/)];
  assert.ok(Math.max(server.from, page.from, tests.from) < Math.min(server.to, page.to, tests.to), 'they overlap');

  // Antigravity asks for the contract, Claude Code answers, Codex gets it as well.
  const asked = at((m) => m.type === 'QUESTION' && m.from === 'antigravity' && m.to.includes('claude-code')), answer = at((m) => m.type === 'ANSWER' && m.from === 'claude-code' && m.to.includes('antigravity'));
  assert.ok(asked >= 0 && answer > asked);
  assert.ok(said.some((m) => m.type === 'INTERFACE' && m.to.includes('codex') && m.delivery.codex.state === 'delivered'));
  assert.match(await r.out('public/app.js'), /fetch\('\/api\/tasks'/);
  assert.match(await r.out('tests/api.test.mjs'), /'POST', '\/api\/tasks'/);

  // The tests really ran and found the mistake, the one who made it got it, and it is gone.
  assert.ok(s.checks.some((c) => !c.ok && !c.skipped && /without a title is refused/.test(c.summary)), JSON.stringify(s.checks.map((c) => c.summary || c.why)));
  assert.ok(said.some((m) => m.type === 'BUG_REPORT' && m.from === 'codex' && m.to.includes('claude-code')));
  assert.ok(Object.values(s.tasks).some((x) => x.fixes === 'T1' && x.owner === 'claude-code' && x.merged));
  assert.equal(s.checks.at(-1).summary, '7 tests passed.');

  // A review found something that the tests did not, and the author changed it.
  const bad = s.reviews.find((x) => x.task === 'T2' && x.status === 'CHANGES_REQUIRED');
  assert.ok(bad && bad.by !== 'antigravity' && /as HTML/.test(bad.issues[0].description));
  assert.doesNotMatch(await r.out('public/app.js'), /innerHTML/);

  // What the user gets works on its own.
  assert.deepEqual(s.delivered.conflicts, []);
  const last = await checks.run(r.project);
  assert.deepEqual([last.ok, last.command, last.summary], [true, 'npm test', '7 tests passed.']);
  assert.equal(path.isAbsolute(r.project), true);
});

test('with other names in the contract the other parts are written with these names', async () => {
  const { names } = await import('../example/team.mjs'), { frontend, tests } = await import('../example/app.mjs');
  const n = names('GET /v2/items gives 200 and [{ id, title, finished }]');
  assert.match(frontend['public/app.js'](n), /fetch\('\/v2\/items'[\s\S]*task\.finished/);
  assert.match(tests['tests/api.test.mjs'](n), /'\/v2\/items', \{ title: 'Buy milk' \}[\s\S]*finished: false/);
});

test('a question that comes at the very end of the work gets the same answer', async () => {
  const { part } = await import('../example/team.mjs'), { open } = await import('../team/prompts.mjs');
  const p = part('claude-code', open('[m4 · question from Antigravity · task T2]\nWhich calls does the tasks API have?\n(They need an answer. Give it with the simul tool answer_message, id "m4".)'), { simul: (tool, args) => ({ tool, args }), pause: () => ({}) });
  const steps = [...p].flat().filter((x) => x.tool);
  assert.deepEqual(steps.map((x) => [x.tool, x.args.id || x.args.name]), [['share_interface', 'tasks API'], ['answer_message', 'm4']]);
});

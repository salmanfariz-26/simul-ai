// What a run may use: how it is divided, what happens step by step, and what is left when it is not enough. The
// developers are scripts that say how many tokens they used.
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fromAntigravity, fromClaude, fromCodex, plus } from '../agents/usage.mjs';
import { asked, BUDGET, phaseOf } from '../team/budget.mjs';
import { History, summary } from '../team/history.mjs';
import { go, json, PLAN, room, until, versions, wait } from './fakes/team.mjs';

const tell = (s, input, output = 0) => { s.session.turn.usage = { input, cached: 5 * input, output, total: 6 * input + output }; s.session.tell({ type: 'usage', turn: { ...s.session.turn.usage } }); };
// Every agent needs so many tokens for each kind of turn.
const costs = (cost, more = async () => undefined) => { const f = async (s, kind, here) => { const n = Object.entries(cost).find(([k]) => new RegExp(`^${k}`).test(kind))?.[1] || 0; if (n) tell(s, n); return more(s, kind, here); }; return { antigravity: f, 'claude-code': f, codex: f }; };
const guess = { planning: 1000, building: 3000, talking: 500, reviewing: 1000, joining: 1000, final: 1000, 'claude-code': {}, codex: {}, antigravity: {} };
const REQUEST = 'Build a task manager with a server, a page and tests.';
const REAL = { Plan: 1000, Task: 3000, Review: 1000, 'Final check': 1000 };
const start = async (r, tokens, mode = 'trio') => { await r.team.start({ request: REQUEST, mode, budget: { tokens } }); };
const rest = (r) => until(() => r.state().run.state !== 'running');

describe("the budget of a run", { concurrency: 2 }, () => {

// ---- how the programs count ----

test('the numbers of each program come into one form, and nothing counts twice', () => {
  assert.deepEqual(fromAntigravity({ inputTokens: 1000, cachedReadTokens: 20, cachedWriteTokens: 0, outputTokens: 503, thoughtTokens: 500, totalTokens: 1523 }), { input: 1000, cached: 20, output: 503, total: 1523, written: 0, thought: 500 });
  assert.deepEqual(fromClaude({ input_tokens: 1000, cache_read_input_tokens: 20, cache_creation_input_tokens: 10, output_tokens: 503 }), { input: 1010, cached: 20, output: 503, total: 1533, written: 10 }, 'thinking stays unknown when nobody told it');
  const before = { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 70, reasoningOutputTokens: 7, cacheWriteInputTokens: 0, totalTokens: 5070 };
  assert.deepEqual(fromCodex({ inputTokens: 6020, cachedInputTokens: 4020, outputTokens: 573, reasoningOutputTokens: 507, cacheWriteInputTokens: 0, totalTokens: 6593 }, before), { input: 1000, cached: 20, output: 503, total: 1523, written: 0, thought: 500 });
  assert.equal(fromAntigravity({ inputTokens: 10, outputTokens: 5, totalTokens: 18 }).differs, 3, 'a sum that does not fit is told');
  assert.deepEqual(plus({ input: 1, cached: 2, output: 3, total: 6 }, { input: 1, cached: 2, output: 3, total: 6, thought: 1 }), { input: 2, cached: 4, output: 6, total: 12, thought: 1 });
});

test('every turn belongs to one kind of work', () => {
  assert.deepEqual(['writing the plan', 'building', 'fixing', 'answering Codex', 'reviewing T1', 'solving a conflict', 'checking the whole project', 'something else'].map(phaseOf), ['planning', 'building', 'building', 'talking', 'reviewing', 'joining', 'final', 'talking']);
});

test('the user can divide the budget in another way, and a wrong division is refused with its reason', () => {
  const { shares, steps } = BUDGET;
  assert.deepEqual([asked(undefined), asked({})], [{}, {}]);
  assert.deepEqual(asked({ shares: { ...shares, building: '40', reviewing: 27 }, steps: { save: 60 } }), { shares: { ...shares, building: 40, reviewing: 27 }, steps: { ...steps, save: 60 } });
  assert.throws(() => asked({ shares: { building: 60 } }), /add up to 100.*115/);
  assert.throws(() => asked({ shares: { building: -5, reviewing: 72 } }), /between 0 and 100/);
  assert.throws(() => asked({ steps: { save: 90 } }), /rise/);
  assert.throws(() => asked({ steps: { look: 0 } }), /between 1 and 100/);
});

// ---- the limit ----

test('a budget that is large enough changes nothing: all parts at the same time, every review, the last check', async (t) => {
  const r = await room(t, costs(REAL, async (s, kind, here) => { if (/^Task/.test(kind)) for (const id of ['T1', 'T2', 'T3']) await here.begun(new RegExp(`^Task ${id}`)); return undefined; }), { settings: { budget: { guess } } });
  await start(r, 40000);
  await r.team.finished;
  const { run, tasks } = r.state();
  assert.equal(run.state, 'done', run.text);
  assert.ok(Object.values(tasks).every((x) => x.merged && x.verdict?.ok));
  assert.equal(run.fresh, 14000);
  assert.equal(run.saved, undefined);
});

test('a part only begins when its review and the last check fit too, so finished parts are never left lying', async (t) => {
  const r = await room(t, costs(REAL), { settings: { budget: { guess } } });
  await start(r, 11500);
  await rest(r);
  const { run, tasks } = r.state(), merged = Object.values(tasks).filter((x) => x.merged);
  assert.deepEqual([run.state, run.why, run.over], ['paused', 'budget', 'tokens'], run.text);
  assert.ok(run.fresh <= 11500, `${run.fresh}: it stayed within the limit`);
  assert.equal(merged.length, 2, JSON.stringify(Object.values(tasks).map((x) => [x.id, x.state])));
  assert.ok(Object.values(tasks).filter((x) => !x.merged).every((x) => !x.began), 'nothing was begun that could not be finished');
  assert.match(run.text, /T\d .*could be begun, but not finished: building it takes about 3,000.*Allow more to go on/);
  await r.team.allow({ tokens: 20000 });
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
});

test('a part that has to wait for the budget stays with its own developer, and does not go to somebody whose turns are cheaper', async (t) => {
  const r = await room(t, costs(REAL), { settings: { budget: { guess: { ...guess, antigravity: { building: 11200 }, codex: { building: 2000 } } } } });
  await start(r, 23000);
  await r.team.finished;
  const { run, tasks } = r.state();
  assert.equal(run.state, 'done', run.text);
  assert.deepEqual(Object.values(tasks).map((x) => [x.id, x.owner]), [['T1', 'claude-code'], ['T2', 'antigravity'], ['T3', 'codex']]);
});

test('what runs counts with what it is likely to need, before its program tells anything', async (t) => {
  let seen;
  const r = await room(t, costs({}, async (s, kind, here) => {
    if (!/^Task/.test(kind)) return undefined;
    await here.begun(/^Task T3/);
    if (/T1/.test(kind)) { const { budget } = here.team; seen = [here.team.spent(), budget.committed]; tell(s, 4000); await until(() => here.team.spent() === 4000); seen.push(budget.committed); } else await until(() => seen?.length === 3);
    return undefined;
  }), { settings: { budget: { guess } } });
  await start(r, 100000);
  await r.team.finished;
  assert.deepEqual(seen, [0, 9000, 10000], 'and when it needs more than expected, that counts');
});

test('the limit in turns keeps turns for reviews and for the last check too', async (t) => {
  const r = await room(t, {}, { settings: { turns: 5 } });
  await r.team.start({ request: REQUEST, mode: 'trio' });
  await rest(r);
  const { run, tasks } = r.state();
  assert.deepEqual([run.why, run.over, run.turns], ['budget', 'turns', 3], run.text);
  assert.equal(Object.values(tasks).filter((x) => x.merged).length, 1);
});

test('after the first turns an estimate comes from what was really needed, first in this run and then in earlier ones', async (t) => {
  const history = new History('');
  history.list = [{ way: 'trio', time: {}, spent: { 'codex building': [900, 1100, 5000] } }];
  const r = await room(t, costs(REAL), { history, settings: { budget: { guess } } });
  await start(r, 100000);
  assert.deepEqual(r.team.budget.guess('building', 'codex'), { tokens: 1100, from: 'before', n: 3 });
  assert.deepEqual(r.team.budget.guess('building', 'claude-code'), { tokens: 3000, from: 'table', n: 0 });
  await r.team.finished;
  assert.deepEqual(r.team.budget.guess('building', 'codex'), { tokens: 3000, from: 'run', n: 1 });
  assert.deepEqual(summary(r.team.store.events()).spent['codex building'], [3000]);
});

// ---- step by step ----

test('from 70 percent on optional turns are left out, and reviews are not', async (t) => {
  const plan = { ...PLAN, tasks: PLAN.tasks.map((x) => ({ ...x, open: 'Which colour?' })) }, r = await room(t, costs(REAL), { plan, settings: { budget: { guess, steps: { look: 1, save: 1 } } } });
  await start(r, 60000);
  await r.team.finished;
  const { run, tasks } = r.state();
  assert.equal(run.state, 'done', run.text);
  assert.ok(!r.turns.some((x) => /^Suggest/.test(x.kind)), 'nobody was asked for ideas');
  assert.ok(Object.values(tasks).every((x) => x.verdict?.full));
  assert.deepEqual(run.steps.map((s) => s.step).sort(), ['look', 'save']);
  assert.equal(run.steps.find((s) => s.step === 'look').forecast.list.at(-1)?.what, 'the last check of everything');
});

test('from 70 percent on nobody is asked what could also be decided alone, and notes that seem to belong elsewhere are left out', async (t) => {
  const got = [], told = {}, plan = { ...PLAN, decisions: [{ title: 'Colour of the logo', decision: 'It is green.', reason: 'So it is.' }], tasks: [PLAN.tasks[0], { ...PLAN.tasks[1], needs: ['T1'] }] };
  const run = async (tokens) => { const r = await room(t, costs(REAL, async (s, kind) => { if (/^Task T2/.test(kind)) { told[tokens] = s.text; got.push(await s.tool('ask_agent', { to: 'claude-code', question: 'Which blue?', optional: true })); } return undefined; }), { plan, settings: { budget: { guess } } }); await start(r, tokens); await rest(r); };
  await run(1e6);
  await run(11000);
  assert.match(got[0], /answers:/);
  assert.match(got[1], /budget.*decide it yourself/i);
  assert.match(told[1e6], /Colour of the logo/);
  assert.doesNotMatch(told[11000], /It is green/);
});

test('from 85 percent on those who build hear to do only what is needed, and those who review do not', async (t) => {
  const r = await room(t, costs(REAL), { plan: { ...PLAN, tasks: [PLAN.tasks[0], { ...PLAN.tasks[1], needs: ['T1'] }] }, settings: { budget: { guess, steps: { look: 1, save: 2, needed: 20, end: 99 } } } });
  await start(r, 20000);
  await rest(r);
  const of = (re) => r.turns.filter((x) => re.test(x.kind)).map((x) => /budget of this run is almost used/.test(x.text));
  assert.deepEqual([r.state().run.state, of(/^Task T2/), of(/^Review/).some(Boolean), of(/^Final/)], ['done', [true], false, [false]]);
});

test('near the end everything is saved as it is, and those who build are told to come to an end', async (t) => {
  let heard = '';
  const r = await room(t, { 'claude-code': async (s, kind, here) => { if (/^Task T1/.test(kind)) { await s.write('server.js', 'half\n'); tell(s, 57500); heard = await s.news(); } return undefined; } }, { settings: { budget: { guess } } });
  await start(r, 60000);
  await until(() => r.state().run.saved);
  const { saved } = r.state().run;
  assert.equal(saved.light, true);
  assert.deepEqual(saved.parts.find((p) => p.id === 'T1').files.map((f) => [f.path, f.whole]), [['server.js', false]]);
  await until(() => heard);
  assert.match(heard, /almost used up/);
});

// ---- what is left ----

test('a run that is stopped leaves all parts together in one folder, tested, and says exactly what is missing', async (t) => {
  let ran = 0;
  const checks = { run: async (dir) => { ran++; return existsSync(path.join(dir, 'index.html')) && existsSync(path.join(dir, 'server.js')) ? { ok: true, command: 'node --test', summary: '3 passed', output: '' } : { skipped: true, why: 'nothing to test' }; } };
  const hold = (s) => new Promise((_, no) => s.signal.addEventListener('abort', () => no(new Error('stopped')), { once: true }));
  const r = await room(t, {
    antigravity: async (s, kind) => { if (/^Task T2/.test(kind)) { await s.write('index.html', 'half a page\n'); await hold(s); } return /^Review/.test(kind) ? hold(s) : undefined; },
    codex: async (s, kind) => (/^Review/.test(kind) ? hold(s) : undefined), 'claude-code': async (s, kind) => (/^Review/.test(kind) ? hold(s) : undefined),
  }, { checks });
  await r.team.start({ request: REQUEST, mode: 'trio' });
  await until(() => ['T1', 'T3'].every((id) => /REVIEW/.test(r.state().tasks[id]?.state)) && existsSync(path.join(r.dir, 'simul/work/antigravity/index.html')));
  await r.team.stop('The limit was reached.', { test: true });
  const { run, tasks } = r.state(), { saved } = run, part = (id) => saved.parts.find((p) => p.id === id);
  assert.equal(run.state, 'stopped');
  assert.deepEqual(saved.trial.joined.sort(), ['T1', 'T2', 'T3']);
  assert.deepEqual(saved.trial.files.sort(), ['index.html', 'server.js', 'tests/T3.txt']);
  assert.equal(await fs.readFile(path.join(saved.trial.dir, 'index.html'), 'utf8'), 'half a page\n');
  assert.deepEqual([saved.trial.check.ok, saved.trial.check.summary], [true, '3 passed']);
  assert.deepEqual(['T1', 'T2', 'T3'].map((id) => [part(id).built, part(id).reviewed, part(id).files[0].whole]), [[true, false, true], [false, false, false], [true, false, true]]);
  assert.match(saved.todo.join('\n'), /Finish T2 Page, by Antigravity. 1 file is there so far/);
  assert.match(saved.todo.join('\n'), /Review T1, by somebody else than Claude Code/);
  assert.match(saved.todo.at(-1), /whole project/);
  assert.ok(Object.values(tasks).every((x) => !x.merged), 'the trial version is not the common one');
  assert.deepEqual(await r.team.repo.files('main'), []);
  assert.deepEqual(await fs.readdir(r.project), [], 'nothing was delivered');
  assert.match(await fs.readFile(path.join(r.dir, 'simul/saved/run-1.md'), 'utf8'), /index\.html \(may be incomplete\)[\s\S]*What is still missing/);
  assert.ok(ran >= 1);
});

test('two parts that made the same file in different ways are both kept, and the trial version names them', async (t) => {
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task/.test(kind)) await s.write('package.json', '{"a":1}\n'); return undefined; }, codex: async (s, kind) => { if (/^Task/.test(kind)) await s.write('package.json', '{"b":2}\n'); return /^Review/.test(kind) ? json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'x', line: 1, description: 'Wrong.' }], checked: [], notChecked: [] }) : undefined; } }, { agents: ['claude-code', 'codex'], settings: { corrections: 1 }, plan: { ...PLAN, interfaces: [], tasks: PLAN.tasks.filter((x) => x.id !== 'T2').map((x) => ({ ...x, uses: [] })) } });
  await r.team.start({ request: REQUEST, mode: 'trio' });
  await until(() => Object.values(r.state().tasks).filter((x) => x.commit).length === 2 || !/running/.test(r.state().run.state));
  await r.team.stop();
  const { saved } = r.state().run;
  if (saved.trial.joined.length < 2) return; // one of them was finished already
  assert.deepEqual(saved.trial.clashes.map((c) => [c.path, c.kept]), [['package.json', saved.trial.joined[0]]]);
  assert.equal(await fs.readFile(path.join(saved.trial.dir, 'package.json'), 'utf8'), '{"a":1}\n');
});

test('a stopped run goes on from what is there, but only when more is allowed', async (t) => {
  const r = await room(t, costs(REAL), { settings: { budget: { guess } } });
  await start(r, 11500);
  await until(() => r.state().run.saved);
  const built = r.turns.filter((x) => /^Task/.test(x.kind)).length;
  await r.team.stop('The limit was reached.');
  assert.equal(r.state().run.state, 'stopped');
  await r.team.resume();
  await rest(r);
  assert.deepEqual([r.state().run.state, r.state().run.why], ['paused', 'budget'], 'going on alone allows nothing more');
  assert.equal(r.turns.filter((x) => /^Task/.test(x.kind)).length, built);
  await r.team.allow({ tokens: 20000 });
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
  assert.equal(r.turns.filter((x) => /^Task T1/.test(x.kind)).length, 1, 'what was finished is not built again');
});

test('a required review is never left out for the budget: the work pauses instead', async (t) => {
  // Building needed much more than anybody expected.
  const r = await room(t, costs({ Plan: 1000, 'Task T1': 9500, Review: 1000 }), { agents: ['claude-code', 'codex'], settings: { budget: { guess } }, plan: { ...PLAN, interfaces: [], tasks: [{ ...PLAN.tasks[0], uses: [] }] } });
  await start(r, 11000, 'team');
  await rest(r);
  const { run, tasks } = r.state();
  assert.deepEqual([run.state, run.why], ['paused', 'budget'], run.text);
  assert.ok(Object.values(tasks).every((x) => !x.merged && !x.verdict?.ok));
  await until(() => run.saved || r.state().run.saved);
  assert.match(r.state().run.saved.todo.join('\n'), /Review T1/);
});

});

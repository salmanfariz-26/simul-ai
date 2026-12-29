// The report at the end of a project: what is proven, what is not, and who did what. Practice agents play the
// developers, everything else is real.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { asText, report } from '../team/report.mjs';
import { DONE, go, json, PLAN, room, versions } from './fakes/team.mjs';

const passing = { run: async () => ({ ok: true, command: 'node --test', output: 'ok 3 - all', summary: '3 tests passed' }) };
const ONE = { ...PLAN, tasks: [PLAN.tasks[0]] };
const run = async (t, play = {}, more = {}, mode = 'team') => { const r = await room(t, play, { checks: passing, plan: PLAN, ...more }), s = await go(r, undefined, mode); return { r, s, all: r.team.store.events(), rep: report(r.team.store.events()) }; };
const final = (o) => async (s, kind) => (kind === 'Final check' ? json({ ...JSON.parse(DONE), ...o }) : undefined);
const everybody = (f) => Object.fromEntries(['antigravity', 'claude-code', 'codex'].map((id) => [id, f]));

describe('finished is not the same as verified', { concurrency: 4 }, () => {
test('verified: every part reviewed by somebody else, tests passed on the last version, everything there that was asked for', async (t) => {
  const { s, rep } = await run(t);
  assert.deepEqual([s.run.state, s.run.proof, s.run.open, rep.proof], ['done', 'verified', [], 'verified']);
  assert.deepEqual([rep.tests.final.ok, rep.tests.final.summary, rep.tests.failed], [true, '3 tests passed', 0]);
});

test('without tests it is finished and not verified, and the reason is told', async (t) => {
  const { s } = await run(t, {}, { checks: { run: async () => ({ skipped: true, why: 'This project has no tests.' }) } });
  assert.deepEqual([s.run.state, s.run.proof], ['done', 'finished']);
  assert.match(s.run.open.join(' '), /no tests/i);
});

test('a requirement that nobody could check leaves it unverified', async (t) => {
  const { s, rep } = await run(t, everybody(final({ requirements: [{ text: 'It works on a phone', met: 'unknown', proof: '' }, { text: 'It has a page', met: 'yes', proof: 'opened it' }] })));
  assert.equal(s.run.proof, 'finished');
  assert.match(s.run.open.join(' '), /It works on a phone/);
  assert.ok(rep.untested.includes('It works on a phone'));
});

test('a part that only its author looked at leaves it unverified, and its files are named as that', async (t) => {
  const gone = async (s, kind) => { if (/^Review of/.test(kind)) return 'I cannot say.'; return undefined; };
  const { s, rep } = await run(t, { antigravity: gone, codex: gone }, { plan: ONE, settings: { roles: { backend: 'claude-code' } } });
  assert.deepEqual([s.run.state, s.run.proof], ['done', 'finished']);
  assert.match(s.run.open[0], /T1 Server.*author/);
  assert.deepEqual(rep.files.map((f) => [f.path, f.review]), [['server.js', 'self']]);
});

test('a part that was reviewed only in part', async (t) => {
  const partly = async (s, kind) => (/^Review of/.test(kind) ? json({ status: 'PARTIALLY_VERIFIED', reviewedFiles: versions(s), issues: [], checked: ['read it'], notChecked: ['how fast it is'] }) : undefined);
  const { s, rep } = await run(t, { antigravity: partly, codex: partly }, { plan: ONE, settings: { roles: { backend: 'claude-code' } } });
  assert.equal(s.run.proof, 'finished');
  assert.equal(rep.files[0].review, 'partly');
  assert.ok(rep.untested.includes('how fast it is'));
});

test('tests that failed before the team began still fail: it is not verified', async (t) => {
  const { s } = await run(t, {}, { checks: { run: async () => ({ ok: false, command: 'node --test', output: 'not ok 1 - old bug', summary: '1 of 3 tests failed' }) }, files: { 'old.test.js': 'x' } });
  assert.deepEqual([s.run.state, s.run.proof], ['done', 'finished']);
  assert.match(s.run.open.join(' '), /fail/);
});

test('an answer without any change has nothing to verify', async (t) => {
  const { s, rep } = await run(t, { 'claude-code': async () => 'It uses a file.' }, {}, 'direct');
  assert.deepEqual([s.run.state, s.run.proof, rep.proof], ['done', '', '']);
});

test('one agent alone who changed something: finished, because nobody else looked', async (t) => {
  const { s } = await run(t, everybody(async (s) => { await s.write('a.txt', 'x'); return 'Done.'; }), {}, 'direct');
  assert.deepEqual([s.run.state, s.run.proof], ['done', 'finished']);
  assert.match(s.run.open.join(' '), /Nobody else/);
});
});

test('who did what, who talked to whom, and which files got which review', async (t) => {
  const asks = async (s, kind) => {
    if (/^Task T2/.test(kind)) await s.tool('ask_agent', { to: 'claude-code', question: 'Which address gives the tasks?' });
    return undefined;
  };
  const { rep, r } = await run(t, { antigravity: asks }), by = (id) => rep.agents.find((a) => a.id === id);
  assert.deepEqual(by('claude-code').parts, ['T1 Server']);
  assert.deepEqual(rep.files.map((f) => f.path).sort(), r.state().merges.filter((m) => m.ok).flatMap((m) => m.files.map((f) => f.path)).sort());
  assert.ok(rep.files.every((f) => f.review === 'independent' && f.by.length === 1 && f.status === 'new'), json(rep.files));
  assert.ok(rep.agents.reduce((n, a) => n + a.reviews, 0) >= 3);
  const talk = rep.talks.find((x) => x.from === 'antigravity' && x.to === 'claude-code');
  assert.ok(talk?.kinds.QUESTION === 1, json(rep.talks));
  assert.ok(rep.numbers.seconds > 0 && rep.numbers.turns === r.turns.length);
  assert.equal(by('codex').tokens === null || by('codex').tokens > 0, true);
});

test('the text for people says first whether it is verified, and names what is open', async (t) => {
  const { all } = await run(t, everybody(final({ requirements: [{ text: 'It works on a phone', met: 'unknown', proof: '' }] }))), text = asText(report(all));
  assert.match(text, /^# .+\n\n\*\*Finished, not fully verified\.\*\*/);
  for (const part of ['## What is open', 'It works on a phone', '## Who did what', '## Files', 'server.js', '## Tests', '## Numbers']) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.doesNotMatch(text, /undefined|NaN|\[object/);
  const as = (practice) => asText(report(all.map((e) => (e.type === 'team' ? { ...e, agents: e.agents.map((a) => ({ ...a, practice })) } : e))));
  assert.match(as(false), /## Which models worked/);
  assert.doesNotMatch(as(true), /Which models worked/, 'a script has no model');
});

test('a run that did not reach its end is neither finished nor verified', async (t) => {
  const { s, all } = await run(t, everybody(async (s, kind) => (/^(Task|Fix)/.test(kind) ? Promise.reject(new Error('broken')) : undefined)), { plan: ONE });
  const rep = report(all);
  assert.notEqual(s.run.state, 'done');
  assert.equal(rep.proof, '');
  assert.match(asText(rep), /\*\*Not finished\.\*\*/);
});

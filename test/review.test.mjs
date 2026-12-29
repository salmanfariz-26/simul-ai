// Whose word is needed before a part counts as checked, and what happens when somebody who was asked gives none. Practice
// agents play the developers, everything else is real.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { approve, go, json, PLAN, room, until, versions } from './fakes/team.mjs';

// One part, built by Claude Code. With "deep" it needs the approval of both others.
const ONE = { ...PLAN, tasks: [PLAN.tasks[0]] }, DEEP = { depth: 'deep', roles: { backend: 'claude-code' } };
const T1 = /^Review of T1/, on = (re, f) => async (s, kind, here) => (re.test(kind) ? f(s, here) : undefined);
const partly = (s) => json({ status: 'PARTIALLY_VERIFIED', reviewedFiles: versions(s), issues: [], checked: ['read it'], notChecked: ['how it answers under load'] });
const wants = (s, description) => json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'server.js', description, recommendation: '' }], checked: [], notChecked: [] });
const gone = (kind) => { throw Object.assign(new Error('usage limit reached'), { kind, until: Date.now() + 3600e3 }); };
const verdict = (s, id = 'T1') => s.tasks[id].verdict, warned = (s, re) => s.log.some((l) => l.level === 'warn' && re.test(l.text));
const run = async (t, play, settings = {}, more = {}) => { const r = await room(t, play, { plan: ONE, settings: { ...DEEP, ...settings }, ...more }); return [await go(r), r]; };

describe('who has to agree', { concurrency: 4 }, () => {
test('two approvals are what a deep check asks for', async (t) => {
  const [s] = await run(t, {});
  const v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.full, v.need, [...v.by].sort()], ['done', 'APPROVED', true, 2, ['antigravity', 'codex']]);
  assert.equal(v.commit, s.tasks.T1.commit);
});

const slow = on(T1, (s) => s.wait(60000));
test('one approval and one reviewer without an answer: it goes on, and says that a review is missing', async (t) => {
  const [s] = await run(t, { codex: slow }, { deskMs: 700 }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.ok, v.full, v.by], ['done', 'APPROVED_WITH_EXCEPTIONS', true, false, ['antigravity']]);
  assert.deepEqual(v.missed.map((m) => m.by), ['codex']);
  assert.ok(warned(s, /T1.*1 of 2.*Codex/), json(s.log));
});

test('the same with the strict rule: nothing goes on without every review', async (t) => {
  const [s, r] = await run(t, { codex: slow }, { deskMs: 700, strict: true }), v = verdict(s);
  assert.deepEqual([s.run.state, s.tasks.T1.state, v.state, v.ok], ['incomplete', 'FAILED', 'APPROVED_WITH_EXCEPTIONS', false]);
  assert.match(s.run.text, /1 of 2.*Codex/);
  assert.equal(await r.out('server.js'), null);
});

test('one approval and one answer that cannot be read', async (t) => {
  const garbage = async (s, kind) => (/^Review/.test(kind) ? 'Looks good to me!' : undefined);
  const [s] = await run(t, { codex: garbage }), v = verdict(s);
  assert.deepEqual([v.state, v.by], ['APPROVED_WITH_EXCEPTIONS', ['antigravity']]);
  assert.match(v.missed.find((m) => m.by === 'codex').why, /JSON/);
});

test('one approval and one rejection: it is corrected, and both look at the new version', async (t) => {
  const [s, r] = await run(t, { codex: on(T1, async (s) => (/fixed/.test(await s.read('server.js')) ? undefined : wants(s, 'It crashes'))), 'claude-code': on(/^Fix T1/, async (s) => { await s.write('server.js', 'fixed\n'); return 'Fixed.'; }) }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.full], ['done', 'APPROVED', true]);
  assert.equal(await r.out('server.js'), 'fixed\n');
  assert.equal(s.reviews.filter((x) => x.commit === s.tasks.T1.commit && x.status === 'APPROVED').length, 2, 'the approval of the old version did not count for the new one');
});

test('two reviews that could not check everything are no approval', async (t) => {
  const [s] = await run(t, { codex: on(T1, partly), antigravity: on(T1, partly) }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.ok, v.full, v.by], ['done', 'PARTIALLY_VERIFIED', true, false, []]);
  assert.ok(warned(s, /T1.*could not check everything/), json(s.log));
  const [strict] = await run(t, { codex: on(T1, partly), antigravity: on(T1, partly) }, { strict: true });
  assert.equal(strict.run.state, 'incomplete');
});

test('a file that changes while it is reviewed: what was said about the old one does not count for the new one', async (t) => {
  let r, first = true;
  const change = on(T1, async (s) => {
    if (!first) return undefined;
    first = false;
    const old = approve(s), { repo, store } = r.team, { T1 } = r.state().tasks;
    await repo.save('claude-code', 'before'); // the workplace of the author, in which something changes after all
    await fs.writeFile(path.join(repo.at('claude-code').work, 'server.js'), 'changed meanwhile\n');
    await repo.save('claude-code', 'changed meanwhile');
    const commit = await repo.rev('agent/claude-code');
    store.add('commit', { task: 'T1', commit, base: T1.base, files: await repo.changed(T1.base, commit) });
    return old;
  });
  r = await room(t, { codex: change }, { plan: ONE, settings: { ...DEEP, depth: 'auto' }, agents: ['claude-code', 'codex'] });
  const s = await go(r), old = s.reviews[0], v = verdict(s);
  assert.deepEqual([s.run.state, v.state], ['done', 'APPROVED']);
  assert.notEqual(old.commit, s.tasks.T1.commit);
  assert.equal(s.reviews.filter((x) => x.commit === s.tasks.T1.commit && x.status === 'APPROVED' && !x.carried).length, 1, 'the new version was really looked at');
  assert.equal(await r.out('server.js'), 'changed meanwhile\n');
});

test('a reviewer who becomes unavailable is replaced, and when nobody is left the author looks and the user is told', async (t) => {
  const limit = on(T1, () => gone('limit'));
  const [s] = await run(t, { codex: limit }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.by], ['done', 'APPROVED_WITH_EXCEPTIONS', ['antigravity']]);
  assert.match(v.missed.find((m) => m.by === 'codex').why, /limit/);
  const [both] = await run(t, { codex: limit, antigravity: limit }, { depth: 'auto', waitMs: 0 });
  assert.deepEqual([both.run.state, verdict(both).state, verdict(both).full], ['done', 'SELF_REVIEWED', false]);
  assert.ok(warned(both, /only checked by its own author/), json(both.log));
});

test('an agent that is alone checks its own work, and that is never called an approval', async (t) => {
  const [s] = await run(t, {}, { depth: 'auto' }, { agents: ['claude-code'] }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.ok, v.full, v.by], ['done', 'SELF_REVIEWED', true, false, []]);
  const [strict] = await run(t, {}, { depth: 'auto', strict: true }, { agents: ['claude-code'] });
  assert.deepEqual([strict.run.state, strict.reviews.length], ['incomplete', 0], 'nothing is asked that could not help');
});

test('a reviewer that the user requires is the one who is asked', async (t) => {
  for (const id of ['codex', 'antigravity']) {
    const [s] = await run(t, {}, { depth: 'auto', reviewers: [id] }), v = verdict(s);
    assert.deepEqual([v.state, v.by, v.lacks, s.reviews.map((x) => x.by)], ['APPROVED', [id], [], [id]]);
  }
});

test('nobody can stand in for a required reviewer without it being said', async (t) => {
  const away = on(T1, () => gone('signin'));
  const [s] = await run(t, { codex: away }, { depth: 'auto', reviewers: ['codex'] }), v = verdict(s);
  assert.deepEqual([s.run.state, v.state, v.full, v.by, v.lacks], ['done', 'APPROVED_WITH_EXCEPTIONS', false, ['antigravity'], ['codex']]);
  assert.ok(warned(s, /Codex.*required/), json(s.log));
  const [strict, r] = await run(t, { codex: away }, { depth: 'auto', reviewers: ['codex'], strict: true });
  assert.deepEqual([strict.run.state, verdict(strict).ok, verdict(strict).lacks], ['incomplete', false, ['codex']]);
  assert.equal(r.turns.filter((x) => T1.test(x.kind) && x.agent === 'antigravity').length, 0, 'the word of somebody else would not change anything');
});

test('one approval that still counts is not enough when two are needed', async (t) => {
  // T1 is approved by both. While it waits for its turn, T2 comes in and T1 is brought together with it. Its files are the
  // same as before, so both approvals still count, and nobody is asked again.
  const s = await go(await room(t, {}, { settings: DEEP }));
  for (const x of Object.values(s.tasks)) {
    assert.deepEqual([x.verdict.state, x.verdict.commit, x.verdict.by.length], ['APPROVED', x.commit, 2], x.id);
    assert.equal(new Set(s.reviews.filter((r) => r.task === x.id && r.commit === x.commit && r.status === 'APPROVED').map((r) => r.by)).size, 2);
  }
});

test('when two parts change the same file, what comes out of it is looked at before it becomes part of the project', async (t) => {
  const lines = (a, b) => `${[a, ...'123456789'].join('\n')}\n${b}\n`;
  const plan = { ...PLAN, interfaces: [], tasks: [{ ...PLAN.tasks[0], uses: [], files: ['server.js'] }, { ...PLAN.tasks[1], uses: [], files: ['index.html'] }] };
  let r, met = false;
  const both = () => { const { T1: a, T2: b } = r.state().tasks; return (met ||= /REVIEW/.test(a.state) && /REVIEW/.test(b.state)); };
  const seen = on(/^Review/, () => until(both).then(() => undefined));
  r = await room(t, {
    'claude-code': async (s, kind) => (/^Task T1/.test(kind) ? (await s.write('shared.js', lines('one', 'z')), 'done') : seen(s, kind)),
    antigravity: async (s, kind) => (/^Task T2/.test(kind) ? (await s.write('shared.js', lines('a', 'two')), 'done') : seen(s, kind)),
    codex: seen,
  }, { plan, files: { 'shared.js': lines('a', 'z') }, settings: { roles: { backend: 'claude-code', frontend: 'antigravity' } } });
  const s = await go(r), { repo } = r.team;
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(await r.out('shared.js'), lines('one', 'two'));
  for (const m of s.merges.filter((m) => m.ok && m.task)) {
    const now = (await repo.versions(m.commit, ['shared.js']))['shared.js'];
    assert.ok(s.reviews.some((x) => x.task === m.task && x.files.some((f) => f.path === 'shared.js' && f.version === now && f.seen)), `${m.task}: the file as it is in the project was read by somebody`);
  }
});

test('the history of a part says no more than what is true about its tests and reviews', async (t) => {
  const why = (s) => s.tasks.T1.history.findLast((h) => h.to === 'VERIFIED').why, bad = on(T1, async () => 'I cannot say.');
  const [[full], [self]] = await Promise.all([run(t, {}, {}, { checks: { run: async () => ({ ok: true, command: 'npm test', output: '', summary: '2 passed' }) } }), run(t, { codex: bad, antigravity: bad })]);
  assert.equal(why(full), 'Its tests pass and its review is complete.');
  assert.match(why(self), /^No tests ran\. It was only checked by its own author/);
});
test('a page whose author cannot reach a running server is tried by a teammate who can, and that is written down', async (t) => {
  const closed = (a) => { const f = a.getCapabilities.bind(a); a.getCapabilities = () => ({ ...f(), servers: false }); };
  const r = await room(t, {}, { plan: { ...PLAN, tasks: PLAN.tasks.slice(0, 2) } });
  closed(r.agents.antigravity);
  const s = await go(r), asks = /cannot reach a server.*start it.*use the page/is, of = (id) => r.turns.filter((x) => new RegExp(`^Review of ${id}`).test(x.kind));
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(of('T2').length && of('T2').every((x) => asks.test(x.text)), 'the page of Antigravity');
  assert.ok(of('T1').every((x) => !asks.test(x.text)), 'the server of Claude Code');
  assert.deepEqual(s.reviews.filter((x) => x.task === 'T2').map((x) => x.live), [true]);
  assert.match(r.turns.find((x) => /^Final/.test(x.kind)).text, /could not try these parts.*T2 Page/);
});

test('the last check gets to know what a reviewer tried in the running app, as long as the files are the same', async (t) => {
  const closed = (a) => { const f = a.getCapabilities.bind(a); a.getCapabilities = () => ({ ...f(), servers: false }); };
  const last = async (change) => {
    const review = (s) => JSON.stringify({ status: 'APPROVED', reviewedFiles: [...s.text.matchAll(/^- (\S+) \(version (\w+),/gm)].map(([, file, version]) => ({ path: file, version })), issues: [], checked: ['Ticked a task off in Chromium, and it stayed so after a reload.'], notChecked: ['Safari'] });
    const r = await room(t, Object.fromEntries(['claude-code', 'codex'].map((id) => [id, async (s, kind) => { if (/^Review of T2/.test(kind)) return review(s); return undefined; }])), { plan: { ...PLAN, tasks: PLAN.tasks.slice(0, 2) } });
    closed(r.agents.antigravity);
    if (change) { const { versions } = r.team.repo; r.team.repo.versions = async function (ref, paths) { const v = await versions.call(this, ref, paths); return ref === 'main' && !paths ? Object.fromEntries(Object.keys(v).map((k) => [k, 'changed'])) : v; }; }
    const s = await go(r);
    assert.equal(s.run.state, 'done', s.run.text);
    return r.turns.find((x) => /^Final/.test(x.kind)).text;
  };
  const [same, other] = [await last(false), await last(true)];
  assert.match(same, /T2 Page was tried in the running program by (Claude Code|Codex)[\s\S]*Ticked a task off in Chromium/);
  assert.match(same, /Not seen: Safari/);
  assert.doesNotMatch(other, /Ticked a task off/, 'another version of the page was tried');
});

test('a reviewer who can start the page comes before one who cannot', async (t) => {
  const plan = { ...PLAN, tasks: [{ ...PLAN.tasks[1], id: 'T1', needs: [], uses: [] }] };
  const r = await room(t, {}, { plan, settings: { roles: { frontend: 'antigravity' } } });
  for (const id of ['antigravity', 'claude-code']) { const a = r.agents[id], f = a.getCapabilities.bind(a); a.getCapabilities = () => ({ ...f(), servers: false }); }
  const s = await go(r);
  assert.deepEqual(s.reviews.map((x) => x.by), ['codex']);
});
});

// The other ways of working together. Each one runs differently, and none of them asks more agents than it needs.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { approve, go, json, room, versions, wait } from './fakes/team.mjs';

const read = (dir, p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => '');
const each = (f) => ({ antigravity: f, 'claude-code': f, codex: f });
const kinds = (r) => r.turns.map((t) => `${t.agent} ${t.kind}`);
const record = () => { const rows = []; return { rows, rate: () => null, part: (...a) => rows.push(['part', ...a]), duel: (...a) => rows.push(['duel', ...a]) }; };

describe('ways of working', { concurrency: 4 }, () => {
test('when most of the team finds a job small, one builds and one checks, without a plan', async (t) => {
  const r = await room(t, { ...each(async (s, kind) => (kind === 'Proposal' ? json({ size: s.agent === 'codex' ? 'large' : 'small', approach: 'just do it', parts: [{ title: 'all', best: 'antigravity', because: 'a page' }] }) : undefined)) });
  const s = await go(r, 'Make the button blue.');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(!kinds(r).some((k) => /Comparison|Plan|Final/.test(k)), kinds(r).join(', '));
  assert.deepEqual(Object.values(s.tasks).map((x) => x.owner), ['antigravity']);
  assert.equal(r.turns.length, 5, 'three proposals, one builder, one review');
  assert.equal(await r.out('server.js'), 'T1 by antigravity\n');
  assert.equal(s.run.text, 'T1 is done.');
});

test('builder with reviewers: one builds, both others check, and both have to be satisfied', async (t) => {
  let once = true;
  const r = await room(t, { codex: async (s, kind) => (/^Review/.test(kind) && once ? (once = false, json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'critical', file: 'T1.txt', description: 'It deletes everything', recommendation: '' }], checked: [], notChecked: [] })) : undefined), antigravity: async (s, kind) => (/^Fix/.test(kind) ? (await s.write('T1.txt', 'safe'), 'fixed') : undefined) });
  await r.team.start({ request: 'Build a parser.', mode: 'pair', to: 'antigravity' });
  await r.team.finished;
  const s = r.state();
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(!kinds(r).some((k) => /Proposal|Plan/.test(k)));
  assert.equal(await r.out('T1.txt'), 'safe');
  const last = s.reviews.filter((x) => x.commit === s.tasks.T1.commit && x.status === 'APPROVED').map((x) => x.by).sort();
  assert.deepEqual(last, ['claude-code', 'codex']);
});

test('debate: everybody takes a position alone, answers the others, and stops when they agree', async (t) => {
  const r = await room(t, each(async (s, kind) => {
    if (kind === 'Debate') return json({ position: `${s.agent === 'codex' ? 'Postgres' : 'SQLite'} (${s.agent})`, reasons: ['r'], against: [], would_change_my_mind: '' });
    if (/^Debate, round/.test(kind)) { if (s.agent === 'codex') assert.match(s.text, /SQLite \(claude-code\)/); return json({ position: 'SQLite', agree: true, changed: s.agent === 'codex' ? 'one user is enough' : '', to: s.agent === 'codex' ? [] : [{ id: 'codex', point: 'one user' }] }); }
    if (kind === 'Conclusion') return json({ answer: 'Use SQLite.', reasons: ['one user'], open: ['backups'], next: 'write the schema' });
    return undefined;
  }), { files: { 'a.txt': 'x' } });
  const s = await go(r, 'SQLite or Postgres for our notes?', 'debate');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.match(s.run.text, /Use SQLite/);
  assert.equal(r.turns.length, 7, 'three positions, one round, one conclusion');
  assert.deepEqual(s.run.result.open, ['backups']);
  assert.ok(Object.values(s.notes).some((n) => n.kind === 'decision' && /SQLite/.test(n.text)), 'later work knows it');
  assert.equal(s.delivered, null, 'a debate changes no files');
  const said = Object.values(s.messages).filter((m) => m.type === 'DESIGN_PROPOSAL');
  assert.ok(said.length >= 3);
  assert.ok(said.some((m) => /To Codex: one user/.test(m.text)), 'with the names that people know');
});

test('a debate without an agreement ends in time, and says what stayed open', async (t) => {
  const r = await room(t, each(async (s, kind) => (kind === 'Conclusion' ? json({ answer: 'No agreement.', reasons: [], open: ['A says x, B says y'], next: '' }) : /^Debate/.test(kind) ? json({ position: s.agent, agree: false, reasons: [], changed: '', to: [] }) : undefined)));
  const s = await go(r, 'Tabs or spaces?', 'debate');
  assert.equal(r.turns.length, 10, 'three positions, two rounds, one conclusion');
  assert.equal(s.run.state, 'done');
});

test('competition: solutions are compared by facts, nobody judges their own, and the winner takes over good ideas', async (t) => {
  const run = async (dir) => { const x = await read(dir, 'solution.txt'); return x ? { ok: !/codex/.test(x), command: 'npm test', output: 'not ok 1', summary: 'ran' } : null; };
  const good = { antigravity: 6, 'claude-code': 8, codex: 10 }, judged = [], seen = [];
  const rec = record();
  const r = await room(t, each(async (s, kind) => {
    if (kind === 'Competition') { seen.push(await s.read('solution.txt')); await s.write('solution.txt', `by ${s.agent}\n`); return `idea of ${s.agent}`; }
    if (kind === 'Comparison of a solution') { const of = (await s.read('solution.txt')).trim().slice(3); judged.push([s.agent, of]); const n = good[of]; return json({ correct: n, complete: n, simple: n, fast: n, safe: n, proof: [], problems: of === 'claude-code' ? [{ severity: 'major', description: 'no empty state' }] : [], take: of === 'antigravity' ? ['its keyboard control'] : [] }); }
    if (kind === 'Your solution was chosen') { assert.match(s.text, /no empty state/); assert.match(s.text, /keyboard control/); await s.write('solution.txt', `${await s.read('solution.txt')}better\n`); return 'Final version.'; }
    return undefined;
  }), { checks: { run }, record: rec });
  const s = await go(r, 'Write a game.', 'compete');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(seen, [null, null, null], 'nobody sees the work of the others');
  assert.ok(judged.every(([a, b]) => a !== b));
  assert.equal(await r.out('solution.txt'), 'by claude-code\nbetter\n', 'codex had the best marks, but its tests failed');
  assert.deepEqual(s.run.result.places.map((p) => p.id), ['claude-code', 'antigravity', 'codex']);
  assert.ok(rec.rows.some((x) => x[0] === 'duel' && x[1] === 'claude-code' && x[2] === 'codex'));
});

test('direct chat: one agent works and answers, the others are not asked', async (t) => {
  const r = await room(t, { codex: async (s, kind) => (kind !== 'The user talks with you directly' ? undefined : /Write a README/.test(s.text) ? (await s.write('README.md', '# hi\n'), 'I wrote a README.') : 'Only a README.') });
  await r.team.start({ request: 'Write a README.', mode: 'direct', to: 'codex' });
  await r.team.finished;
  const s = r.state();
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(kinds(r), ['codex The user talks with you directly']);
  assert.equal(s.tasks.T1.title, 'Write a README', 'a title does not end like a sentence');
  assert.equal(await r.out('README.md'), '# hi\n');
  assert.equal(s.run.text, 'I wrote a README.');
  assert.ok(Object.values(s.messages).some((m) => m.from === 'codex' && m.to.includes('user') && m.text === 'I wrote a README.'));
  // The next sentence goes into the same conversation, without telling the project again.
  await r.team.say({ to: 'codex', text: 'What did you write?' });
  await r.team.finished;
  assert.equal(r.turns.length, 2);
  assert.ok(!/The project now/.test(r.turns[1].text));
  assert.equal(r.state().run.state, 'done');
});

test('automatic: plain rules choose the way, without asking an AI, and say why', async (t) => {
  const { classify } = await import('../team/advice.mjs');
  const way = (text, more = {}) => classify(text, { files: 10, agents: 3, ...more }).name;
  assert.equal(way('What does server.js do?'), 'direct');
  assert.equal(way('Why is the page slow'), 'direct');
  assert.equal(way('Should we use SQLite or Postgres?'), 'debate');
  assert.equal(way('SQLite or Postgres for our notes?'), 'debate', 'a choice between two things');
  assert.equal(way('Is React or Vue better for this?'), 'debate');
  assert.equal(way('Does server.js read or write files?'), 'direct', 'a question about facts');
  assert.equal(way('What happens when I add or remove a task?'), 'direct');
  assert.equal(way('Discuss the best way to store passwords.'), 'debate');
  assert.equal(way('Fix the typo in the title'), 'pair');
  assert.equal(way('make the button bigger pls'), 'pair');
  assert.equal(way('Can you build me an app for my shop?'), 'team');
  assert.equal(way('Create a task management web application with a frontend, backend, persistent storage and automated tests.', { files: 0 }), 'team');
  assert.equal(way('Fix the typo in the title', { files: 0 }), 'team', 'there is nothing to fix yet');
  assert.equal(way('Build a shop', { agents: 1 }), 'pair', 'one agent alone is no team');
  assert.ok(classify('What is this?', { files: 1, agents: 3 }).why);
  const r = await room(t, { ...each(async () => 'It is a list.') }, { files: { 'a.js': '1' } });
  await r.team.say({ text: 'What does a.js do?' });
  await r.team.finished;
  assert.deepEqual([r.turns.length, r.state().run.way.name, r.state().run.text], [1, 'direct', 'It is a list.']);
});

test('a second instruction goes on with the same conversations and the finished project', async (t) => {
  const r = await room(t);
  await go(r);
  const before = Object.fromEntries(Object.values(r.state().agents).map((a) => [a.id, a.sessions.work?.id]));
  const s = await go(r, 'Now add colours.', 'team');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.match(r.turns.filter((x) => x.kind === 'Proposal').at(-1).text, /server\.js/, 'they know what is there');
  for (const a of Object.values(s.agents)) if (before[a.id]) assert.equal(a.sessions.work.id, before[a.id]);
  assert.match(r.turns.filter((x) => /^Task T1/.test(x.kind)).at(-1).text, /Now add colours/);
});
});

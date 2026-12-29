// What the team does not do any more, because nothing came of it: rounds that decide nothing, waiting that is not
// needed, and looking through the same folder again.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { json, go, PLAN, room, wait } from './fakes/team.mjs';

const count = (r, re) => r.turns.filter((t) => re.test(t.kind)).length;
const OPEN = { ...PLAN, tasks: PLAN.tasks.slice(0, 2).map((t) => ({ ...t, open: 'One file or many?' })) };
const slow = async (s, kind) => { if (/^Task/.test(kind)) await s.wait(400); return undefined; };
const ALL = (f) => ({ antigravity: f, 'claude-code': f, codex: f });

describe('waste', { concurrency: 3 }, () => {
test('two agents do not vote: each could only name the other one', async (t) => {
  const r = await room(t, {}, { agents: ['claude-code', 'codex'], plan: PLAN }), s = await go(r);
  assert.deepEqual([s.run.state, count(r, /^Comparison/), count(r, /^Proposal/)], ['done', 0, 2]);
  assert.match(r.turns.find((x) => x.kind === 'Plan').text, /codex way|claude-code way/, 'who writes the plan still knows the other proposal');
  const deep = await room(t, {}, { agents: ['claude-code', 'codex'], plan: PLAN, settings: { depth: 'deep' } });
  await go(deep);
  assert.equal(count(deep, /^Comparison/), 2);
});

test('three agents compare their proposals only when one of them finds the job large, or when the user wants depth', async (t) => {
  const large = { codex: async (s, kind) => (kind === 'Proposal' ? json({ size: 'large', understanding: 'tasks', approach: 'codex way', parts: [], agree_first: [], risks: [] }) : undefined) };
  const [usual, big, deep, fast] = await Promise.all([room(t, {}, { plan: PLAN }), room(t, large, { plan: PLAN }), room(t, {}, { plan: PLAN, settings: { depth: 'deep' } }), room(t, large, { plan: PLAN, settings: { depth: 'fast' } })]);
  await Promise.all([usual, big, deep, fast].map((r) => go(r)));
  assert.deepEqual([usual, big, deep, fast].map((r) => count(r, /^Comparison/)), [0, 3, 3, 0]);
  assert.match(usual.turns.find((x) => x.kind === 'Plan').text, /(antigravity|codex|claude-code) way[^]*(antigravity|codex|claude-code) way/, 'who writes the plan reads the proposals of the others');
  assert.equal(usual.state().run.state, 'done');
});

test('an open question goes to one adviser, to a different one each time, and to everybody only in a deep project', async (t) => {
  const r = await room(t, ALL(slow), { plan: OPEN }), deep = await room(t, ALL(slow), { plan: OPEN, settings: { depth: 'deep' } });
  await Promise.all([go(r), go(deep)]);
  const who = r.turns.filter((x) => /^Suggestion/.test(x.kind)).map((x) => x.agent);
  assert.deepEqual([who.length, new Set(who).size], [2, 2]);
  assert.equal(count(deep, /^Suggestion/), 4);
});

test('the old tests of a project run while everybody already thinks, and count all the same', async (t) => {
  let began = 0;
  const failing = { ok: false, command: 'node --test', output: 'not ok 1 - old bug', summary: '1 test failed' };
  const r = await room(t, {}, { plan: PLAN, files: { 'old.test.js': 'x' }, checks: { run: async () => { began ||= Date.now(); await wait(600); return failing; } } }), s = await go(r);
  const first = r.turns[0].from;
  assert.ok(first - began < 300, `the first proposal came ${first - began} ms after the tests began`);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(s.log.some((l) => /already fail before/.test(l.text)));
});

test('the workplaces are open before the plan is finished', async (t) => {
  const r = await room(t, ALL(async (s, kind) => { if (kind === 'Plan') await s.wait(500); return undefined; }), { plan: PLAN });
  await go(r);
  const all = r.team.store.events(), plan = all.find((e) => e.type === 'plan').n, open = all.filter((e) => e.type === 'session' && e.seat === 'work' && e.n < plan).map((e) => e.agent);
  assert.deepEqual(open.sort(), ['antigravity', 'claude-code', 'codex']);
  assert.ok(all.filter((e) => e.type === 'turn-end' && e.seat === 'work').every((e) => e.sent > 500), 'the introduction still arrives');
});

test('both conversations of an agent begin with the same words, and each hears once what kind of place it is', async (t) => {
  const briefs = [], r = await room(t, {}, { plan: PLAN });
  for (const a of r.team.agents) { const f = a.createSession.bind(a); a.createSession = (o) => { briefs.push([a.id, o.brief]); return f(o); }; }
  await go(r);
  for (const { id } of r.team.agents) { const mine = briefs.filter(([x]) => x === id).map(([, b]) => b); assert.ok(mine.length > 1, id); assert.equal(new Set(mine).size, 1, id); }
  for (const talk of new Set(r.turns.map((x) => x.conversation))) {
    const all = r.turns.filter((x) => x.conversation === talk), work = all.some((x) => /^Task/.test(x.kind)), words = /This is your (workplace|desk): here/;
    assert.deepEqual([all[0].text.match(words)?.[1], all.slice(1).some((x) => words.test(x.text))], [work ? 'workplace' : 'desk', false], all[0].kind);
  }
});

test('after a turn the folder is looked through once', async (t) => {
  const r = await room(t, {}, { plan: { ...PLAN, tasks: [PLAN.tasks[0]] } });
  let looked = 0;
  const { repo } = r.team, stage = repo.stage.bind(repo);
  const end = () => r.team.store.events().some((e) => e.type === 'turn-end' && e.seat === 'work'), over = () => r.team.store.events().some((e) => (e.type === 'check' && e.task) || e.type === 'verdict');
  repo.stage = (...a) => { if (end() && !over()) looked++; return stage(...a); };
  const s = await go(r);
  assert.deepEqual([s.run.state, looked], ['done', 1], json(s.run));
});

test('a whole folder of a teammate comes as copies in one step, without its text', async (t) => {
  const got = [];
  const r = await room(t, {
    'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) { await s.write('server.js', 'the server'); await s.write('lib/data.js', 'the data'); await s.write('.env', 'SECRET=1'); await s.wait(1500); return 'done'; } return undefined; },
    codex: async (s, kind, here) => { if (!/^Task T3/.test(kind)) return undefined; await here.wrote('claude-code', '.env'); got.push(await s.tool('request_file', { path: '.', from: 'claude-code' }), await s.tool('request_file', { path: 'lib/', from: 'claude-code' })); return undefined; },
  }, { plan: PLAN });
  await go(r);
  const [all, lib] = got, folder = all.match(/at (\/.*)\n/)[1];
  assert.match(all, /server\.js/);
  assert.match(all, /lib\/data\.js/);
  assert.doesNotMatch(all, /the server|\.env/, 'only names, and no file that holds secrets');
  assert.equal(await fs.readFile(path.join(folder, 'lib/data.js'), 'utf8'), 'the data');
  assert.doesNotMatch(lib, /server\.js/);
});

test('what a conversation has is not sent again, unless it changed', async (t) => {
  const chain = { ...PLAN, tasks: PLAN.tasks.slice(0, 2).map((x, i) => ({ ...x, owner: 'claude-code', needs: i ? ['T1'] : [] })) };
  const r = await room(t, {}, { plan: chain, agents: ['claude-code', 'codex'], settings: { roles: { backend: 'claude-code', frontend: 'claude-code' } } });
  await go(r);
  const [one, two] = r.turns.filter((x) => /^Task/.test(x.kind)), known = 'GET /tasks gives a list';
  assert.deepEqual([one.agent, two.agent, one.text.includes(known), two.text.includes(known)], ['claude-code', 'claude-code', true, false]);
  assert.match(two.text, /tasks API/, 'it is still named');
  const reviews = r.turns.filter((x) => /^Review/.test(x.kind));
  assert.ok(reviews.length > 1 && reviews.at(-1).text.length < reviews[0].text.length);
});

test('a reviewer is told that a list of packages changed, and does not get its thousands of lines', async (t) => {
  const lines = JSON.stringify(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`package-${i}`, `1.0.${i}`])), null, 2);
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) { await s.write('package-lock.json', lines); await s.write('server/index.mjs', 'export const real = 1;\n'); return 'Done.'; } return undefined; } }, { plan: PLAN }), s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  const text = r.turns.find((x) => /^Review/.test(x.kind) && /package-lock\.json/.test(x.text)).text;
  assert.match(text, /package-lock\.json \(version [0-9a-f]+, new, \+\d+/, 'its version still has to be looked at');
  assert.match(text, /export const real = 1/);
  assert.match(text, /package-lock\.json: a list that the package manager wrote/);
  assert.doesNotMatch(text, /package-200/);
});

test('a question that is still open when the project is closed does not keep simul ai awake', async (t) => {
  const r = await room(t, {}, { plan: PLAN });
  const asked = r.team.post.ask({ from: 'codex', to: 'claude-code', text: 'Is anybody there?' }, 600000);
  await r.team.close();
  const none = Symbol('still waiting');
  assert.equal(await Promise.race([asked, new Promise((ok) => { setTimeout(ok, 500, none); })]), null);
});

test('an interface that changed is sent again, to everybody who had the old one', async (t) => {
  const chain = { ...PLAN, tasks: PLAN.tasks.slice(0, 2).map((x, i) => ({ ...x, owner: 'claude-code', needs: i ? ['T1'] : [] })) };
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) await s.tool('share_interface', { name: 'tasks API', content: 'GET /tasks gives { items }' }); return undefined; } }, { plan: chain, agents: ['claude-code', 'codex'], settings: { roles: { backend: 'claude-code', frontend: 'claude-code' } } });
  await go(r);
  const review = r.turns.filter((x) => /^Review/.test(x.kind))[0];
  assert.match(review.text, /GET \/tasks gives \{ items \}/);
  const s = r.state(), knows = Object.values(s.agents.codex.sessions).flatMap((x) => x.knows);
  assert.ok(knows.some((k) => /^interface:tasks API@2$/.test(k)), `which version it has is written down: ${knows.join(', ')}`);
  assert.ok(knows.some((k) => /^(file|seen):server\.js@\w+$/.test(k)), `and which version of a file: ${knows.join(', ')}`);
});

test('a conversation that was shortened by its program is told everything again', async (t) => {
  const r = await room(t, {}, { plan: PLAN });
  await go(r);
  const some = 'interface:tasks API@1', seat = Object.values(r.team.seats).flatMap((x) => [x.work, x.desk]).find((x) => x.knows(some));
  await seat.open();
  assert.equal(seat.has(some), true);
  seat.session.emit('event', { type: 'compact' });
  assert.deepEqual([seat.has(some), seat.saved.knows.length], [false, 0]);
});

test('a conversation that took many turns since is told again too, for programs that do not say that they shortened it', async (t) => {
  const r = await room(t, {}, { plan: PLAN });
  await go(r);
  const seat = r.team.seats.codex.desk;
  seat.learn('note:1');
  assert.equal(seat.has('note:1'), true);
  seat.count += 13;
  assert.deepEqual([seat.has('note:1'), seat.knows('note:1')], [false, true]);
});

test('the same text of a file is given once, and once more when it is asked for again', async (t) => {
  const text = 'a line of a file that is long enough\n'.repeat(20), got = [];
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) for (let i = 0; i < 3; i++) got.push(await s.tool('request_file', { path: 'long.txt' })); return undefined; } }, { plan: { ...PLAN, tasks: [PLAN.tasks[0]] }, files: { 'long.txt': text } });
  await go(r);
  const has = got.map((g) => JSON.stringify(g).includes('long enough'));
  assert.deepEqual(has, [true, false, true], JSON.stringify(got).slice(0, 400));
});

// Found in the first live run: Codex got the text of four unfinished files, asked for one of them five times, and then
// wrote them into a folder of its own by hand, only to run its tests with them.
test('a file of a teammate also lies ready as a copy, so nobody writes it down again to try something with it', async (t) => {
  const text = 'exactly so\n'.repeat(60), got = [];
  const r = await room(t, {
    'claude-code': async (s, kind, here) => (/^Task T1/.test(kind) ? (await s.write('server.js', text), await here.ended(/^Task T3/), 'done') : undefined),
    codex: async (s, kind, here) => { if (!/^Task T3/.test(kind)) return undefined; await here.wrote('claude-code', 'server.js'); for (let i = 0; i < 2; i++) got.push(await s.tool('request_file', { path: 'server.js', from: 'claude-code' })); await s.write('tests/a.txt', 'x'); return 'done'; },
  });
  await go(r);
  const at = got.map((g) => g.match(/A copy to try things with is at (.+)$/m)?.[1]);
  assert.ok(at[0] && at[0] === at[1], got.join('\n').slice(0, 900));
  assert.equal(await fs.readFile(at[0], 'utf8'), text);
  assert.ok(!at[0].startsWith(path.join(r.team.dir, 'work')), 'it is in no workspace, so it never gets into the project');
  assert.ok(r.team.seats.codex.work.session === null || r.team.seats.codex.work.session.options.readable.some((d) => at[0].startsWith(d)));
});
});

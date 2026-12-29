// What the agents can do for each other, and what the team does when they do not agree or have to wait for each other.
// Practice agents play the developers, everything else is real.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { openBox } from '../box/box.mjs';
import { Checks } from '../team/checks.mjs';
import { approve, go, json, PLAN, room, until, versions, wait } from './fakes/team.mjs';

const box = await openBox();
const read = (dir, p) => fs.readFile(path.join(dir, p), 'utf8').catch(() => '');
const problem = (s, description, more = {}) => json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'index.html', description, recommendation: '', ...more }], checked: [], notChecked: [] });
const each = (f) => ({ antigravity: f, 'claude-code': f, codex: f });
const sent = (s, f) => Object.values(s.messages).filter(f);

describe('for each other', { concurrency: 4 }, () => {
test('a file of a teammate comes from the workspace, unfinished, and nobody is disturbed', async (t) => {
  let got;
  const r = await room(t, {
    'claude-code': async (s, kind, here) => (/^Task T1/.test(kind) ? (await s.write('server.js', 'half a server'), await here.message((m) => m.type === 'FILE_REQUEST'), 'done') : undefined),
    antigravity: async (s, kind, here) => (/^Task T2/.test(kind) ? (await here.wrote('claude-code', 'server.js'), got = await s.tool('request_file', { path: 'server.js', from: 'claude-code' }), await s.write('index.html', 'x'), 'done') : undefined),
  });
  const s = await go(r);
  assert.match(got, /half a server/);
  assert.match(got, /Claude Code/);
  assert.equal(r.turns.filter((x) => x.kind === 'Question').length, 0);
  assert.equal(sent(s, (m) => m.type === 'FILE_REQUEST').length, 1);
});

test('files with passwords and files outside of the project are not handed over', async (t) => {
  const got = [];
  const r = await room(t, {
    'claude-code': async (s, kind, here) => (/^Task T1/.test(kind) ? (await s.write('.env', 'SECRET=1'), await s.write('server.js', 'x'), await here.ended(/^Task T2/), 'done') : undefined),
    antigravity: async (s, kind, here) => { if (!/^Task T2/.test(kind)) return undefined; await here.wrote('claude-code', 'server.js'); for (const p of ['.env', '../../simul/events.jsonl', '/etc/passwd', 'nothing.js']) got.push(await s.tool('request_file', { path: p, from: 'claude-code' }).catch((e) => `no: ${e.message}`)); await s.write('index.html', 'x'); return 'done'; },
  });
  await go(r);
  assert.ok(got.length === 4 && got.every((g) => /^no: /.test(g)), got.join('\n'));
});

test('a reported problem reaches the one who owns that part, who has to deal with it before the task can end', async (t) => {
  const r = await room(t, {
    codex: async (s, kind, here) => (/^Task T3/.test(kind) ? (await here.wrote('claude-code', 'server.js'), await s.tool('report_problem', { about: 'server.js', problem: 'It crashes on an empty title', severity: 'major' }), await s.write('tests/a.txt', 'x'), 'done') : undefined),
    'claude-code': async (s, kind, here) => {
      if (/^Task T1/.test(kind)) { await s.write('server.js', 'crashes'); await here.message((m) => m.type === 'BUG_REPORT'); return 'done'; }
      if (kind === 'Open messages') { assert.match(s.text, /empty title/); await s.write('server.js', 'works'); await s.tool('answer_message', { id: s.text.match(/\[(m\d+)/)[1], text: 'Fixed, it answers 400 now.' }); return 'dealt with'; }
      return undefined;
    },
  });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(await r.out('server.js'), 'works');
  const [bug] = sent(s, (m) => m.type === 'BUG_REPORT');
  assert.deepEqual([bug.to, bug.task], [['claude-code'], 'T1']);
  assert.match(s.messages[bug.answered].text, /400/);
});

test('a problem in a part that is already finished becomes a new task, and the tests that found it wait for the fix', async (t) => {
  const plan = { ...PLAN, tasks: [PLAN.tasks[0], { ...PLAN.tasks[2], needs: ['T1'] }] };
  const run = async (dir) => ((await read(dir, 'tests/a.txt')) ? { ok: /good/.test(await read(dir, 'server.js')), command: 'npm test', output: 'not ok 1 - answers', summary: 'answers' } : null);
  const r = await room(t, {
    codex: async (s, kind) => (/^Task T3/.test(kind) ? (await s.tool('report_problem', { about: 'T1', problem: 'DELETE does nothing', severity: 'major' }), await s.write('tests/a.txt', 'x'), 'done') : undefined),
    'claude-code': async (s, kind) => (/^Task/.test(kind) ? (await s.write('server.js', /DELETE does nothing/.test(s.text) ? 'good' : 'bad'), 'done') : undefined),
  }, { plan, checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  const fix = Object.values(s.tasks).find((x) => /DELETE does nothing/.test(x.goal));
  assert.deepEqual([fix.owner, fix.state], ['claude-code', 'VERIFIED']);
  assert.equal(await r.out('server.js'), 'good');
  assert.ok(!r.turns.some((x) => /^Fix T3/.test(x.kind)), 'the author of the tests had nothing to fix');
});

test('a teammate looks at unfinished work when asked, while its author goes on', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; await s.write('index.html', 'risky'); await s.tool('request_review', { question: 'Is this safe?', to: 'codex' }); const m = await s.news(); await s.write('index.html', m); return 'done'; },
    codex: async (s, kind) => { if (kind !== 'Review of work in progress') return undefined; assert.match(s.text, /Is this safe\?/); assert.equal(await s.read('index.html'), 'risky'); return json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'index.html', description: 'It needs an escape', recommendation: '' }], checked: [], notChecked: [] }); },
  });
  const s = await go(r);
  assert.match(await r.out('index.html'), /It needs an escape/);
  assert.equal(sent(s, (m) => m.type === 'REVIEW_RESULT' && m.from === 'codex')[0].delivery.antigravity.how, 'live');
});

test('someone who is stuck gets help from a teammate who sees the real files', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; await s.write('index.html', 'broken'); await s.write('index.html', await s.tool('request_assistance', { problem: 'It does not load', tried: 'everything' })); return 'done'; },
    ...Object.fromEntries(['claude-code', 'codex'].map((id) => [id, async (s, kind) => (kind === 'Help' ? `The cause is in "${await s.read('index.html')}"` : undefined)])),
  });
  const s = await go(r);
  assert.match(await r.out('index.html'), /The cause is in "broken"/);
  const [q] = sent(s, (m) => m.type === 'HELP_REQUEST');
  assert.ok(q.answered);
});

test('finished parts can be fetched in the middle of the work, and those who wait for them are told', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; const m = await s.news(); assert.match(m, /T1/); await s.tool('get_finished_work'); await s.write('index.html', `with ${await s.read('server.js')}`); return 'done'; },
  });
  const s = await go(r);
  assert.equal(await r.out('index.html'), 'with T1 by claude-code\n');
  assert.equal(sent(s, (m) => m.type === 'DEPENDENCY_READY')[0].from, 'claude-code');
});

test('someone who is blocked tells the others at once', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind, here) => { if (!/^Task T2/.test(kind)) return undefined; await here.begun(/^Task T1/); await s.tool('update_task', { status: 'blocked', note: 'I need the port of the server from Claude Code' }); await s.write('index.html', await s.news()); return 'done'; },
    'claude-code': async (s, kind) => { if (!/^Task T1/.test(kind)) return undefined; const m = await s.news(); assert.match(m, /port of the server/); await s.tool('send_message', { to: 'antigravity', text: 'The port is 4321.' }); await s.write('server.js', 'x'); return 'done'; },
  });
  const s = await go(r);
  assert.match(await r.out('index.html'), /4321/);
  assert.equal(sent(s, (m) => m.type === 'TASK_BLOCKED').length, 1);
});

test('two different decisions about the same thing are settled, and everybody hears the result', async (t) => {
  const r = await room(t, {
    codex: async (s, kind) => { if (/^Task T3/.test(kind)) { const a = await s.tool('save_decision', { title: 'storage', decision: 'SQLite', reason: 'safe writes' }); assert.match(a, /JSON file/); await s.write('tests/a.txt', `${await s.news()}`); return 'done'; } return undefined; },
    'claude-code': async (s, kind) => (kind === 'Two decisions' ? (assert.match(s.text, /JSON file[\s\S]*SQLite/), json({ agree: true, because: 'two writes at once lose data in a file' })) : undefined),
  });
  const s = await go(r);
  const valid = Object.values(s.notes).filter((n) => n.kind === 'decision' && n.status === 'active' && !n.old);
  assert.deepEqual(valid.map((n) => n.text), ['SQLite']);
  assert.match(await r.out('tests/a.txt'), /SQLite/);
});

test('when the two do not agree about a decision, a third one decides, and the reasons are kept', async (t) => {
  const r = await room(t, {
    codex: async (s, kind) => (/^Task T3/.test(kind) ? (await s.tool('save_decision', { title: 'storage', decision: 'SQLite', reason: 'safe writes' }), await s.write('tests/a.txt', 'x'), await s.wait(300), 'done') : undefined),
    'claude-code': async (s, kind) => (kind === 'Two decisions' ? json({ agree: false, because: 'nothing to install' }) : undefined),
    antigravity: async (s, kind) => (kind === 'Two decisions' ? (assert.match(s.text, /nothing to install/), json({ choice: 'old', because: 'the project is small' })) : undefined),
  });
  const s = await go(r);
  const valid = Object.values(s.notes).filter((n) => n.kind === 'decision' && n.status === 'active' && !n.old);
  assert.deepEqual(valid.map((n) => n.text), ['A JSON file']);
  assert.ok(Object.values(s.notes).some((n) => n.status === 'dropped' && /small/.test(n.why)));
});

test('tests that are finished before the part they test wait for it, and count only then', async (t) => {
  const run = async (dir) => { if (!(await read(dir, 'tests/T3.txt'))) return null; const ok = !!(await read(dir, 'server.js')); return { ok, command: 'npm test', output: ok ? 'ok 1' : 'not ok 1 - cannot find server.js', summary: ok ? 'passed' : 'failed' }; };
  const r = await room(t, { 'claude-code': async (s, kind, here) => { if (/^Task T1/.test(kind)) await until(() => here.state().tasks.T3.state === 'PENDING'); return undefined; } }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(!r.turns.some((x) => /^Fix/.test(x.kind)), 'nobody was sent to fix what was not wrong');
  assert.ok(s.tasks.T3.history.some((h) => h.to === 'PENDING' && /T1/.test(h.why)));
  assert.ok(s.merges.findIndex((m) => m.task === 'T1') < s.merges.findIndex((m) => m.task === 'T3'));
  assert.ok(s.checks.some((c) => c.task === 'T3' && c.ok), 'they were run again with the real part');
});

test('also when the plan did not say who needs whom, failing tests that name an unfinished file of a teammate wait for it', async (t) => {
  const plan = { ...PLAN, interfaces: [], tasks: PLAN.tasks.map((x) => ({ ...x, uses: [] })) };
  const run = async (dir) => { if (!(await read(dir, 'tests/T3.txt'))) return null; const ok = !!(await read(dir, 'server.js')); return { ok, command: 'npm test', output: ok ? 'ok 1' : "not ok 1 - tests/a.test.js\nError [ERR_MODULE_NOT_FOUND]: Cannot find module '../server.js' imported from tests/a.test.js", summary: ok ? 'passed' : 'failed' }; };
  const r = await room(t, { 'claude-code': async (s, kind, here) => { if (/^Task T1/.test(kind)) await until(() => here.state().tasks.T3.state === 'PENDING'); return undefined; } }, { plan, checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(!r.turns.some((x) => /^Fix/.test(x.kind)));
  assert.deepEqual(s.tasks.T3.after, ['T1']);
});

test('a part that is finished while the tests of another task run comes in first, and nobody is blamed for it', async (t) => {
  let r, began = 0;
  const merged = () => r.state().tasks.T1?.merged;
  const run = async (dir) => {
    if (!await read(dir, 'tests/T3.txt')) return null;
    if (await read(dir, 'server.js')) return { ok: true, command: 'npm test', output: 'ok 1', summary: '1 test passed.' };
    // These tests began without the server, and end when it has just become part of the project.
    began++;
    await until(merged);
    return { ok: false, command: 'npm test', output: "not ok 1 - Error: Cannot find module 'server.js'", summary: '1 of 1 tests failed.' };
  };
  r = await room(t, {
    codex: async (s, kind) => { if (/^Task T3/.test(kind)) await until(() => /REVIEW/.test(r.state().tasks.T1.state)); return undefined; },
    antigravity: async (s, kind) => { if (/^Review.* T1/.test(kind)) await until(() => began); return undefined; },
  }, { plan: { ...PLAN, tasks: [PLAN.tasks[0], PLAN.tasks[2]] }, checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(began, 1);
  assert.ok(!r.turns.some((x) => /^Fix/.test(x.kind)), `nobody had to fix anything: ${r.turns.map((x) => x.kind).join(', ')}`);
  assert.ok(!s.tasks.T3.history.some((h) => h.to === 'CHANGES_REQUIRED'));
  assert.equal(s.checks.findLast((c) => c.task === 'T3').ok, true);
});

test('a part whose tests fail is not merged, also when they fail for two reasons at the same time', async (t) => {
  // The page is not there yet, and the finished server has a mistake. The first must not hide the second.
  const run = async (dir) => {
    if (!(await read(dir, 'tests/T3.txt'))) return null;
    const server = await read(dir, 'server.js'), page = await read(dir, 'index.html');
    // Without the server nothing starts, so the first run does not even say that the page is missing as well.
    const wrong = !server ? ["Cannot find module '../server.js' imported from tests/a.test.js"] : [!page && "ENOENT: no such file or directory, open 'index.html'", !/fixed/.test(server) && 'not ok 2 - refuses an empty title: 201 !== 400'].filter(Boolean);
    return { ok: !wrong.length, command: 'npm test', output: wrong.join('\n') || 'ok', summary: wrong.length ? 'failed' : 'passed' };
  };
  const now = (here) => here.state().tasks;
  const r = await room(t, {
    'claude-code': async (s, kind, here) => { if (/^Task T1/.test(kind)) { await until(() => /REVIEW/.test(now(here).T3.state)); return undefined; } if (/^Task T4/.test(kind)) { await s.write('server.js', 'fixed\n'); return 'Fixed.'; } if (/^Review of T3/.test(kind)) await until(() => now(here).T1.merged); return undefined; },
    antigravity: async (s, kind, here) => { if (/^Task T2/.test(kind)) await until(() => now(here).T1.merged && (now(here).T3.merged || now(here).T3.state === 'PENDING')); if (/^Review of T3/.test(kind)) await until(() => now(here).T1.merged); return undefined; },
    codex: async (s, kind) => { if (/^Fix T3/.test(kind)) { await s.tool('report_problem', { about: 'server.js', problem: 'It takes an empty title.' }); return 'The tests are right.'; } return undefined; },
  }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  for (const m of s.merges.filter((m) => m.ok)) assert.notEqual(s.checks.findLast((c) => c.commit === m.commit)?.ok, false, `${m.task} was merged with failing tests`);
  assert.equal(await r.out('server.js'), 'fixed\n');
  assert.ok(!r.turns.some((x) => x.agent === 'antigravity' && /^Fix/.test(x.kind)), 'the page has nothing to do with it');
});

test('nobody gets work of others into their folder that has not passed its tests', async (t) => {
  let r, testing = false;
  const now = () => r.state().tasks;
  const run = async (dir) => {
    if (!(await read(dir, 'tests/T3.txt'))) return null;
    const fail = (output) => ({ ok: false, command: 'npm test', output, summary: 'failed' });
    if (!(await read(dir, 'server.js'))) return fail("Cannot find module '../server.js' imported from tests/a.test.js");
    if (await read(dir, 'index.html')) return { ok: true, command: 'npm test', output: 'ok', summary: 'passed' };
    // The approved tests were just put together with the server. While that is tried out, the page is finished.
    testing = true;
    await until(() => now().T2.commit);
    return fail("ENOENT: no such file or directory, open 'index.html'");
  };
  const later = async (s, kind) => { if (/^Review of T3/.test(kind)) await until(() => now().T1.merged); return undefined; };
  r = await room(t, {
    'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) await until(() => /REVIEW/.test(now().T3.state)); return later(s, kind); },
    antigravity: async (s, kind) => { if (/^Task T2/.test(kind)) await until(() => testing); return later(s, kind); },
  }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(s.merges.filter((m) => m.ok).map((m) => [m.task, m.files.map((f) => f.path)]), [['T1', ['server.js']], ['T2', ['index.html']], ['T3', ['tests/T3.txt']]]);
});

test('failing tests lead through their helper files to the part that is really wrong', async (t) => {
  const run = async (dir) => { if (!(await read(dir, 'tests/a.test.js'))) return null; const ok = /fixed/.test(await read(dir, 'store.js')); return { ok, command: 'npm test', output: ok ? 'ok 1' : 'not ok 1 - refuses an empty title\n  at tests/a.test.js:2:3\n201 !== 400', summary: ok ? 'passed' : 'failed' }; };
  const plan = { ...PLAN, tasks: [{ ...PLAN.tasks[0], files: ['server.js', 'store.js'] }, PLAN.tasks[1], PLAN.tasks[2]] };
  const r = await room(t, {
    'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) { await s.write('server.js', "import { add } from './store.js';\n"); await s.write('store.js', 'export const add = 1;\n'); return 'Done.'; } if (/^Task T4/.test(kind)) { assert.match(s.text, /201 !== 400/); await s.write('store.js', 'export const add = 2; // fixed\n'); return 'Fixed.'; } return undefined; },
    codex: async (s, kind, here) => { if (/^Task T3/.test(kind)) { await s.write('tests/helper.js', "import { start } from '../server.js';\n"); await s.write('tests/a.test.js', "import { app } from './helper.js';\n"); await until(() => here.state().tasks.T2.merged && here.state().tasks.T1.merged); return 'Done.'; } return /^Fix T3/.test(kind) ? 'I see nothing wrong in the tests.' : undefined; },
  }, { plan, checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(Object.values(s.tasks).filter((x) => x.fixes).map((x) => [x.fixes, x.owner]), [['T1', 'claude-code']]);
});

test('an interface that is settled during the work also says whose part the others wait for', async (t) => {
  const plan = { ...PLAN, interfaces: [] };
  const run = async (dir) => { if (!(await read(dir, 'tests/T3.txt'))) return null; const ok = !!(await read(dir, 'server.js')); return { ok, command: 'npm test', output: ok ? 'ok 1' : 'not ok 1 - 404 instead of 200', summary: ok ? 'passed' : 'failed' }; };
  const r = await room(t, { 'claude-code': async (s, kind, here) => {
    if (!/^Task T1/.test(kind)) return undefined;
    await s.tool('share_interface', { name: 'tasks API', content: 'GET /tasks' });
    await until(() => here.state().tasks.T3.state === 'PENDING');
    return undefined;
  }, codex: async (s, kind) => { if (/^Task T3/.test(kind) && !/GET \/tasks/.test(s.text)) await s.news(); return undefined; } }, { plan, checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(!r.turns.some((x) => /^Fix/.test(x.kind)));
  assert.deepEqual(s.tasks.T1.provides, ['tasks API']);
});

test('when the author and the reviewer do not agree, a third agent settles it', async (t) => {
  let looks = 0;
  const reviewers = async (s, kind) => {
    if (!/^Review of T2/.test(kind)) return undefined;
    if (/your word decides/.test(s.text)) { assert.match(s.text, /the standard says so/); return approve(s); }
    looks++;
    return problem(s, 'The title must be red');
  };
  const r = await room(t, { antigravity: async (s, kind) => (/^Fix T2/.test(kind) ? (await s.tool('answer_message', { id: s.text.match(/id "(m\d+)"/)[1], text: 'It must not be red, the standard says so.' }), 'Nothing had to change.') : undefined), 'claude-code': reviewers, codex: reviewers });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(looks, 2, 'the same reviewer looked twice');
  const last = s.reviews.filter((x) => x.task === 'T2').at(-1);
  assert.ok(last.settles && last.status === 'APPROVED');
});

test('when the same problem comes back after a fix, another agent takes a fresh look', async (t) => {
  const run = async (dir) => { const x = await read(dir, 'index.html'); return x ? { ok: /really/.test(x), command: 'npm test', output: 'not ok 1 - the list is shown', summary: 'the list is shown' } : null; };
  const other = async (s, kind) => (/^Task T2/.test(kind) ? (assert.match(s.text, /the list is shown/), await s.write('index.html', `${await s.read('index.html')} really`), 'done') : undefined);
  const r = await room(t, { antigravity: async (s, kind) => (/^Fix T2/.test(kind) ? (await s.write('index.html', 'fixed, or not'), 'fixed') : undefined), 'claude-code': other, codex: other }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.notEqual(s.tasks.T2.owner, 'antigravity');
  assert.equal(await r.out('index.html'), 'fixed, or not really');
});

test('while one part is reviewed, its author already builds the next one', async (t) => {
  const plan = { ...PLAN, tasks: [PLAN.tasks[0], { ...PLAN.tasks[0], id: 'T2', title: 'Login', files: ['login.js'], uses: [] }] };
  const slow = async (s, kind, here) => { if (/^Review of T1/.test(kind)) await here.ended(/^Task T2/); return undefined; };
  const r = await room(t, { antigravity: slow, codex: slow, 'claude-code': async (s, kind) => { if (/^Fix T1/.test(kind)) return 'x'; return undefined; } }, { plan, settings: { roles: { backend: 'claude-code' } } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  const review = r.turns.find((x) => /^Review of T1/.test(x.kind)), next = r.turns.find((x) => /^Task T2/.test(x.kind));
  assert.equal(next.agent, 'claude-code');
  assert.ok(next.to <= review.to, 'the second part was built before the first one was reviewed'); // both can happen in the same millisecond
  assert.deepEqual(s.tasks.T1.changed.map((f) => f.path), ['server.js']);
  assert.deepEqual(s.tasks.T2.changed.map((f) => f.path), ['login.js'], 'the parts stay apart');
});

test('a fix of an earlier part does not mix with the part that is being built', async (t) => {
  const plan = { ...PLAN, tasks: [PLAN.tasks[0], { ...PLAN.tasks[0], id: 'T2', title: 'Login', files: ['login.js'], uses: [] }] };
  let first = true;
  const review = async (s, kind, here) => { if (/^Review of T1/.test(kind) && first) { first = false; await here.wrote('claude-code', 'login.js'); return problem(s, 'No error handling', { file: 'server.js' }); } return undefined; };
  const seen = [];
  const r = await room(t, { antigravity: review, codex: review, 'claude-code': async (s, kind, here) => {
    if (/^Task T2/.test(kind)) { await s.write('login.js', 'login'); await until(() => here.state().reviews.some((x) => x.task === 'T1')); return 'done'; }
    if (/^Fix T1/.test(kind)) { seen.push(await s.read('login.js')); await s.write('server.js', 'handled'); return 'fixed'; }
    return undefined;
  } }, { plan, settings: { roles: { backend: 'claude-code' } } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual([await r.out('server.js'), await r.out('login.js')], ['handled', 'login']);
  assert.deepEqual(s.tasks.T1.changed.map((f) => f.path), ['server.js']);
});

test('what a reviewer could not try is accepted only when every file was read, and the user is told', async (t) => {
  const r = await room(t, each(async (s, kind) => (/^Review of T2/.test(kind) ? json({ status: 'PARTIALLY_VERIFIED', reviewedFiles: versions(s), issues: [], checked: ['read it'], notChecked: ['how it looks in a browser'] }) : undefined)));
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(s.run.result.notChecked.some((x) => /browser/.test(x)));
  assert.equal(new Set(s.reviews.filter((x) => x.task === 'T2').map((x) => x.by)).size, 2, 'a second one tried first');
});

test('when everybody has reached a limit, the work waits and goes on by itself', async (t) => {
  // The limit begins when all three are at work, so that it holds for all of them at the same time, on a slow computer too.
  let hit = 0;
  const r = await room(t, each(async (s, kind) => { if (/^Task/.test(kind) && hit < 3) { hit++; await until(() => hit === 3); throw Object.assign(new Error('usage limit reached'), { kind: 'limit', until: Date.now() + 4000 }); } return undefined; }), { settings: { backMs: 50 } });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.state().run.state === 'paused');
  assert.match(r.state().run.text, /limit/);
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
});

test('an open question of a task is discussed while the others already build', async (t) => {
  const plan = { ...PLAN, tasks: [...PLAN.tasks.map((x) => (x.id === 'T1' ? { ...x, open: 'How are lost writes avoided?' } : x)), { ...PLAN.tasks[0], id: 'T4', title: 'Login', files: ['login.js'], uses: [], open: 'How long is a session?' }] };
  const advice = (text) => async (s, kind, here) => (/^Suggestion for T1/.test(kind) ? (await here.begun(/^Task T1/), text) : /^Suggestion for T4/.test(kind) && s.agent === 'codex' ? 'One day is enough.' : undefined);
  const r = await room(t, { antigravity: advice('Nothing to add.'), codex: advice('Write to a new file and rename it.'), 'claude-code': async (s, kind, here) => { if (!/^Task T1/.test(kind)) return undefined; const m = await s.news(); await s.write('server.js', m); await here.message((x) => x.task === 'T4'); return 'done'; } }, { plan, settings: { depth: 'deep', roles: { backend: 'claude-code' } } });
  const s = await go(r);
  assert.match(await r.out('server.js'), /rename it/, 'advice for the task that is being built comes in the middle of it');
  assert.match(r.turns.find((x) => /^Task T4/.test(x.kind)).text, /One day is enough/, 'advice for a later task comes together with it');
  const list = sent(s, (m) => m.type === 'DESIGN_PROPOSAL' && m.task === 'T1');
  assert.deepEqual(list.map((m) => m.from), ['codex'], 'someone with nothing to say stays silent');
});

test('something the user adds for everybody in the middle becomes part of the plan at once', async (t) => {
  const r = await room(t, { ...each(async (s, kind, here) => {
    if (/^Task T[123]/.test(kind)) { await here.message((m) => m.type === 'ANSWER' && m.to.includes('user')); return undefined; }
    if (kind === 'The user adds something') return json({ answer: 'Codex adds the export.', changes: [{ task: 'T2', note: 'Show an export button.' }], new_tasks: [{ title: 'Export', kind: 'backend', owner: 'codex', goal: 'Export as CSV', files: ['export.js'], done_when: ['a file comes out'] }] });
    return undefined;
  }) });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.turns.filter((x) => /^Task/.test(x.kind)).length === 3);
  await r.team.say({ text: 'I also want to export everything.' });
  await r.team.finished;
  const s = r.state(), extra = Object.values(s.tasks).find((x) => x.title === 'Export');
  assert.equal(extra.state, 'VERIFIED');
  assert.ok(sent(s, (m) => m.to.includes('antigravity') && /export button/.test(m.text)).length === 1);
  assert.ok(sent(s, (m) => m.to.includes('user') && /Codex adds the export/.test(m.text)).length === 1);
});

test('the same content is tested once, and what changed is tested again', async (t) => {
  let n = 0;
  const r = await room(t, {}, { checks: { run: async () => ({ ok: true, command: 'npm test', output: 'ok', summary: `run ${++n}` }) }, files: { 'a.txt': 'one\n' } }), { team } = r, { repo } = team;
  await repo.snapshot();
  const save = async (text) => { await fs.writeFile(path.join(await repo.workspace('codex'), 'a.txt'), text); await repo.save('codex', 'x'); return repo.rev('agent/codex'); };
  const two = await save('two\n');
  assert.deepEqual([(await team.check(two)).summary, (await team.check(two)).summary], ['run 1', 'run 1']);
  assert.equal((await team.check(await save('three\n'))).summary, 'run 2');
  const back = await save('two\n'), c = await team.check(back);
  assert.notEqual(back, two);
  assert.deepEqual([c.summary, c.reused, c.commit], ['run 1', true, back], 'it is the content that counts, not the name of the version');
});

test('tests that failed before the team began are not held against its work', async (t) => {
  const run = async (dir) => { const bad = !!(await read(dir, 'server.js')).includes('new mistake'); return { ok: false, command: 'npm test', output: `not ok 1 - an old one\n${bad ? 'not ok 2 - a new one\n' : ''}# fail ${bad ? 2 : 1}`, summary: 'failed' }; };
  const r = await room(t, { 'claude-code': async (s, kind) => (/^Task T1/.test(kind) ? (await s.write('server.js', 'new mistake'), 'done') : /^Fix T1/.test(kind) ? (assert.match(s.text, /a new one/), await s.write('server.js', 'good'), 'done') : undefined) }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(await r.out('server.js'), 'good');
  assert.ok(!r.turns.some((x) => /^Fix T[23]/.test(x.kind)));
});

test('two agents that the user keeps apart do not write to each other, and the work is still checked and finished', async (t) => {
  const got = {}, said = (x) => x.catch((e) => e.message);
  const r = await room(t, {
    antigravity: async (s, kind) => {
      if (!/^Task T2/.test(kind)) return undefined;
      r.team.link({ a: 'claude-code', b: 'antigravity', on: false });
      got.one = await said(s.tool('send_message', { to: 'claude-code', text: 'Which port do you use?' }));
      got.ask = await said(s.tool('ask_agent', { to: 'claude-code', question: 'Which port?' }));
      got.all = await s.tool('send_message', { to: 'all', text: 'I use port 4321.' });
      got.help = await said(s.tool('request_assistance', { problem: 'It does not load', to: 'claude-code' }));
      got.any = await s.tool('request_assistance', { problem: 'It really does not load' });
      got.status = await s.tool('get_project_status');
      await s.write('index.html', 'x');
      return 'done';
    },
    codex: async (s, kind) => (kind === 'Help' ? 'Look at the path.' : undefined),
  });
  const s = await go(r), between = (types) => sent(s, (m) => types.includes(m.type) && m.from === 'antigravity' && m.to.includes('claude-code'));
  for (const x of [got.one, got.ask, got.help]) assert.match(x, /The user switched off messages between you and Claude Code/);
  assert.match(got.all, /^Sent as .*Claude Code did not get it/);
  assert.match(got.any, /Codex says:\nLook at the path/);
  assert.match(got.status, /between you and Claude Code/);
  assert.deepEqual(sent(s, (m) => m.text === 'I use port 4321.').map((m) => m.to), [['codex']]);
  assert.deepEqual(between(['DIRECT_MESSAGE', 'GROUP_MESSAGE', 'QUESTION', 'HELP_REQUEST']), []);
  assert.deepEqual(s.cut, ['antigravity claude-code']);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(Object.values(s.tasks).every((x) => x.merged && s.reviews.some((v) => v.task === x.id)), 'every part was reviewed');
});

test('a question that was asked before can still be answered, and connected again they write as before', async (t) => {
  const got = {};
  const r = await room(t, {
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; got.a = await s.tool('ask_agent', { to: 'claude-code', question: 'Which port?' }); r.team.link({ a: 'antigravity', b: 'claude-code', on: true }); got.b = await s.tool('send_message', { to: 'claude-code', text: 'Thank you, I use it.' }); await s.write('index.html', 'x'); return 'done'; },
    // At the desk, or at the end of its own part when the question came while it was building.
    'claude-code': async (s, kind) => (/^(Question|Open messages)$/.test(kind) ? (r.team.link({ a: 'antigravity', b: 'claude-code', on: false }), 'Port 4321.') : undefined),
  });
  const s = await go(r);
  assert.match(got.a, /4321/);
  assert.match(got.b, /^Sent as/);
  assert.deepEqual(s.cut, []);
});

test('a question to someone who cannot answer comes back at once with a way on', async (t) => {
  let a;
  const r = await room(t, { codex: async () => { throw Object.assign(new Error('not signed in'), { kind: 'signin' }); }, antigravity: async (s, kind) => (/^Task T2/.test(kind) ? (a = await s.tool('ask_agent', { to: 'codex', question: 'Which port?' }), await s.write('index.html', 'x'), 'done') : undefined) });
  const s = await go(r);
  assert.match(a, /Codex cannot answer now/);
  assert.equal(s.run.state, 'done', s.run.text);
});
});

test('the real tests of the project find a mistake, and the one who made it gets the exact failure', { skip: box.ok ? false : box.why }, async (t) => {
  const plan = { ...PLAN, commands: { test: 'node --test tests/tasks.test.mjs' }, tasks: [{ ...PLAN.tasks[0], files: ['tasks.mjs'] }, { ...PLAN.tasks[2], files: ['tests/'] }] };
  const r = await room(t, {
    'claude-code': async (s, kind) => {
      if (/^Task T1/.test(kind)) { await s.write('tasks.mjs', 'export const add = (list, title) => { list.push({ title }); return list; };\n'); return 'done'; }
      if (/^(Fix T1|Task T4)/.test(kind)) { assert.match(s.text, /refuses an empty title/); assert.match(s.text, /The test is right/); await s.write('tasks.mjs', "export const add = (list, title) => { if (!title) throw new Error('empty'); list.push({ title }); return list; };\n"); return 'fixed'; }
      return undefined;
    },
    codex: async (s, kind) => (/^Task T3/.test(kind) ? (await s.write('tests/tasks.test.mjs', `import { test } from 'node:test'; import assert from 'node:assert/strict'; import { add } from '../tasks.mjs';
test('adds a task', () => assert.equal(add([], 'a').length, 1));
test('refuses an empty title', () => assert.throws(() => add([], '')));
`), 'done') : /^Fix T3/.test(kind) ? 'The test is right. The mistake is in tasks.mjs.' : undefined),
  }, { plan, checks: new Checks({ box }) });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(s.checks.some((c) => !c.ok && !c.skipped && /refuses an empty title/.test(c.summary)), JSON.stringify(s.checks));
  assert.equal(s.checks.at(-1).summary, '2 tests passed.');
  assert.match(await r.out('tasks.mjs'), /empty/);
});

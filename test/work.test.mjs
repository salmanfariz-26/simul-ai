// The whole team at work, with practice agents: scripts that play the three developers. The team, the messages, the
// copies of the project, the merging and the checks are the real ones.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { approve, DONE, go, json, PLAN, room, until, versions, wait } from './fakes/team.mjs';

describe('a team', { concurrency: 4 }, () => {
test('three agents propose, compare, plan, build at the same time, review each other and deliver one project', async (t) => {
  let open = 0, most = 0;
  const slow = async (s, kind, here) => { if (!/^Task/.test(kind)) return undefined; most = Math.max(most, ++open); await until(() => here.turns.filter((x) => /^Task/.test(x.kind)).length === 3); await s.wait(20); open--; return undefined; };
  const r = await room(t, { antigravity: slow, 'claude-code': slow, codex: slow });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(Object.values(s.tasks).map((t) => [t.id, t.owner, t.state, !!t.merged]), [['T1', 'claude-code', 'VERIFIED', true], ['T2', 'antigravity', 'VERIFIED', true], ['T3', 'codex', 'VERIFIED', true]]);
  assert.equal(most, 3, 'all three were building at the same moment');
  assert.ok(s.reviews.every((x) => x.by !== s.tasks[x.task].owner), 'nobody approves their own work');
  assert.deepEqual([await r.out('server.js'), await r.out('index.html'), await r.out('tests/T3.txt')], ['T1 by claude-code\n', 'T2 by antigravity\n', 'T3 by codex\n']);
  assert.equal(r.turns.filter((t) => t.kind === 'Plan').length, 1);
  assert.equal(r.turns.find((t) => t.kind === 'Plan').agent, 'claude-code', 'the one whose proposal had the most support');
  assert.match(r.turns.find((t) => /^Task T2/.test(t.kind)).text, /GET \/tasks gives a list/, 'the interface comes with the task');
  assert.match(r.turns.find((t) => /^Task T2/.test(t.kind)).text, /JSON file/);
});

test('a question to a teammate is answered from the real files while both go on working', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind, here) => { if (!/^Task T2/.test(kind)) return undefined; await here.wrote('claude-code', 'server.js'); const a = await s.tool('ask_agent', { to: 'claude-code', question: 'Which port?' }); await s.write('index.html', a); return 'done'; },
    'claude-code': async (s, kind, here) => {
      if (/^Task T1/.test(kind)) { await s.write('server.js', 'port 4321\n'); await here.ended(/^Question/); return 'done'; }
      if (kind === 'Question') { await s.tool('answer_message', { id: s.text.match(/\[(m\d+)/)[1], text: `It is ${await s.read('server.js')}` }); return 'answered'; }
      return undefined;
    },
  });
  const s = await go(r);
  assert.match(await r.out('index.html'), /port 4321/, 'the answer came from work that was not merged yet');
  const q = Object.values(s.messages).find((m) => m.type === 'QUESTION');
  assert.deepEqual([q.from, q.to, q.task], ['antigravity', ['claude-code'], 'T2']);
  assert.equal(s.messages[q.answered].from, 'claude-code');
  const build = r.turns.find((t) => /^Task T1/.test(t.kind)), answer = r.turns.find((t) => t.kind === 'Question');
  assert.ok(answer.from < build.to, 'the work of the one who was asked did not stop');
});

test('a message changes what a running teammate builds', async (t) => {
  const r = await room(t, {
    'claude-code': async (s, kind, here) => { if (!/^Task T1/.test(kind)) return undefined; await here.begun(/^Task T3/); await s.tool('send_message', { to: 'codex', text: 'The field is called "done", not "finished".' }); await s.write('server.js', 'x'); return 'done'; },
    codex: async (s, kind) => { if (!/^Task T3/.test(kind)) return undefined; const m = await s.news(); await s.write('tests/a.txt', m.includes('"done"') ? 'done' : 'finished'); return 'done'; },
  });
  const s = await go(r);
  assert.equal(await r.out('tests/a.txt'), 'done');
  const m = Object.values(s.messages).find((x) => x.from === 'claude-code' && x.to.includes('codex') && /field/.test(x.text));
  assert.equal(m.delivery.codex.how, 'live');
});

test('an interface that changes reaches everyone who built on the old one', async (t) => {
  const r = await room(t, {
    'claude-code': async (s, kind, here) => { if (!/^Task T1/.test(kind)) return undefined; await here.begun(/^Task T2/); await s.tool('share_interface', { name: 'tasks API', content: 'GET /api/tasks gives a list' }); await s.write('server.js', 'x'); return 'done'; },
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; const m = await s.news(); await s.write('index.html', m); return 'done'; },
  });
  const s = await go(r);
  assert.match(await r.out('index.html'), /GET \/api\/tasks/);
  assert.equal(s.interfaces['tasks API'].version, 2);
});

test('a problem found in a review is fixed and checked again before the work counts', async (t) => {
  const seen = [];
  const r = await room(t, {
    antigravity: async (s, kind) => (/^Fix T2/.test(kind) ? (seen.push(s.text), await s.write('index.html', 'fixed\n'), 'Fixed.') : undefined),
    codex: async (s, kind) => (/^Review of T2/.test(kind) && !/fixed/.test(await s.read('index.html')) ? json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'index.html', line: 1, description: 'The list is never shown', recommendation: 'call load()' }], checked: [], notChecked: [] }) : undefined),
    'claude-code': async (s, kind) => (/^Review of T2/.test(kind) && !/fixed/.test(await s.read('index.html')) ? json({ status: 'CHANGES_REQUIRED', reviewedFiles: versions(s), issues: [{ severity: 'major', file: 'index.html', line: 1, description: 'The list is never shown', recommendation: 'call load()' }], checked: [], notChecked: [] }) : undefined),
  });
  const s = await go(r);
  assert.match(seen[0], /The list is never shown/);
  assert.equal(await r.out('index.html'), 'fixed\n');
  assert.deepEqual(s.reviews.filter((x) => x.task === 'T2').map((x) => x.status), ['CHANGES_REQUIRED', 'APPROVED']);
  assert.ok(s.tasks.T2.history.some((h) => h.to === 'CHANGES_REQUIRED'));
});

test('failing tests send the work back before anyone spends time on a review', async (t) => {
  const run = async (dir) => { const t = await fs.readFile(path.join(dir, 'server.js'), 'utf8').catch(() => ''); return /broken/.test(t) ? { ok: false, command: 'npm test', output: 'not ok 1 - answers', summary: '1 of 1 failed' } : { ok: true, command: 'npm test', output: 'ok', summary: '1 of 1 passed' }; };
  const r = await room(t, { 'claude-code': async (s, kind) => { if (/^Task T1/.test(kind)) { await s.write('server.js', 'broken'); return 'done'; } if (/^Fix T1/.test(kind)) { assert.match(s.text, /not ok 1 - answers/); await s.write('server.js', 'good'); return 'fixed'; } return undefined; } }, { checks: { run } });
  const s = await go(r);
  assert.equal(s.run.state, 'done');
  assert.equal(await r.out('server.js'), 'good');
  assert.equal(s.reviews.filter((x) => x.task === 'T1').length, 1);
});

test('when an agent reaches its limit in the middle of a task, another one goes on with what is there', async (t) => {
  let hit = false;
  const r = await room(t, {
    codex: async (s, kind) => { if (hit) throw Object.assign(new Error('usage limit reached'), { kind: 'limit' }); if (!/^Task T3/.test(kind)) return undefined; await s.write('tests/half.txt', 'half by codex\n'); hit = true; throw Object.assign(new Error('usage limit reached'), { kind: 'limit', until: Date.now() + 3600e3 }); },
    antigravity: async (s, kind) => (/^Task T3/.test(kind) ? (await s.write('tests/half.txt', `${await s.read('tests/half.txt')}whole by antigravity\n`), 'done') : undefined),
    'claude-code': async (s, kind) => (/^Task T3/.test(kind) ? (await s.write('tests/half.txt', `${await s.read('tests/half.txt')}whole by claude-code\n`), 'done') : undefined),
  });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.match(await r.out('tests/half.txt'), /half by codex\nwhole by (antigravity|claude-code)/);
  assert.equal(s.agents.codex.state, 'limit');
  assert.notEqual(s.tasks.T3.owner, 'codex');
  assert.match(r.turns.find((t) => /^Task T3/.test(t.kind) && t.agent !== 'codex').text, /Codex started this task.*limit/s);
});

test('a short breakdown of the connection is tried again, and a program that crashed goes on where it was', async (t) => {
  let n = 0;
  const r = await room(t, { codex: async (s, kind) => { if (!/^(Task T3|Go on)/.test(kind)) return undefined; n++; if (n === 1) throw Object.assign(new Error('overloaded'), { kind: 'busy' }); if (n === 2) throw Object.assign(new Error('died'), { kind: 'gone' }); await s.write('tests/x.txt', kind); return 'done'; } });
  const s = await go(r);
  assert.equal(s.run.state, 'done');
  assert.equal(await r.out('tests/x.txt'), 'Go on');
  assert.equal(s.tasks.T3.owner, 'codex');
});

test('while there is almost no room on the disk everything waits, and it goes on by itself', async (t) => {
  let left = 5e9;
  const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind)) left = 40e6; return undefined; } }, { settings: { roomMs: 20 } });
  r.team.free = async () => left;
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.state().run.why === 'disk');
  assert.equal(r.state().run.state, 'paused');
  assert.match(r.state().run.text, /40 MB/);
  await until(() => r.turns.every((x) => x.to));
  const { length } = r.turns;
  await assert.rejects(r.team.resume(), /40 MB/, 'who presses Continue hears it too');
  await wait(150);
  assert.deepEqual([r.turns.length, r.state().run.why], [length, 'disk'], 'nobody begins anything');
  await assert.rejects(r.team.start({ request: 'More.' }), /still working/);
  left = 5e9;
  await r.team.finished;
  const s = r.state();
  assert.equal(s.run.state, 'done', s.run.text);
  assert.ok(Object.values(s.tasks).every((x) => !x.not?.length && !x.lost), 'nobody is blamed for it');
  left = 40e6;
  await assert.rejects(r.team.start({ request: 'More.' }), /40 MB/, 'a new instruction hears it at once');
});

test('a step that failed because the disk was full is done again when there is room, by the same agent', async (t) => {
  let n = 0, saves = 0;
  const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind) && ++n === 1) throw new Error('ENOSPC: no space left on device, write'); return undefined; } }, { settings: { roomMs: 20 } }), { repo } = r.team, { git } = repo;
  // Git finds it out only when it saves what Claude Code made.
  repo.git = (args, o) => (args[0] === 'commit' && /^T1/.test(args.at(-1)) && ++saves === 1 ? Promise.reject(new Error('git commit: fatal: unable to write loose object file: No space left on device')) : git.call(repo, args, o));
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual([s.tasks.T3.owner, s.tasks.T1.owner, saves > 1], ['codex', 'claude-code', true]);
  assert.ok(s.log.every((l) => !/could not be finished/.test(l.text)));
  assert.equal(await r.out('server.js'), 'T1 by claude-code\n');
});

test('when the history of a project cannot be saved the work waits, the user hears why, and nothing of it is lost', async (t) => {
  let broken = null;
  const r = await room(t, { codex: async (s, kind) => { if (/^Task T3/.test(kind) && !broken) { broken = r.team.store.handle.appendFile; r.team.store.handle.appendFile = async () => { throw new Error('ENOSPC: no space left on device, write'); }; } return undefined; } }, { settings: { roomMs: 20 } });
  r.team.store.again = 20;
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.state().run.why === 'disk');
  assert.match(r.state().run.text, /cannot be saved.*ENOSPC/s);
  r.team.store.handle.appendFile = broken;
  await r.team.finished;
  assert.equal(r.state().run.state, 'done', r.state().run.text);
  await r.close();
  const again = await room(t, {}, { dir: r.dir });
  assert.deepEqual([again.state().run.state, again.state().merges.length], ['done', r.state().merges.length]);
});

test('two agents that changed the same lines solve it together, and nothing is lost', async (t) => {
  const plan = { ...PLAN, tasks: PLAN.tasks.slice(0, 2).map((t, i) => ({ ...t, files: [`own${i}.txt`] })) };
  const line = (id) => async (s, kind) => {
    if (/^Task/.test(kind)) { await s.write(`own${id}.txt`, 'x'); await s.write('shared.txt', `start\nby ${s.agent}\nend\n`); return 'done'; }
    if (kind === 'Conflict') { const t = await s.read('shared.txt'); assert.match(t, /<<<<<<</); await s.write('shared.txt', t.replace(/^(<{7}|={7}|>{7}).*\n/gm, '')); return 'both are in'; }
    return undefined;
  };
  const r = await room(t, { 'claude-code': line(0), antigravity: line(1) }, { plan, files: { 'shared.txt': 'start\nmiddle\nend\n' } });
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  const text = await r.out('shared.txt');
  assert.match(text, /by claude-code/);
  assert.match(text, /by antigravity/);
});

test('a plan that cannot work is sent back once with the reasons', async (t) => {
  let first = true;
  const r = await room(t, { 'claude-code': async (s, kind) => { if (kind === 'Plan') { first = false; return json({ ...PLAN, tasks: [{ ...PLAN.tasks[0], needs: ['T9'] }] }); } if (kind === 'Plan again') { assert.match(s.text, /T9, which does not exist/); return json(PLAN); } return undefined; } });
  assert.equal((await go(r)).run.state, 'done');
  assert.equal(first, false);
});

test('something the user asked for that is missing at the end becomes a new task', async (t) => {
  let looks = 0;
  const check = async (s, kind) => { if (!/^Final check/.test(kind)) return undefined; return ++looks === 1 ? json({ requirements: [{ text: 'delete a task', met: 'no', proof: 'there is no button' }], issues: [{ severity: 'major', task: 'T2', file: 'index.html', description: 'No way to delete a task', recommendation: 'add a button' }], summary: 'almost', how_to_use: '' }) : DONE; };
  const r = await room(t, { antigravity: check, 'claude-code': check, codex: check });
  const s = await go(r);
  assert.equal(s.run.state, 'done');
  assert.equal(looks, 2);
  const extra = Object.values(s.tasks).find((t) => /delete a task/i.test(t.goal));
  assert.deepEqual([extra.owner, extra.state], ['antigravity', 'VERIFIED']);
});

test('a review that cannot be read is asked for again, and never becomes an approval', async (t) => {
  const bad = async (s, kind) => (/^Review( of| again)/.test(kind) ? 'Looks good to me!' : undefined);
  const r = await room(t, { antigravity: bad, 'claude-code': bad, codex: bad });
  const s = await go(r);
  assert.equal(s.run.state, 'incomplete');
  assert.ok(s.reviews.length && s.reviews.every((x) => x.status === 'VERIFICATION_FAILED'));
  assert.ok(Object.values(s.tasks).every((t) => t.state !== 'VERIFIED' && !t.merged));
  assert.equal(await r.out('server.js'), null, 'unchecked work is not put into the folder of the user');
});

test('a reviewer who gives no answer in time has approved nothing, and somebody else looks at the work', async (t) => {
  let slow;
  const play = async (s, kind) => { if (/^Review of T1/.test(kind)) { slow ??= s.agent; if (s.agent === slow) await s.wait(60000); } return undefined; };
  const r = await room(t, { antigravity: play, codex: play }, { settings: { deskMs: 700 } }), s = await go(r), other = slow === 'codex' ? 'antigravity' : 'codex';
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual(s.reviews.filter((x) => x.task === 'T1').map((x) => [x.by, x.status]), [[slow, 'REVIEW_TIMEOUT'], [other, 'APPROVED']]);
  assert.equal(r.turns.filter((x) => x.agent === slow && /^Review of T1|^Go on/.test(x.kind)).length, 1, 'while somebody else is there, nobody waits for a second try');
});

test('when one part cannot be done, what does not need it is finished, and the project does not count as done', async (t) => {
  const plan = { ...PLAN, tasks: [...PLAN.tasks, { id: 'T4', title: 'Guide', kind: 'docs', owner: 'codex', goal: 'A guide', files: ['guide.md'], needs: ['T1'], uses: [], done_when: ['it is there'] }] };
  const no = async (s, kind) => { if (/^Task T1/.test(kind)) throw new Error('This cannot be built.'); return undefined; };
  const r = await room(t, { antigravity: no, 'claude-code': no, codex: no }, { plan }), s = await go(r);
  assert.equal(s.run.state, 'incomplete');
  assert.match(s.run.text, /T1 Server, T4 Guide could not be finished.*This cannot be built/);
  assert.deepEqual(Object.values(s.tasks).map((x) => [x.id, x.state, !!x.merged]), [['T1', 'FAILED', false], ['T2', 'VERIFIED', true], ['T3', 'VERIFIED', true], ['T4', 'SKIPPED', false]]);
  assert.equal(new Set(r.turns.filter((x) => /^Task T1/.test(x.kind)).map((x) => x.agent)).size, 3, 'everybody tried it once');
  assert.equal(await r.out('index.html'), null, 'half a project is not put into the folder of the user');
});

test('a run can be stopped and continued later, also after simul ai was closed', async (t) => {
  const hold = async (s, kind) => { if (/^Task/.test(kind)) { await s.write(`${s.agent}.txt`, 'started\n'); await s.wait(60000); } return undefined; };
  const r = await room(t, { antigravity: hold, 'claude-code': hold, codex: hold });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => Object.values(r.state().agents).filter((a) => a.doing.work).length === 3 && r.turns.filter((t) => /^Task/.test(t.kind)).length === 3);
  await wait(50);
  await r.team.stop();
  assert.equal(r.state().run.state, 'stopped');
  await r.close();
  const again = await room(t, {}, { dir: r.dir });
  assert.equal(again.state().run.state, 'stopped');
  await again.team.resume();
  await again.team.finished;
  assert.equal(again.state().run.state, 'done', again.state().run.text);
  assert.ok(!again.turns.some((t) => t.kind === 'Proposal' || t.kind === 'Plan'), 'what was settled is not asked again');
  assert.equal(await again.out('codex.txt'), 'started\n', 'the work so far was kept');
});

test('the user can say something to a working agent, and it counts for the whole project', async (t) => {
  const r = await room(t, {
    antigravity: async (s, kind) => { if (!/^Task T2/.test(kind)) return undefined; const m = await s.news(); await s.write('index.html', /green/.test(m) ? 'green' : 'blue'); return 'done'; },
  });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.turns.some((x) => /^Task T2/.test(x.kind)));
  await r.team.say({ to: 'antigravity', text: 'Make it green, please.' });
  await r.team.finished;
  assert.equal(await r.out('index.html'), 'green');
  assert.match(r.turns.find((t) => t.kind === 'Final check').text, /Make it green/);
});

test('a budget stops the work in time, and the user can allow more', async (t) => {
  const r = await room(t, {}, { settings: { turns: 5 } });
  await r.team.start({ request: 'Build it.', mode: 'team' });
  await until(() => r.state().run.state === 'paused');
  assert.match(r.state().run.text, /5/);
  await r.team.allow({ turns: 100 });
  await r.team.finished;
  assert.equal(r.state().run.state, 'done');
});

test('without any agent that can work nothing starts, and the user is told why', async (t) => {
  const no = async () => { throw Object.assign(new Error('not signed in'), { kind: 'signin' }); };
  const r = await room(t, { antigravity: no, 'claude-code': no, codex: no });
  const s = await go(r);
  assert.equal(s.run.state, 'failed');
  assert.match(s.run.text, /sign/i);
});

test('files with secrets stay with the user, everybody knows it, and the user can give one of them to the team', async (t) => {
  const files = { 'a.js': 'x', '.env': 'KEY=1', 'src/config.js': `const k = 'sk-ant-api03-${'a1B2'.repeat(12)}';`, '.simulignore': 'customers.csv\n', 'customers.csv': 'Dana' };
  let given;
  const r = await room(t, {
    'claude-code': async (s, kind, here) => {
      if (!/^Task T1/.test(kind)) return undefined;
      const before = await s.read('src/config.js');
      given = r.team.share('src/config.js');
      const m = await s.news();
      await s.tool('get_finished_work');
      await s.write('server.js', JSON.stringify([before, /get_finished_work/.test(m) && m.includes('src/config.js'), (await s.read('src/config.js'))?.slice(0, 7), await s.read('.env')]));
      return 'done';
    },
  }, { files });
  const s = await go(r);
  await given;
  assert.equal(await r.out('server.js'), JSON.stringify([null, true, 'const k', null]));
  assert.deepEqual(s.kept.map((f) => [f.path, !!f.give]), [['.env', true], ['customers.csv', false]]);
  assert.deepEqual(s.given, ['src/config.js']);
  for (const kind of [/^Proposal/, /^Task T1/]) assert.match(r.turns.find((x) => kind.test(x.kind)).text, /stay with the user.*\.env.*src\/config\.js/s, 'nobody makes them new by mistake');
  await assert.rejects(r.team.share('customers.csv'), /simulignore/);
  await assert.rejects(r.team.share('../other/.env'), /not one of/);
  assert.equal(await r.out('customers.csv'), 'Dana');
  // It still counts after a restart.
  await r.close();
  const again = await room(t, {}, { dir: r.dir });
  assert.deepEqual(again.state().given, ['src/config.js']);
  assert.ok((await again.team.repo.snapshot()).left.every((l) => l.path !== 'src/config.js'));
});

test('an agent hears that a private file it made is not part of the project, once', async (t) => {
  const r = await room(t, {
    'claude-code': async (s, kind) => {
      if (/^Task T1/.test(kind)) { await s.write('server.js', 'x'); await s.write('.env', 'PORT=1'); return 'done'; }
      if (kind === 'Not saved') { await s.write('.env.example', 'PORT='); return 'There is an example now.'; }
      return undefined;
    },
  });
  const s = await go(r);
  assert.equal(s.run.state, 'done');
  const told = r.turns.filter((x) => x.kind === 'Not saved');
  assert.deepEqual([told.length, /^- \.env$/m.test(told[0]?.text)], [1, true]);
  assert.deepEqual([await r.out('.env'), await r.out('.env.example')], [null, 'PORT=']);
  assert.ok(s.log.some((l) => /Claude Code.*\.env/.test(l.text)), 'the user hears it too');
});

// The plan names two files for the server, and its developer only makes one of them.
const TWO = { ...PLAN, tasks: PLAN.tasks.map((x) => (x.id === 'T1' ? { ...x, files: ['server.js', 'settings.json', 'src/*.css', 'server.js/'] } : x)) };

test('a file that the plan names and nobody made is asked for once', async (t) => {
  const r = await room(t, { 'claude-code': async (s, kind) => { if (kind !== 'Planned files') return undefined; await s.write('settings.json', '{}'); return 'It is there now.'; } }, { plan: TWO });
  const s = await go(r), asked = r.turns.filter((x) => x.kind === 'Planned files');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual([asked.length, asked[0]?.agent, asked[0]?.text.match(/^- .*$/gm)], [1, 'claude-code', ['- settings.json']]);
  assert.deepEqual([await r.out('settings.json'), s.tasks.T1.unmade || []], ['{}', []]);
});

test('when it stays away, the work counts only when a reviewer says that it is not needed', async (t) => {
  const seen = [], review = async (s, kind) => {
    if (!/^Review of T1|^Review again/.test(kind)) return undefined;
    const files = versions(s);
    if (files.length) seen.push(files);
    // It approves, but says nothing about the file that is not there. That does not count.
    return approve(s, seen.length === 1 ? { reviewedFiles: files.filter((f) => f.version !== 'missing') } : { reviewedFiles: seen[0] });
  };
  const r = await room(t, { 'claude-code': async (s, kind) => (kind === 'Planned files' ? 'The settings are in server.js, so it is not needed.' : undefined), antigravity: review, codex: review }, { plan: TWO });
  const s = await go(r), about = r.turns.find((x) => /^Review of T1/.test(x.kind)).text;
  assert.equal(s.run.state, 'done', s.run.text);
  assert.match(about, /^- settings\.json \(version missing/m);
  assert.match(about, /not needed/, 'the reviewer hears why it is not there');
  assert.ok(r.turns.some((x) => x.kind === 'Review again' && /settings\.json/.test(x.text)), 'an approval that leaves it out is not taken');
  assert.deepEqual(s.tasks.T1.unmade, ['settings.json']);
  assert.ok(s.log.some((l) => /Claude Code.*settings\.json/.test(l.text)), 'the user hears it');
  assert.equal(s.reviews.findLast((x) => x.task === 'T1').files.find((f) => f.path === 'settings.json').seen, true);
});
});

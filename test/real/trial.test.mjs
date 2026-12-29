// The live integration test and the comparison with the real programs, but with pretend models on this computer. So the
// way that a live run takes is tried out from the start of the programs to the evidence, without an account and without
// cost. It never runs by itself: npm run test:real
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findProgram } from '../../agents/find.mjs';
import { AGENTS } from '../../agents/index.mjs';
import { Checks } from '../../team/checks.mjs';
import { Tools } from '../../team/tools.mjs';
import { ROLES } from '../../trial/app.mjs';
import { alone, role } from '../../trial/practice.mjs';
import { run, SETUPS } from '../../trial/run.mjs';
import { actors, pretendModels } from '../fakes/models.mjs';

const base = process.env.SIMUL_TEST_DIR || path.join(homedir(), '.simul-test');
const files = await Promise.all(AGENTS.map(async (Kind) => process.env[Kind.override] || findProgram(Kind.program)));
const none = AGENTS.filter((_, i) => !files[i]).map((Kind) => Kind.program);

for (const setup of ['S', 'E', 'A', 'B', 'C']) test(`${SETUPS[setup].title}, as real programs with pretend models, from the start to the evidence`, { skip: none.length ? `not installed: ${none.join(', ')}` : false, timeout: 240000 }, async (t) => {
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.realpath(await fs.mkdtemp(path.join(base, `trial-${setup}-`))), at = path.join(dir, 'trial'), ids = SETUPS[setup].agents, team = ids.length > 1;
  const { brain, odd } = actors(team
    ? { play: (me, text, steps) => role(me, text, steps, ids, SETUPS[setup].small), folderOf: (me, desk) => path.join(at, 'team', 'work', `${me}${desk ? '-desk' : ''}`) }
    : { play: (me, text, steps) => alone(steps), folderOf: () => path.join(at, 'project'), starts: /Build a small task management app/ });
  const models = await pretendModels(brain), tools = new Tools({ handlers: {} }), server = http.createServer((q, r) => tools.serve(q, r)), checks = new Checks();
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  tools.url = `http://127.0.0.1:${server.address().port}/mcp`;
  t.after(async () => { await checks.close(); models.close(); server.close(); server.closeAllConnections(); if (!process.env.SIMUL_KEEP) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); });
  const agents = await Promise.all(AGENTS.map(async (Kind, i) => {
    const home = path.join(dir, 'homes', Kind.id);
    await fs.mkdir(path.join(home, '.codex'), { recursive: true });
    return new Kind({ path: files[i], home, state: path.join(dir, 'state', Kind.id), key: 'pretend-key', env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex'), ...models.env } });
  }));
  const known = await Promise.all(agents.map(async (a) => ({ id: a.id, title: a.title, version: await a.getVersion(), state: 'ready', pays: 'key', plan: '' })));
  const r = await run(setup, { agents, known, kind: 'pretend', dir: at, tools, checks, settings: { ms: 200000, ...(team ? { roles: ROLES } : {}) } });

  assert.equal(r.state, 'done', `${r.text}\n${JSON.stringify(odd)}`);
  assert.deepEqual(r.accepted.criteria.filter((c) => c.ok === false), []);
  assert.deepEqual([...new Set(r.machine.started.map((p) => p.agent))].sort(), [...ids].sort(), 'the programs were seen running');
  assert.ok(r.machine.memory > 100);
  assert.ok(r.numbers.tokens?.total > 0 || r.numbers.silent.length);
  if (!team) return assert.equal(r.numbers.turns, 1);
  const not = r.evidence.points.filter((p) => p.shown === false).map((p) => p.id);
  assert.deepEqual(not.filter((id) => id !== 'works'), ['signin', 'models'], JSON.stringify(r.evidence.points.filter((p) => !p.shown), null, 1));
  return assert.equal(r.evidence.complete, false, 'pretend models are no live run');
});

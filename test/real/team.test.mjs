// The example with the three real programs, Antigravity, Claude Code and Codex, working as a team. Their model services
// are pretend ones on this computer that play the parts of example/team.mjs, so this uses no account, no plan and no
// money. What it proves: the real programs, started by simul ai, talk to each other through it, write at the same time
// in folders of their own, and what one of them says decides what the other one writes. What it does not prove: how
// good real models are at it.
// It never runs by itself: npm run test:real
import assert from 'node:assert/strict';
import { promises as fs, readdirSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findProgram } from '../../agents/find.mjs';
import { AGENTS } from '../../agents/index.mjs';
import { openBox } from '../../box/box.mjs';
import { part, REQUEST } from '../../example/team.mjs';
import { Checks } from '../../team/checks.mjs';
import { Team } from '../../team/team.mjs';
import { Tools } from '../../team/tools.mjs';
import { actors, pretendModels } from '../fakes/models.mjs';
import { studio } from '../fakes/team.mjs';

const base = process.env.SIMUL_TEST_DIR || path.join(homedir(), '.simul-test');
const files = await Promise.all(AGENTS.map(async (Kind) => process.env[Kind.override] || findProgram(Kind.program)));
const none = AGENTS.filter((_, i) => !files[i]).map((Kind) => Kind.program);

// far: this one runs on a second computer. Here that is a second home on this one, with the real encrypted line between
// them: files, messages and tool calls all go through it.
for (const far of ['', 'codex']) test(`the three real programs build the task manager together${far ? ', one of them on another computer' : ''}`, { skip: none.length ? `not installed: ${none.join(', ')}` : false, timeout: 240000 }, async (t) => {
  const codex = far ? 'codex-on-studio' : 'codex';
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.realpath(await fs.mkdtemp(path.join(base, 'team-'))), project = path.join(dir, 'project');
  await fs.mkdir(project);

  // The folder that a conversation works in, on this computer or on the other one.
  const lent = path.join(dir, 'studio', 'lent'), folderOf = (me, desk) => path.join(me === far ? path.join(lent, readdirSync(lent)[0]) : path.join(dir, 'simul'), 'work', `${me === far ? codex : me}${desk ? '-desk' : ''}`);
  const { brain, odd } = actors({ play: part, folderOf }), models = await pretendModels(brain);

  const tools = new Tools({ handlers: {} }), server = http.createServer((q, r) => tools.serve(q, r));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  tools.url = `http://127.0.0.1:${server.address().port}/mcp`;
  const agents = await Promise.all(AGENTS.map(async (Kind, i) => {
    const home = path.join(dir, 'homes', Kind.id);
    await fs.mkdir(path.join(home, '.codex'), { recursive: true });
    return new Kind({ path: files[i], home, state: path.join(dir, 'state', Kind.id), key: 'pretend-key', env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex'), ...models.env } });
  }));
  const two = far ? await studio({ dir, tools, agents: agents.filter((a) => a.id === far) }) : null;
  const checks = new Checks({ box: await openBox() });
  const team = await Team.open({ dir: path.join(dir, 'simul'), project, agents: agents.map((a) => (a.id === far ? two.computers.agent(codex) : a)), tools, checks, home: homedir(), title: 'Task manager' });
  t.after(async () => { await team.close(); await two?.close(); await checks.close(); models.close(); server.close(); server.closeAllConnections(); if (!process.env.SIMUL_KEEP) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); });

  await team.start({ request: REQUEST, mode: 'team' });
  await team.finished;
  const s = team.state, said = Object.values(s.messages), events = team.store.events();
  assert.equal(s.run.state, 'done', `${s.run.text}\n${JSON.stringify(odd)}`);
  assert.deepEqual(odd, []);

  // Real work at the same time.
  const turn = (agent, task) => { const i = events.findIndex((e) => e.type === 'turn' && e.agent === agent && e.task === task && e.seat === 'work'); return { from: events[i].at, to: events.slice(i).find((e) => e.type === 'turn-end' && e.agent === agent && e.seat === 'work').at }; };
  const all = [turn('claude-code', 'T1'), turn('antigravity', 'T2'), turn(codex, 'T3')], both = Math.min(...all.map((x) => x.to)) - Math.max(...all.map((x) => x.from));
  assert.ok(both > 0, 'all three worked at the same moment');

  // Real talk between the real programs, and what it changed.
  assert.ok(said.some((m) => m.type === 'QUESTION' && m.from === 'antigravity' && m.to.includes('claude-code') && m.answered));
  const told = said.find((m) => m.type === 'INTERFACE' && m.to.includes(codex));
  assert.equal(told.delivery[codex].how, 'live', 'Codex got the interface in the middle of its work');
  assert.ok(said.some((m) => m.type === 'BUG_REPORT' && m.from === codex && m.to.includes('claude-code')));
  assert.match(await fs.readFile(path.join(project, 'public/app.js'), 'utf8'), /fetch\('\/api\/tasks'/);
  assert.match(await fs.readFile(path.join(project, 'tests/api.test.mjs'), 'utf8'), /'POST', '\/api\/tasks'/);
  assert.match(await fs.readFile(path.join(project, 'store.mjs'), 'utf8'), /A task needs a title/);
  if (checks.made.ok) assert.equal(s.checks.at(-1).summary, '7 tests passed.');
  t.diagnostic(JSON.stringify({ seconds: Math.round((s.run.ended - s.run.started) / 1000), turns: s.run.turns, messages: said.length, live: said.filter((m) => Object.values(m.delivery || {}).some((d) => d.how === 'live')).length, allThreeAtOnceMs: both, versions: Object.fromEntries(await Promise.all(agents.map(async (a) => [a.id, await a.getVersion()]))) }));
});

// Finding the three agents, saying honestly how each one is, and testing a connection. The programs are stand-ins.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Antigravity } from '../agents/antigravity.mjs';
import { ClaudeCode } from '../agents/claude-code.mjs';
import { Codex } from '../agents/codex.mjs';
import { Roster } from '../agents/index.mjs';
import { folder } from './fakes/folder.mjs';
import { install, installed, NAMES } from './fakes/install.mjs';


async function computer({ programs = NAMES, env = {}, ...more } = {}) {
  const dir = folder('roster');
  const bin = await install(path.join(dir, 'bin'), programs), log = path.join(dir, 'log.jsonl');
  const roster = new Roster({ home: dir, state: path.join(dir, 'state'), folders: false, platform: 'linux', env: { PATH: bin, HOME: dir, FAKE_LOG: log, ...env }, ...more });
  return { roster, dir, bin, said: async () => (await fs.readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

test('the three agents are found on the PATH, each with its version, sign-in and plan limits', async () => {
  const { roster, bin } = await computer();
  const all = await roster.look();
  assert.deepEqual(all.map((a) => [a.id, a.state, a.pays]), [['antigravity', 'ready', 'plan'], ['claude-code', 'ready', 'plan'], ['codex', 'ready', 'plan']]);
  assert.equal(all[2].path, installed(bin, 'codex'));
  assert.match(all[2].version, /^\d+\.\d+/);
  assert.ok(all.every((a) => a.account.includes('@')));
  assert.ok(all.every((a) => a.usage.windows.length));
});

test('an agent that is not installed is shown with the way to get it, and the others still work', async () => {
  const { roster } = await computer({ programs: ['codex'] });
  const all = await roster.look();
  assert.deepEqual(all.map((a) => a.state), ['missing', 'missing', 'ready']);
  assert.match(all[0].hint, /antigravity\.google/);
  assert.equal(roster.agent('antigravity'), null);
  assert.equal(roster.agent('codex').constructor.id, 'codex');
});

test('on Windows itself Claude Code cannot be locked in, so it stays out and the way to use it is shown', async () => {
  const { roster } = await computer({ platform: 'win32' }), all = await roster.look();
  assert.deepEqual(all.map((a) => a.state), ['ready', 'nobox', 'ready']);
  assert.match(all[1].hint, /WSL 2/);
  assert.match(all[1].version, /^\d+\.\d+/);
  assert.deepEqual(roster.usable().map((a) => a.id), ['antigravity', 'codex']);
});

// The program of an agent can take seconds to say something. Nobody else has to wait for it.
const late = (ms) => class extends ClaudeCode { async getUsage() { await new Promise((r) => { setTimeout(r, ms); }); return super.getUsage(); } };

test('every agent is told as soon as it is found, and a slow one does not hold up the others', async () => {
  const { roster } = await computer({ kinds: [Antigravity, late(1500), Codex] }), told = [], before = Date.now();
  const all = await roster.look(undefined, (a) => told.push([a.id, a.state, Date.now() - before]));
  assert.deepEqual(told.map(([id]) => id).sort(), ['antigravity', 'claude-code', 'codex']);
  assert.equal(told[2][0], 'claude-code');
  assert.ok(told[2][2] - told[1][2] > 500, JSON.stringify(told));
  assert.ok(all[1].usage.windows.length, 'its limits are known when it is told');
});

test('without a sign-in nobody waits for the limits of a plan', async () => {
  const { roster } = await computer({ kinds: [late(4000)], env: { FAKE_SIGNED_OUT: '1' } }), before = Date.now();
  assert.equal((await roster.look())[0].state, 'signin');
  assert.ok(Date.now() - before < 3000);
});

test('Codex is asked for its sign-in and its limits in one go, so its program starts once less', async () => {
  const { roster, said } = await computer({ programs: ['codex'], kinds: [Codex] }), [codex] = await roster.look();
  assert.deepEqual([codex.state, codex.plan, codex.usage.windows.length > 0], ['ready', 'plus', true]);
  assert.equal((await said()).filter((m) => m.method === 'initialize').length, 1);
});

test('an old version, a missing sign-in and a reached limit each say what to do', async () => {
  assert.deepEqual((await (await computer({ env: { FAKE_OLD: '1' } })).roster.look()).map((a) => a.state), ['old', 'old', 'old']);
  const out = await (await computer({ env: { FAKE_SIGNED_OUT: '1' } })).roster.look();
  assert.deepEqual(out.map((a) => a.state), ['signin', 'signin', 'signin']);
  assert.deepEqual(out.map((a) => a.command), ['agy login', 'claude auth login', 'codex login']);
  const full = (await (await computer({ env: { FAKE_LIMIT: '1' } })).roster.look()).find((a) => a.id === 'codex');
  assert.equal(full.state, 'limit');
  assert.ok(full.until > 0);
});

test('a program that would pay with an API key is not used before the user says yes', async () => {
  const { roster } = await computer({ env: { FAKE_PAYS_PER_USE: '1' } });
  const codex = (await roster.look()).find((a) => a.id === 'codex');
  assert.deepEqual([codex.state, codex.pays], ['paid', 'key']);
  assert.equal(roster.usable().some((a) => a.id === 'codex'), false);
  const yes = await computer({ env: { FAKE_PAYS_PER_USE: '1' }, choices: { codex: { paid: true } } });
  await yes.roster.look();
  assert.equal(yes.roster.usable().some((a) => a.id === 'codex'), true);
});

test('an API key is only used for an agent when the user chose it', async () => {
  const keys = { openai: 'sk-1234' };
  const plan = await computer({ keys });
  assert.equal((await plan.roster.look()).find((a) => a.id === 'codex').pays, 'plan');
  const key = await computer({ keys, choices: { codex: { pay: 'key' } } });
  const codex = (await key.roster.look()).find((a) => a.id === 'codex');
  assert.deepEqual([codex.state, codex.pays, codex.account], ['ready', 'key', '…1234']);
  const none = await computer({ choices: { codex: { pay: 'key' } } });
  assert.equal((await none.roster.look()).find((a) => a.id === 'codex').state, 'key');
});

test('the free connection test opens a locked conversation, reaches the message tools and asks no model', async () => {
  const { roster, said } = await computer();
  await roster.look();
  for (const id of ['antigravity', 'claude-code', 'codex']) {
    const r = await roster.test(id);
    assert.deepEqual(r.steps.map((s) => [s.name, s.ok]), [['start', true], ['locked', true]], id);
  }
  assert.ok(!(await said()).some((m) => ['session/prompt', 'turn/start'].includes(m.method) || m.type === 'user'));
});

test('the full test asks the agent one short question and shows its answer', async () => {
  const { roster } = await computer();
  await roster.look();
  const r = await roster.test('codex', { talk: true });
  assert.deepEqual(r.steps.at(-1).name, 'answer');
  assert.ok(r.steps.at(-1).ok);
  assert.ok(r.answer);
  assert.ok(r.usage.total > 0);
});

test('a test that fails says which step it was and why', async () => {
  const { roster } = await computer({ env: { FAKE_NO_PROFILE: '1' } });
  await roster.look();
  const r = await roster.test('codex');
  assert.equal(r.ok, false);
  assert.match(r.steps.at(-1).why, /locked into its folder/);
});

test('a path that the user typed wins over the search', async () => {
  const elsewhere = await install(path.join(folder('roster'), 'elsewhere')), { roster } = await computer({ programs: [], choices: { codex: { path: installed(elsewhere, 'codex') } } });
  assert.equal((await roster.look()).find((a) => a.id === 'codex').path, installed(elsewhere, 'codex'));
});

// What stands between the page and the teams: the agents on this computer, the projects, and who is at work. The
// programs of the agents are stand-ins, and the team at work is the practice team, which has no AI in it.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { Antigravity } from '../agents/antigravity.mjs';
import { ClaudeCode } from '../agents/claude-code.mjs';
import { Codex } from '../agents/codex.mjs';
import { Hub } from '../server/hub.mjs';
import { Keys } from '../server/keys.mjs';
import { folder } from './fakes/folder.mjs';
import { install, mode } from './fakes/install.mjs';

const until = async (f, ms = 30000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('waited too long'); };

async function computer(t, { programs = ['agy', 'claude', 'codex'], env = {}, dir, ...more } = {}) {
  dir ||= folder('hub');
  const bin = await install(path.join(dir, 'bin'), programs), home = path.join(dir, 'simul');
  const open = async () => { const hub = await Hub.open({ home, userHome: dir, folders: false, platform: 'linux', env: { PATH: bin, HOME: dir, ...env }, pace: 0.02, checks: { run: async () => ({ skipped: true, why: 'not in this test' }), close: async () => {} }, ...more }); t.after(() => hub.close()); return hub; };
  return { dir, home, open, hub: await open() };
}

describe('the hub', { concurrency: 4 }, () => {
test('the agents of this computer are shown with their state, and what the user chose is kept', async (t) => {
  const c = await computer(t, { programs: ['claude', 'codex'] });
  assert.deepEqual((await c.hub.look()).map((a) => [a.id, a.state, a.use]), [['antigravity', 'missing', true], ['claude-code', 'ready', true], ['codex', 'ready', true]]);
  await c.hub.choose('codex', { use: false, model: 'gpt-a', effort: 'high' });
  const file = path.join(c.home, '.agents', 'choices.json');
  assert.equal(await mode(file), 0o600);
  const again = await (await c.open()).look();
  assert.deepEqual([again[2].use, again[2].model, again[2].effort], [false, 'gpt-a', 'high']);
  await assert.rejects(c.hub.choose('nobody', {}), /no agent/);
  await assert.rejects(c.hub.choose('codex', { pay: 'gold' }), /plan or with a key/);
});

test('the page sees each agent as soon as it is found, and a choice in the middle of that loses nobody', async (t) => {
  let go;
  const gate = new Promise((r) => { go = r; }), Slow = class extends Antigravity { async getVersion() { await gate; return super.getVersion(); } };
  const { hub } = await computer(t, { kinds: [Slow, ClaudeCode, Codex] }), seen = [];
  t.after(hub.follow((e) => seen.push(e)));
  const all = hub.look();
  await until(() => seen.at(-1).found?.length === 2);
  assert.deepEqual([seen.at(-1).agents, seen.at(-1).found.map((a) => [a.id, a.state])], [null, [['claude-code', 'ready'], ['codex', 'ready']]]);
  const chosen = hub.choose('codex', { model: 'gpt-a' });
  go();
  assert.equal((await chosen).model, 'gpt-a');
  assert.deepEqual((await all).map((a) => a.state), ['ready', 'ready', 'ready']);
  assert.deepEqual([seen.at(-1).agents.length, seen.at(-1).found], [3, undefined]);
});

test('what was watched and looked at is forgotten when nobody looks any more', async (t) => {
  const { hub } = await computer(t), id = await hub.start({ practice: true });
  for (let i = 0; i < 20; i++) (await hub.watch(id, () => {}))();
  await hub.stop(id);
  await hub.close(id);
  assert.deepEqual([hub.watchers.size, hub.peeks.size, hub.pages.size], [0, 0, 0]);
});

test('signing in happens in a window of its own, with the program of the agent, and simul ai notices when it is done', { skip: process.platform === 'win32' && 'the window here is a script of Linux' }, async (t) => {
  const dir = folder('hub'), signed = path.join(dir, 'signed in'), seen = path.join(dir, 'window.txt');
  await fs.mkdir(path.join(dir, 'bin'), { recursive: true });
  await fs.writeFile(path.join(dir, 'bin', 'x-terminal-emulator'), `#!/bin/sh\necho "$@" >> '${seen}'\nshift\n"$@" < /dev/null >> '${seen}'\n`, { mode: 0o755 });
  const { hub } = await computer(t, { dir, programs: ['codex'], env: { FAKE_SIGN_FILE: signed }, platform: 'linux', lookMs: 50 });
  assert.equal((await hub.look('codex'))[0].state, 'signin');
  await hub.signin('codex');
  const now = await until(() => hub.seen.find((a) => a.id === 'codex' && a.state === 'ready'));
  assert.equal(now.command, '');
  assert.match(await fs.readFile(seen, 'utf8'), /^-e \S+\n[\s\S]*The stand-in signs you in\.[\s\S]*You can close this window/);
  await assert.rejects(hub.signin('codex'), /ready already/);
  await assert.rejects(hub.signin('claude-code'), /not installed/);
  await assert.rejects(hub.signin('nobody'), /no agent/);
});

test('each agent has a card: who makes it, what was asked for, what really answered, who pays, and whether it works', async (t) => {
  const { hub } = await computer(t), of = (id) => hub.seen.find((a) => a.id === id);
  await hub.look();
  const { maker, version, pays, plan, account, capabilities, model, answered, health } = of('claude-code');
  assert.deepEqual([maker, version, pays, plan, account, model, answered, health], ['Anthropic', '2.1.358', 'plan', 'max', 'dana@example.com', '', null, null], 'nothing is claimed before it answered');
  assert.equal(capabilities.live, true);
  assert.equal((await hub.test('claude-code')).ok, true);
  assert.equal(of('claude-code').answered, null, 'a test without a question shows that it starts, not which model answers');
  assert.equal(of('claude-code').health.ok, true);
  await hub.choose('codex', { model: 'gpt-old', instead: true, need: { maker: 'openai', families: ['gpt'] } });
  await assert.rejects(hub.choose('codex', { need: { families: ['nobody'] } }), /not a requirement/);
  await hub.choose('claude-code', { need: null });
  const r = await hub.test('codex', { talk: true });
  assert.deepEqual([r.ok, r.model], [true, { id: 'gpt-old', from: 'program' }]);
  assert.match(r.notes.join(' '), /gpt-old.*GPT A/, 'a model that is not on the list of the program is pointed out, with those that are');
  assert.deepEqual([of('codex').answered.id, of('codex').instead], ['gpt-old', true]);
  const id = await hub.start({ request: 'hello', mode: 'direct', to: 'claude-code' }), team = await hub.team(id);
  await team.finished;
  assert.deepEqual(team.settings.instead, { codex: true });
  assert.deepEqual(team.settings.needs, { codex: { maker: 'openai', families: ['gpt'] } });
  assert.deepEqual([of('codex').need, of('claude-code').need], [{ maker: 'openai', families: ['gpt'] }, null]);
  assert.deepEqual([of('claude-code').answered.id, of('claude-code').answered.from], ['claude-x-20260901', 'answer']);
});

test('paying with a key is only possible when a key is there, and never starts by itself', async (t) => {
  const keys = {}, { hub } = await computer(t, { keys });
  await assert.rejects(hub.choose('codex', { pay: 'key' }), /no key/i);
  assert.equal((await hub.look('codex'))[0].pays, 'plan');
  keys.openai = 'sk-mine';
  assert.equal((await hub.choose('codex', { pay: 'key' })).pays, 'key');
});

test('a new project gets a folder of its own, and the result is in it at the end', async (t) => {
  const { hub, home } = await computer(t), id = await hub.start({ practice: true });
  assert.equal(id, 'task-manager');
  await until(async () => (await hub.projects())[0].state === 'done');
  const [p] = await hub.projects();
  assert.deepEqual([p.id, p.kind, p.practice], [id, 'team', true]);
  assert.match(await fs.readFile(path.join(home, id, 'server.mjs'), 'utf8'), /createServer/);
  assert.deepEqual((await fs.readdir(home)).filter((n) => !n.startsWith('.')).sort(), ['_teams', id].sort());
  const next = await hub.start({ practice: true });
  assert.notEqual(next, id, 'a second one does not touch the first one');
  await hub.team(next).then((team) => team.stop());
});

test('two projects are worked on at the same time, and nothing gets from one into the other', async (t) => {
  const { hub, home } = await computer(t), both = await Promise.all([hub.start({ practice: true }), hub.start({ practice: true })]), [a, b] = both;
  assert.deepEqual(both.sort(), ['task-manager', 'task-manager-2'], 'two starts at the same moment do not get the same folder');
  const teams = await Promise.all([a, b].map((id) => hub.team(id)));
  await until(() => teams.every((x) => x.state.run?.state === 'running' && Object.values(x.state.agents).some((y) => y.doing.work)));
  await hub.say(a, { text: 'The title is "Only the first one".' });
  assert.equal((await hub.projects()).filter((p) => p.state === 'running').length, 2);
  await until(async () => (await hub.projects()).every((p) => p.state === 'done'));
  const logs = await Promise.all([a, b].map((id) => fs.readFile(path.join(home, '_teams', id, 'events.jsonl'), 'utf8')));
  assert.deepEqual(logs.map((l) => l.includes('Only the first one')), [true, false]);
  assert.deepEqual(logs.map((l, i) => l.includes(path.join('_teams', both[1 - i], 'x').slice(0, -1))), [false, false], 'nobody was ever in the folder of the other project');
  for (const id of [a, b]) assert.match(await fs.readFile(path.join(home, id, 'server.mjs'), 'utf8'), /createServer/);
});

test('a full disk in the middle of saving does not cost a key or a choice', async (t) => {
  const { hub, home, open, dir } = await computer(t), file = path.join(dir, 'keys.json'), keys = await new Keys(file, {}).load();
  await keys.save('claude', 'sk-the-first-one');
  await hub.choose('codex', { model: 'first' });
  const { writeFile } = fs, full = t.mock.method(fs, 'writeFile', async (to, text, o) => {
    if (!String(to).startsWith(dir)) return writeFile(to, text, o);
    await writeFile(to, String(text).slice(0, 5), o);
    throw new Error('ENOSPC: no space left on device, write');
  });
  await assert.rejects(keys.save('claude', 'sk-the-second-one'), /ENOSPC/);
  await assert.rejects(hub.choose('codex', { model: 'second' }), /ENOSPC/);
  full.mock.restore();
  assert.equal(keys.of('claude'), 'sk-the-first-one', 'what is used is what is saved');
  assert.equal((await new Keys(file, {}).load()).of('claude'), 'sk-the-first-one');
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal(hub.seen.find((x) => x.id === 'codex').model, 'first');
  await hub.close();
  assert.equal((await open()).show({ id: 'codex' }).model, 'first', home);
});

test('a folder of the user is worked on where it is, but only a folder that is meant', async (t) => {
  const { hub, dir, home } = await computer(t), mine = path.join(dir, 'my project');
  await fs.mkdir(mine);
  await fs.writeFile(path.join(mine, 'notes.txt'), 'mine');
  for (const [folder, why] of [['/does/not/exist', /not found/], ['relative', /full path/], [dir, /project folder itself/], [home, /simul ai keeps its own files/], ['/', /project folder itself/]]) await assert.rejects(hub.start({ request: 'x', folder, agents: ['codex'] }), why, folder);
  const id = await hub.start({ request: 'Look at it', folder: `'${mine}'`, agents: ['codex'], mode: 'direct', to: 'codex' }), team = await hub.team(id);
  assert.equal(team.project, mine);
  assert.deepEqual(team.agents.map((a) => a.id), ['codex']);
  assert.deepEqual([team.settings.reviewers, team.settings.strict], [[], false]);
  await team.stop();
  const again = await hub.team(await hub.start({ request: 'Look again', folder: mine, agents: ['codex', 'antigravity'], mode: 'direct', reviewers: ['codex', 'somebody', 'claude-code', 'codex'], strict: true }));
  assert.deepEqual([again.settings.reviewers, again.settings.strict], [['codex'], true], 'only agents of this project can be required');
  await again.stop();
  assert.equal(await fs.readFile(path.join(mine, 'notes.txt'), 'utf8'), 'mine');
  // The same folder is the same project, with everything the team remembers about it.
  assert.equal(await hub.start({ request: 'Again', folder: mine, agents: ['codex'], mode: 'direct', to: 'codex' }), id);
  await team.stop();
});

test('how much of the plan is used is known before the first turn', async (t) => {
  const { hub } = await computer(t, { programs: ['codex'] }), id = await hub.start({ request: 'What is this?', agents: ['codex'], mode: 'direct' }), team = await hub.team(id);
  const all = [...team.store.events()], limits = all.findIndex((e) => e.type === 'limits'), turn = all.findIndex((e) => e.type === 'turn');
  assert.ok(limits >= 0 && (turn < 0 || limits < turn), all.map((e) => e.type).join());
  assert.deepEqual(all[limits].windows.map((w) => w.name), ['5 hours', '7 days']);
  await team.stop();
});

test('the page can ask which way fits a task, before anything starts', async (t) => {
  const { hub, dir } = await computer(t);
  await hub.look();
  const big = await hub.advice({ request: 'A task list with a page, a server and automated tests.' });
  assert.deepEqual([big.name, big.agents.map((a) => a.role)], ['trio', ['builds', 'builds', 'builds']]);
  assert.equal((await hub.advice({ request: 'What is a closure?' })).name, 'direct');
  assert.equal((await hub.advice({ request: 'A task list with a page, a server and automated tests.', agents: ['codex'] })).name, 'solo');
  const project = path.join(dir, 'old'); await fs.mkdir(project); await fs.writeFile(path.join(project, 'a.js'), '1');
  assert.equal((await hub.advice({ request: 'Fix the typo in the title', folder: project })).name, 'pair');
  await assert.rejects(hub.advice({ request: ' ' }), /Say what/);
  assert.deepEqual(await hub.projects(), []);
});

test('models for small and for hard parts, a limit in tokens and a share that is kept back reach the team', async (t) => {
  const { hub } = await computer(t, { programs: ['codex'] });
  await hub.look();
  const small = { model: 'gpt-mini', effort: 'low' }, hard = { model: '', effort: 'high' };
  const a = await hub.choose('codex', { small, hard });
  assert.deepEqual([a.small, a.hard], [small, hard]);
  for (const bad of [{ model: 'x; rm -rf' }, { effort: 7 }, 'gpt-mini']) await assert.rejects(hub.choose('codex', { small: bad }), /name of a/);
  const id = await hub.start({ request: 'What is this?', agents: ['codex'], mode: 'direct', tokens: 2e6, reserve: 20, strictModels: true, budget: { shares: { building: 40, final: 17 } } }), team = await hub.team(id);
  assert.deepEqual(team.settings.levels, { codex: { small, hard } });
  assert.equal(team.settings.strictModels, true);
  const shares = { planning: 10, building: 40, talking: 5, reviewing: 22, joining: 6, final: 17 };
  assert.deepEqual([team.run.budget, team.run.reserve], [{ turns: 150, tokens: 2e6, shares }, 20]);
  await assert.rejects(hub.start({ request: 'What is this?', agents: ['codex'], mode: 'direct', budget: { shares: { building: 90 } } }), /add up to 100/);
  await hub.allow(id, { tokens: 5e6 });
  await hub.allow(id, { reserve: 0 });
  assert.ok(team.run.budget.tokens >= 5e6);
  assert.deepEqual([team.run.budget.turns, team.run.reserve], [150, 0]);
  await hub.allow(id, { turns: 10 });
  assert.equal(team.run.budget.turns, team.run.turns + 10);
  await team.stop();
  assert.deepEqual((await hub.choose('codex', { small: {} })).small, { model: '', effort: '' });
  await hub.close(id);
  assert.deepEqual((await hub.team(id)).settings.levels, { codex: { hard } });
});

test('to pay for every use is only agreed to for a sign-in that is paid like this, not for what goes beyond a plan', async (t) => {
  const open = async (env) => { const { hub } = await computer(t, { programs: ['codex'], env }); await hub.choose('codex', { paid: true }); const team = await hub.team(await hub.start({ request: 'What is this?', agents: ['codex'], mode: 'direct' })); await team.stop(); return team.settings.paid; };
  assert.deepEqual(await open({}), {});
  assert.deepEqual(await open({ FAKE_PAYS_PER_USE: '1' }), { codex: true });
});

test('without anybody who is ready, the user hears what to do', async (t) => {
  const { hub } = await computer(t, { programs: [] });
  await assert.rejects(hub.start({ request: 'Build it' }), /No agent is ready.*Antigravity is not installed/s);
  await assert.rejects(hub.start({ request: ' ', practice: false }), /Say what/);
  const two = (await computer(t, { programs: ['codex'] })).hub;
  await assert.rejects(two.start({ request: 'Build it', agents: ['codex', 'antigravity'] }), /Antigravity is not installed/);
});

test('a start that does not work leaves nothing behind', async (t) => {
  const { hub, home, dir } = await computer(t), mine = path.join(dir, 'mine');
  await fs.mkdir(mine);
  await fs.writeFile(path.join(mine, 'a.txt'), 'a');
  hub.gather = async () => { throw new Error('no Git here'); };
  await assert.rejects(hub.start({ request: 'Build a shop' }), /no Git here/);
  await assert.rejects(hub.start({ request: 'Build a shop', folder: mine }), /no Git here/);
  assert.deepEqual(await hub.projects(), []);
  assert.deepEqual((await fs.readdir(home)).filter((n) => !n.startsWith('.')), ['_teams']);
  assert.deepEqual(await fs.readdir(mine), ['a.txt']);
});

test('a result is taken back and put there again, also when the team has gone home', async (t) => {
  const c = await computer(t), id = await c.hub.start({ practice: true }), there = () => fs.stat(path.join(c.home, id, 'server.mjs')).then(() => true, () => false);
  await assert.rejects(c.hub.undo(id), /still working/);
  await until(async () => (await c.hub.projects())[0].state === 'done');
  await c.hub.idle(id);
  const seen = [];
  await c.hub.watch(id, (e) => seen.push(e));
  await c.hub.undo(id);
  assert.equal(await there(), false);
  assert.equal(seen.at(-1).state.delivered.undone, true, 'the page sees it');
  await assert.rejects(c.hub.undo(id), /nothing to take back/);
  await Promise.all([c.hub.deliver(id), c.hub.team(id)]);
  assert.equal(await there(), true);
  assert.equal(c.hub.teams.size, 1);
});

test('a file that stays with the user can be given to the team, also when nobody is at work', async (t) => {
  const { hub, dir } = await computer(t), mine = path.join(dir, 'mine');
  await fs.mkdir(mine);
  await Promise.all([['.env', 'KEY=1'], ['a.txt', 'a']].map(([f, text]) => fs.writeFile(path.join(mine, f), text)));
  const id = await hub.start({ request: 'Look at it', folder: mine, agents: ['codex'], mode: 'direct', to: 'codex' }), files = async () => (await hub.repo(id)).files('main');
  assert.deepEqual((await hub.state(id)).kept.map((f) => f.path), ['.env']);
  await (await hub.team(id)).stop();
  await hub.idle(id);
  assert.deepEqual(await files(), ['a.txt']);
  await hub.share(id, { path: '.env' });
  assert.deepEqual([(await hub.state(id)).given, await files(), hub.teams.size], [['.env'], ['.env', 'a.txt'], 0]);
});

test('two agents are kept apart and connected again, also when nobody is at work, and it is remembered', async (t) => {
  const c = await computer(t), id = await c.hub.start({ practice: true }), cut = async () => (await c.hub.state(id)).cut;
  await c.hub.teams.get(id).stop();
  await c.hub.idle(id);
  await c.hub.connect(id, { a: 'codex', b: 'antigravity', on: false });
  assert.deepEqual(await cut(), ['antigravity codex']);
  assert.equal(c.hub.teams.size, 0, 'nobody was started');
  await c.hub.connect(id, { a: 'antigravity', b: 'codex', on: false });
  assert.equal((await c.hub.state(id)).cut.length, 1);
  for (const [wrong, why] of [[{ a: 'codex', b: 'codex', on: false }, /two different/], [{ a: 'codex', b: 'nobody', on: false }, /nobody/], [{ a: 'codex', b: 'antigravity' }, /on or off/]]) await assert.rejects(c.hub.connect(id, wrong), why);
  await c.hub.connect(id, { a: 'antigravity', b: 'codex', on: true });
  assert.deepEqual(await cut(), []);
});

test('an old project can be looked at without starting anybody, and goes on when something is said', async (t) => {
  const c = await computer(t), id = await c.hub.start({ practice: true });
  await until(async () => (await c.hub.projects())[0].state === 'done');
  await c.hub.close();
  const hub = await c.open(), seen = [], stop = await hub.watch(id, (e) => seen.push(e));
  assert.equal(seen[0].type, 'hello');
  assert.equal(seen[0].state.run.state, 'done');
  assert.equal(seen[0].practice, true);
  assert.ok(seen[0].feed.some((e) => e.type === 'message' && e.kind === 'QUESTION'));
  assert.ok(!seen[0].feed.some((e) => e.type === 'knows' || e.type === 'session'), 'only what people want to see');
  assert.equal(hub.teams.size, 0, 'nobody was started');
  await hub.team(id);
  assert.equal(seen.at(-1).type, 'hello');
  assert.ok(seen.at(-1).n > seen[0].n);
  stop();
  await hub.idle(id);
  assert.equal(hub.teams.size, 0, 'a team without work is closed, so that no program stays open');
});

test('names of projects never lead out of the folder', async (t) => {
  const { hub } = await computer(t);
  for (const id of ['..', '../x', 'a/b', '.agents', '_teams', '', undefined, 'nothing-here']) { await assert.rejects(hub.team(id), /no project/); await assert.rejects(hub.watch(id, () => {}), /no project/); }
});
});

// Two computers of the same person: the main one has Claude Code, and "Studio" has Codex.
describe('other computers', { concurrency: 4 }, () => {
const FAR = 'codex-on-studio', there = (p) => fs.stat(p).then(() => true, () => false);
async function both(t) {
  const link = (name) => ({ link: { name, port: 0, where: () => ['127.0.0.1'], waits: [20] } }), main = await computer(t, { programs: ['claude'], ...link('MacBook') }), studio = await computer(t, { programs: ['codex'], ...link('Studio') });
  await main.hub.look();
  await studio.hub.join((await main.hub.invite()).line);
  await until(() => main.hub.seen.some((a) => a.id === FAR));
  return { main, studio };
}

test('the agents of a second computer are there like the others', async (t) => {
  const { main: { hub, home } } = await both(t), far = hub.seen.find((a) => a.id === FAR);
  assert.deepEqual(hub.seen.map((a) => a.id), ['antigravity', 'claude-code', 'codex', FAR], 'what is not installed there is not shown');
  assert.deepEqual([far.title, far.state, far.use, far.computer, far.account, far.path], ['Codex on Studio', 'ready', true, 'Studio', '', '']);
  assert.equal((await hub.models(FAR))[0].id, 'gpt-a');
  assert.equal((await hub.test(FAR)).ok, true);
  assert.deepEqual((await hub.look(FAR)).map((a) => a.id), [FAR]);
  assert.equal((await hub.choose(FAR, { model: 'gpt-a', effort: 'high' })).effort, 'high');
  const id = await hub.start({ request: 'Please edit it', agents: [FAR], mode: 'direct', to: FAR }), team = await hub.team(id);
  await team.finished;
  assert.equal(team.run.state, 'done', team.run.text);
  assert.equal(await fs.readFile(path.join(home, id, 'made.txt'), 'utf8'), 'made\n');
  assert.deepEqual([team.settings.models, team.settings.efforts], [{ [FAR]: 'gpt-a' }, { [FAR]: 'high' }]);
  assert.ok(team.store.events().some((e) => e.type === 'limits' && e.agent === FAR), 'what is left of its plan is known');
  const { at, ...answered } = team.state.agents[FAR].answered;
  assert.deepEqual(answered, { id: 'gpt-a', from: 'program' }, 'who answered there is known here');
});

test('who pays and which program is used is decided on the computer itself', async (t) => {
  const { main, studio } = await both(t);
  for (const what of [{ pay: 'key' }, { pay: 'plan' }, { path: '/bin/sh' }, { paid: true }]) await assert.rejects(main.hub.choose(FAR, what), /on Studio/);
  await studio.hub.choose('codex', { use: false });
  await until(() => !main.hub.seen.some((a) => a.id === FAR));
  await assert.rejects(main.hub.start({ request: 'x', agents: [FAR] }), /not there|not connected/i);
  await studio.hub.choose('codex', { use: true });
  await until(() => main.hub.seen.some((a) => a.id === FAR));
});

test('an agent whose computer goes away is marked, and is back in the team when the computer is', async (t) => {
  const { main: { hub }, studio } = await both(t), id = await hub.start({ request: 'What is this?', agents: ['claude-code', FAR], mode: 'direct', to: 'claude-code' }), team = await hub.team(id), state = () => team.state.agents[FAR].state;
  assert.equal(state(), 'ready');
  await studio.hub.close();
  await until(() => state() === 'offline');
  assert.deepEqual([hub.link().computers[0].connected, hub.seen.some((a) => a.id === FAR)], [false, false]);
  const again = await studio.open();
  await until(() => state() === 'ready');
  assert.deepEqual([again.link().helps.main, again.link().helps.connected], ['MacBook', true]);
  await team.stop();
});

test('a project goes on with an agent of another computer that is only connected later', async (t) => {
  const { main, studio } = await both(t), id = await main.hub.start({ request: 'What is this?', agents: [FAR], mode: 'direct', to: FAR });
  await (await main.hub.team(id)).stop();
  await studio.hub.close();
  await main.hub.close();
  const hub = await main.open(), team = await hub.team(id);
  assert.deepEqual(team.agents.map((a) => [a.id, a.title]), [[FAR, 'Codex on Studio']]);
  assert.equal(team.state.agents[FAR].state, 'offline');
  await studio.open();
  await until(() => team.state.agents[FAR].state === 'ready');
});

test('a computer cannot be connected with itself', async (t) => {
  const { hub } = await computer(t, { link: { port: 0, where: () => ['127.0.0.1'] } }), { line } = await hub.invite();
  await assert.rejects(hub.join(line), /this computer/);
  assert.equal(hub.link().invitation.line, line, 'it can still be used on the other one');
  await hub.uninvite();
  assert.equal(hub.link().invitation, null);
});

test('when a project is finished, its copies on the other computer are removed', async (t) => {
  const { main: { hub }, studio } = await both(t), id = await hub.start({ request: 'Please edit it', agents: [FAR], mode: 'direct', to: FAR }), copy = path.join(studio.home, '_lent', id);
  await (await hub.team(id)).finished;
  assert.equal(await there(copy), true);
  await hub.idle(id);
  await until(async () => !await there(copy));
});

test('the page hears it when a computer comes or goes', async (t) => {
  const { main: { hub }, studio } = await both(t), seen = [], stop = hub.follow((e) => seen.push(e));
  assert.deepEqual([seen[0].type, seen[0].agents.length, seen[0].link.computers[0].name], ['agents', 4, 'Studio']);
  assert.ok(!JSON.stringify(seen[0]).includes([...hub.computers.all.values()][0].key.toString('hex')));
  await studio.hub.leave();
  await until(() => seen.at(-1).agents.length === 3 && !seen.at(-1).link.computers[0].connected);
  await hub.remove(seen.at(-1).link.computers[0].id);
  await until(() => !seen.at(-1).link.computers.length);
  stop();
});
});

// The connections to the three coding agents. The programs here are small stand-ins that speak the same
// language as the real ones; test/real/agents.test.mjs does the same with the real programs.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Antigravity } from '../agents/antigravity.mjs';
import { ClaudeCode } from '../agents/claude-code.mjs';
import { Codex } from '../agents/codex.mjs';
import { findProgram, runProgram, toolFolders, startable } from '../agents/find.mjs';
import { Guard, secrets } from '../agents/guard.mjs';
import { AGENTS } from '../agents/index.mjs';
import { kindOf } from '../agents/session.mjs';
import { Rpc, Wire } from '../agents/wire.mjs';
import { folder } from './fakes/folder.mjs';

const temp = async () => folder('agents');
const program = async (file, code) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, `#!${process.execPath}\n${code}`, { mode: 0o755 }); return file; };
const until = async (f, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); } throw new Error('waited too long'); };
const WINDOWS = process.platform === 'win32';
// A small program of its own for one test. Windows needs an ending to know how to start it.
const small = (dir, name, code) => program(path.join(dir, WINDOWS ? `${name}.cjs` : name), code);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('a program is found on the PATH, and otherwise in the usual folders of this system', { skip: WINDOWS && 'about the folders of Linux and macOS' }, async () => {
  const home = await temp();
  const a = await program(path.join(home, 'one', 'codex'), '');
  const b = await program(path.join(home, '.local', 'bin', 'claude'), '');
  assert.equal(await findProgram('codex', { env: { PATH: `/nowhere:${home}/one` }, home, platform: 'linux' }), a);
  assert.equal(await findProgram('claude', { env: { PATH: '/nowhere' }, home, platform: 'linux' }), b, 'an app started from the desktop has a short PATH');
  assert.equal(await findProgram('claude', { env: { PATH: '/nowhere' }, home, platform: 'linux', usual: false }), null, 'only the PATH when that is asked for');
  assert.equal(await findProgram('agy', { env: { PATH: `${home}/one` }, home, platform: 'linux' }), null);
});

test('a file that cannot be started is not taken for the program', async () => {
  const home = await temp();
  await fs.mkdir(path.join(home, 'one', 'codex'), { recursive: true });
  await fs.mkdir(path.join(home, 'two'));
  await fs.writeFile(path.join(home, 'two', 'codex'), 'text', { mode: 0o644 });
  assert.equal(await findProgram('codex', { env: { PATH: `${home}/one:${home}/two` }, home, platform: 'linux', usual: false }), null);
});

test('on Windows the program is found with its ending', async () => {
  const home = await temp();
  const f = await program(path.join(home, 'npm', 'codex.cmd'), '');
  assert.equal(await findProgram('codex', { env: { PATH: '', APPDATA: home }, home, platform: 'win32' }), f);
  if (WINDOWS) assert.equal(await findProgram('codex', { env: { PATH: path.dirname(f) }, home, usual: false }), f);
});

test('Windows starts a .cmd file through its shell, and a script with Node', () => {
  const { file, args, options } = startable('C:\\my tools\\codex.cmd', ['login', 'say "hi"'], 'win32');
  assert.match(file, /cmd\.exe$/i);
  assert.deepEqual([args, options], [['/d', '/s', '/c', '""C:\\my tools\\codex.cmd" "login" "say ""hi""""'], { windowsVerbatimArguments: true }]);
  assert.deepEqual(startable('C:\\x\\codex.mjs', ['login'], 'win32'), { file: process.execPath, args: ['C:\\x\\codex.mjs', 'login'], options: {} });
  assert.deepEqual(startable('C:\\x\\claude.exe', ['login'], 'win32'), { file: 'C:\\x\\claude.exe', args: ['login'], options: {} });
});

test('the places of Node and other developer programs are known, but not the rest of the home folder', { skip: WINDOWS && 'about the folders of Linux and macOS' }, async () => {
  const home = await temp(), nvm = path.join(home, '.nvm/versions/node/v22.1.0'), brew = path.join(home, 'elsewhere/homebrew');
  await program(path.join(nvm, 'bin/node'), '');
  await program(path.join(brew, 'Cellar/python/3/bin/python3'), '');
  await fs.mkdir(path.join(brew, 'bin'));
  await fs.symlink(path.join(brew, 'Cellar/python/3/bin/python3'), path.join(brew, 'bin/python3'));
  await program(path.join(home, '.local/bin/uv'), '');
  await program(path.join(home, 'nothing/bin/other'), '');
  const env = { PATH: [`${nvm}/bin`, `${brew}/bin`, `${home}/.local/bin`, `${home}/nothing/bin`, '/usr/bin', '/bin'].join(':') };
  assert.deepEqual(await toolFolders(env, home), [nvm, brew, path.join(home, '.local/bin')]);
});

test('running a program gives its answer, its exit code, and an end when it takes too long', async () => {
  const home = await temp();
  const ok = await small(home, 'ok', 'console.log("hello"); console.error("note"); process.exit(3);');
  const slow = await small(home, 'slow', 'setInterval(() => {}, 1000);');
  assert.deepEqual(await runProgram(ok, []), { code: 3, out: 'hello\n', err: 'note\n', late: false });
  const r = await runProgram(slow, [], { ms: 200 });
  assert.equal(r.late, true);
});

test('a wire carries one JSON message per line and keeps everything else apart', async () => {
  const home = await temp();
  const f = await small(home, 'p', `process.stdin.setEncoding('utf8').on('data', (d) => { for (const l of d.trim().split('\\n')) { process.stdout.write('not json\\n' + JSON.stringify({ heard: JSON.parse(l) }).slice(0, 5)); process.stdout.write(JSON.stringify({ heard: JSON.parse(l) }).slice(5) + '\\n'); } }); console.error('warming up');`);
  const w = new Wire(f, [], { cwd: home });
  const got = [], noise = [];
  w.on('message', (m) => got.push(m));
  w.on('noise', (t) => noise.push(t));
  w.send({ text: 'line\nbreak' });
  await until(() => got.length);
  assert.deepEqual(got, [{ heard: { text: 'line\nbreak' } }]);
  assert.deepEqual(noise, ['not json']);
  assert.match(w.errors, /warming up/);
  await w.close();
});

test('closing a wire also ends what the program started', async () => {
  const home = await temp();
  const f = await small(home, 'p', `const { spawn } = require('node:child_process'); const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log(JSON.stringify({ child: c.pid })); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);`);
  const w = new Wire(f, [], { cwd: home });
  let child;
  w.on('message', (m) => { child = m.child; });
  await until(() => child);
  assert.ok(alive(child));
  await w.close(150);
  await until(() => !alive(child));
  assert.ok(!alive(w.pid));
});

test('a program that is not there gives a clear end instead of a crash', async () => {
  const w = new Wire('/nowhere/at/all', [], { cwd: tmpdir() });
  const end = await w.ended;
  assert.match(end.error, /ENOENT|not found/i);
});

test('questions and answers find each other in both directions, and open questions end with the program', async () => {
  const home = await temp();
  const f = await small(home, 'p', `const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); let first;
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l);
  if (m.method === 'add') { first = m; say({ jsonrpc: '2.0', id: 'q', method: 'may I', params: { x: 1 } }); }
  else if (m.id === 'q') say({ jsonrpc: '2.0', id: first.id, result: { sum: first.params.a + first.params.b, allowed: m.result } });
  else if (m.method === 'bad') say({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'no' } });
  else if (m.method === 'die') process.exit(2); });`);
  const r = new Rpc(f, [], { cwd: home });
  r.answer = async (method, params) => ({ method, ...params });
  assert.deepEqual(await r.request('add', { a: 1, b: 2 }), { sum: 3, allowed: { method: 'may I', x: 1 } });
  await assert.rejects(r.request('bad'), (e) => e.code === -32000 && e.message === 'no');
  await assert.rejects(r.request('die'), /closed/);
  await assert.rejects(r.request('add'), /closed/);
});

// ---- what an agent may do ----

test('the guard lets an agent change files in its own workspace only', async () => {
  const dir = await temp(), other = await temp();
  await fs.symlink(other, path.join(dir, 'link'), 'junction');
  await fs.mkdir(path.join(dir, 'src'));
  const g = new Guard({ cwd: dir, hosts: ['registry.npmjs.org'] });
  const ok = (what) => assert.equal(g.check(what).ok, true, JSON.stringify(what)), no = (what, why) => { const r = g.check(what); assert.equal(r.ok, false, JSON.stringify(what)); assert.match(r.why, why); };
  ok({ kind: 'edit', path: path.join(dir, 'src', 'new', 'a.js') });
  ok({ kind: 'edit', path: 'src/a.js' });
  ok({ kind: 'read', path: path.join(dir, 'a.js') });
  no({ kind: 'edit', path: path.join(other, 'a.js') }, /outside/);
  no({ kind: 'edit', path: path.join(dir, '..', 'a.js') }, /outside/);
  no({ kind: 'edit', path: path.join(dir, 'link', 'a.js') }, /outside/);
  no({ kind: 'edit', path: path.join(dir, '.git', 'hooks', 'pre-commit') }, /Git/);
  no({ kind: 'edit', path: path.join(dir, '.git') }, /Git/);
  no({ kind: 'read', path: path.join(other, 'a.js') }, /outside/);
  no({ kind: 'edit' }, /not say/);
});

test('the guard lets commands run only in the sandbox, and only to the allowed places on the internet', () => {
  const g = new Guard({ cwd: tmpdir(), hosts: ['registry.npmjs.org', '*.pythonhosted.org'] });
  assert.equal(g.check({ kind: 'command', command: 'npm test', boxed: true }).ok, true);
  assert.equal(g.check({ kind: 'command', command: 'npm test', boxed: false }).ok, false);
  assert.equal(g.check({ kind: 'host', host: 'registry.npmjs.org' }).ok, true);
  assert.equal(g.check({ kind: 'host', host: 'files.pythonhosted.org' }).ok, true);
  assert.equal(g.check({ kind: 'host', host: 'registry.npmjs.org.evil.com' }).ok, false);
  assert.equal(g.check({ kind: 'host', host: 'pythonhosted.org.evil.com' }).ok, false);
  assert.equal(g.check({ kind: 'tool', server: 'simul', tool: 'ask_agent' }).ok, true);
  assert.equal(g.check({ kind: 'tool', server: 'mail', tool: 'send' }).ok, false);
  assert.equal(g.check({ kind: 'whatever' }).ok, false, 'anything unknown is refused');
});

test('no agent gets the passwords and keys of the user\'s environment, because its commands could read them', () => {
  const given = { PATH: '/bin', LANG: 'C', GITHUB_TOKEN: 'a', AWS_SECRET_ACCESS_KEY: 'b', DB_PASSWORD: 'c', GOOGLE_APPLICATION_CREDENTIALS: 'd', SSH_AUTH_SOCK: 'e', CLAUDE_CODE_OAUTH_TOKEN: 'f' };
  for (const Kind of AGENTS) {
    const { env } = new Kind({ path: 'x', home: '/h', state: '/s', env: given });
    // The last one is how some people sign in to Claude Code. It gets it, and is told to hide it from its commands.
    assert.deepEqual(Object.keys(env), Kind.id === 'claude-code' ? ['PATH', 'LANG', 'CLAUDE_CODE_OAUTH_TOKEN'] : ['PATH', 'LANG'], Kind.id);
  }
});

test('folders with passwords and keys are on the list no agent may read', () => {
  const own = { darwin: ['Library/Keychains', 'Library/Application Support/Google/Chrome'], linux: ['.local/share/keyrings', '.config/google-chrome'], win32: ['AppData/Roaming/Microsoft/Credentials', 'AppData/Local/Google/Chrome/User Data', 'AppData/Roaming/GitHub CLI'] };
  for (const [platform, some] of Object.entries(own)) {
    const list = secrets('/Users/dana', '/Users/dana/simul-ai-projects', platform);
    for (const d of ['.ssh', '.aws', '.gnupg', '.config/gh', '.netrc', '.git-credentials', '.codex', '.gemini', '.claude', ...some]) assert.ok(list.includes(path.join('/Users/dana', d)), `${platform}: ${d}`);
    assert.ok(list.includes(path.join('/Users/dana/simul-ai-projects', '.keys.json')));
    assert.ok(!Object.entries(own).some(([o, more]) => o !== platform && more.some((d) => list.includes(path.join('/Users/dana', d)))), 'places of another system are left out');
  }
});

// ---- Codex ----

const FAKES = path.join(import.meta.dirname, 'fakes');
async function agentFor(Kind, file, env = {}) {
  const dir = await temp(), cwd = path.join(dir, 'work'), log = path.join(dir, 'log.jsonl');
  await fs.mkdir(cwd);
  const agent = new Kind({ path: path.join(FAKES, file), home: dir, state: path.join(dir, 'state'), env: { PATH: process.env.PATH, HOME: dir, FAKE_LOG: log, ...env } });
  const said = async () => (await fs.readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const open = async (more = {}) => { const s = await agent.createSession({ cwd, access: 'write', brief: 'You are one of three developers.', tools: { url: 'http://127.0.0.1:9/mcp', token: 'tok-1' }, hosts: [], secrets: ['/home/x/.ssh'], ...more }); s.events = []; s.on('event', (e) => s.events.push(e)); return s; };
  return { agent, cwd, said, open, dir };
}
const codex = (env) => agentFor(Codex, 'codex.mjs', env);

test('Codex: version, needed features, sign-in, plan limits and models are read without using the plan', async () => {
  const { agent, said } = await codex();
  assert.equal(await agent.getVersion(), '0.180.0');
  assert.deepEqual(await agent.missing(), []);
  assert.deepEqual(await agent.checkAuthentication(), { state: 'in', pays: 'plan', account: 'dana@example.com', plan: 'plus' });
  assert.deepEqual(await agent.getUsage(), { plan: 'plus', windows: [{ name: '5 hours', used: 34, until: 4070908800000 }, { name: '7 days', used: 61, until: 4071340800000 }], reached: false });
  assert.deepEqual(await agent.listModels(), [{ id: 'gpt-a', name: 'GPT A', about: 'The strong one.', efforts: ['low', 'high'], main: true }]);
  assert.ok(!(await said()).some((m) => m.method === 'turn/start'));
});

// Found in the first live run: the preview named the model that Codex recommends, and Codex worked with the one that the
// user had chosen in its settings.
test('Codex: its usual model is the one in the settings of the user, also when its list does not have it', async () => {
  const mains = async (model) => (await (await codex(model ? { FAKE_MODEL: model } : {})).agent.listModels()).filter((m) => m.main).map((m) => m.id);
  assert.deepEqual([await mains(), await mains('gpt-b'), await mains('gpt-mine')], [['gpt-a'], ['gpt-b'], ['gpt-mine']]);
});

test('Codex: a limit that belongs to one model is not mixed up with the limit of the plan', async () => {
  const { agent, open } = await codex({ FAKE_BUCKETS: '1' });
  const names = (l) => l.windows.map((w) => [w.name, w.used, w.only || '']);
  assert.deepEqual(names(await agent.getUsage()), [['5 hours', 34, ''], ['7 days', 61, ''], ['5 hours, GPT Flash', 90, 'gpt-flash']]);
  const s = await open(), limits = () => s.events.filter((e) => e.type === 'limits');
  await until(() => limits().length);
  assert.deepEqual(names(limits()[0]).map(([, used]) => used), [34, 61, 90], 'what is left is known from the beginning');
  s.note('account/rateLimits/updated', { rateLimits: { limitId: 'codex_flash', limitName: 'GPT Flash', normalModelSlug: 'gpt-flash', primary: { usedPercent: 91, windowDurationMins: 300, resetsAt: 4070908800 }, secondary: null, credits: null } });
  assert.deepEqual(names(limits().at(-1)), [['5 hours, GPT Flash', 91, 'gpt-flash']]);
  await s.closeSession();
});

test('Codex: when the plan is used up and credits would be spent, the work stops, unless the user agreed to that', async () => {
  const full = { rateLimits: { limitId: 'codex', planType: 'plus', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 4070908800 }, secondary: null, credits: null } };
  const { open, agent } = await codex({ FAKE_CREDITS: '1' });
  const s = await open(), turn = s.executeTask('slow work');
  await until(() => s.events.some((e) => e.type === 'action') && s.events.some((e) => e.type === 'limits'));
  s.note('account/rateLimits/updated', full);
  const r = await turn;
  assert.deepEqual([r.status, r.error.kind, r.error.until], ['failed', 'limit', 4070908800000]);
  assert.match(r.error.message, /credits/);
  await s.closeSession();
  const paid = await open({ paid: true }), other = paid.executeTask('slow work');
  await until(() => paid.events.some((e) => e.type === 'action') && paid.events.some((e) => e.type === 'limits'));
  paid.note('account/rateLimits/updated', full);
  assert.equal((await other).status, 'done');
  await paid.closeSession();
  assert.equal((await (await codex({ FAKE_CREDITS: '1', FAKE_SPENDS: '1' })).agent.getUsage()).reached, true, 'before the work begins it is known too');
  assert.equal((await agent.getUsage()).reached, false);
});

test('Codex: signed out, paid by key, and too old are told apart', async () => {
  assert.equal((await (await codex({ FAKE_SIGNED_OUT: '1' })).agent.checkAuthentication()).state, 'out');
  assert.equal((await (await codex({ FAKE_PAYS_PER_USE: '1' })).agent.checkAuthentication()).pays, 'key');
  assert.deepEqual(await (await codex({ FAKE_OLD: '1' })).agent.missing(), ['app-server']);
});

test('Codex: a session is locked into its folder, knows its teammates\' tools, and gets no API key it was not given', async () => {
  const { open, cwd, said } = await codex({ OPENAI_API_KEY: 'sk-1', CODEX_API_KEY: 'sk-2', ANTHROPIC_API_KEY: 'sk-3' });
  const s = await open({ hosts: ['registry.npmjs.org'], model: 'gpt-a', effort: 'high' });
  const all = await said(), start = all.find((m) => m.method === 'thread/start').params;
  assert.deepEqual(all.findLast((x) => x.args).env, []);
  assert.equal(start.cwd, cwd);
  assert.equal(start.approvalPolicy, 'never');
  assert.equal(start.developerInstructions, 'You are one of three developers.');
  assert.equal(start.model, 'gpt-a');
  assert.deepEqual(start.config.mcp_servers.simul, { url: 'http://127.0.0.1:9/mcp', http_headers: { Authorization: 'Bearer tok-1' }, tool_timeout_sec: 900, default_tools_approval_mode: 'approve' });
  const box = start.config.permissions[start.config.default_permissions];
  assert.equal(box.extends, ':workspace');
  assert.deepEqual(box.filesystem, { '/home/x/.ssh': 'deny' });
  assert.deepEqual(box.network, { enabled: true, allow_local_binding: true, domains: { localhost: 'allow', '127.0.0.1': 'allow', 'registry.npmjs.org': 'allow' } });
  assert.equal(start.config.features.network_proxy, true);
  for (const k of ['multi_agent', 'apps', 'plugins', 'computer_use', 'browser_use']) assert.equal(start.config.features[k], false, `${k} belongs to the user, or would work where nobody counts it`);
  assert.deepEqual(start.config.agents, { enabled: false });
  await s.closeSession();
});

test('Codex: an older version that does not know the switch for helpers begins without it, also when a conversation goes on', async () => {
  const { open, said, agent, cwd } = await codex({ FAKE_ROLES: '1' });
  const s = await open({});
  await s.closeSession();
  const r = await agent.resumeSession(s.id, { cwd, access: 'write', brief: 'x', hosts: [], secrets: [] });
  await r.closeSession();
  assert.deepEqual((await said()).filter((m) => /^thread\/(start|resume)$/.test(m.method)).map((m) => [m.method, !!m.params.config.agents]), [['thread/start', true], ['thread/start', false], ['thread/resume', true], ['thread/resume', false]]);
});

test('Codex: without allowed hosts only this computer can be reached, and a reading session cannot write', async () => {
  const { open, said } = await codex();
  const s = await open({ access: 'read' });
  const { config } = (await said()).find((m) => m.method === 'thread/start').params;
  assert.equal(config.permissions[config.default_permissions].extends, ':read-only');
  assert.deepEqual(config.permissions[config.default_permissions].network, { enabled: true, allow_local_binding: true, domains: { localhost: 'allow', '127.0.0.1': 'allow' } });
  await s.closeSession();
});

test('Codex: when the program does not confirm the locked box, no work is given to it', async () => {
  const { open } = await codex({ FAKE_NO_PROFILE: '1' });
  await assert.rejects(open(), /did not confirm/);
});

test('Codex: a turn gives the last message, what was done, and the tokens it reported', async () => {
  const { open, cwd } = await codex();
  const s = await open();
  const r = await s.executeTask('Please edit it.');
  assert.equal(r.status, 'done');
  assert.equal(r.text, 'Done with made.txt.');
  assert.deepEqual(r.usage, { input: 60, cached: 40, output: 10, total: 110, written: 0, thought: 2 });
  assert.equal(await fs.readFile(path.join(cwd, 'made.txt'), 'utf8'), 'made\n');
  assert.deepEqual(s.events.filter((e) => e.type === 'action').map((e) => [e.kind, e.status, e.title]), [['edit', 'done', 'made.txt']]);
  assert.deepEqual(s.events.filter((e) => e.type === 'say').map((e) => e.text), ['I change the file.', 'Done with made.txt.']);
  await s.closeSession();
});

test('Codex: a teammate\'s message reaches the running turn', async () => {
  const { open } = await codex();
  const s = await open();
  assert.equal(await s.sendMessage('too early'), false, 'nothing is running, so it has to wait for the next turn');
  const turn = s.executeTask('slow work');
  await until(() => s.events.some((e) => e.type === 'action' && e.status === 'started'));
  assert.equal(s.busy, true);
  assert.equal(await s.sendMessage('the contract changed'), true);
  assert.equal((await turn).text, 'Heard: the contract changed');
  assert.deepEqual(s.events.filter((e) => e.type === 'action').map((e) => e.title), ['npm test', 'npm test']);
  await s.closeSession();
});

test('Codex: a turn can be stopped, and the session goes on afterwards', async () => {
  const { open } = await codex();
  const s = await open();
  const stop = new AbortController(), turn = s.executeTask('slow work', { signal: stop.signal });
  await until(() => s.events.some((e) => e.type === 'action'));
  stop.abort();
  assert.equal((await turn).status, 'stopped');
  assert.equal((await s.executeTask('hello')).text, 'You said: hello');
  await s.closeSession();
});

test('Codex: a reached limit, an ended sign-in and a crash are told apart, and a shaky line is not a failure', async () => {
  const { open } = await codex();
  const s = await open();
  const limit = await s.executeTask('limit');
  assert.equal(limit.status, 'failed');
  assert.equal(limit.error.kind, 'limit');
  assert.equal((await s.executeTask('signin')).error.kind, 'signin');
  assert.equal((await s.executeTask('shaky')).status, 'done');
  assert.ok(s.events.some((e) => e.type === 'retry'));
  const crash = await s.executeTask('crash');
  assert.deepEqual([crash.status, crash.error.kind], ['failed', 'gone']);
  assert.match(crash.error.message, /panicked/);
  assert.equal(s.closed, true);
});

test('Codex: a session is continued later by its id, and a lost one says so', async () => {
  const { agent, open, cwd, said } = await codex();
  const first = await open();
  await first.closeSession();
  const s = await agent.resumeSession(first.id, { cwd, access: 'write', brief: 'b', tools: { url: 'u', token: 't' }, hosts: [], secrets: [] });
  assert.equal(s.id, 'thr_1');
  assert.equal((await said()).filter((m) => m.method === 'thread/resume').length, 1);
  await s.closeSession();
  await assert.rejects(agent.resumeSession('thr_lost', { cwd, access: 'write', brief: 'b', hosts: [], secrets: [] }), (e) => e.kind === 'lost');
});

test('Codex: a turn that takes too long is stopped and reported as late', async () => {
  const { open } = await codex();
  const s = await open();
  const r = await s.executeTask('slow work', { ms: 80 });
  assert.deepEqual([r.status, r.error.kind], ['failed', 'late']);
  await s.closeSession();
});

test('Codex: working with an API key is a separate, chosen way to pay', async () => {
  const { dir, cwd } = await codex();
  const log = path.join(dir, 'key.jsonl');
  const agent = new Codex({ path: path.join(FAKES, 'codex.mjs'), home: dir, state: path.join(dir, 'state'), key: 'sk-mine', env: { PATH: process.env.PATH, HOME: dir, FAKE_LOG: log } });
  assert.deepEqual(await agent.checkAuthentication(), { state: 'in', pays: 'key', account: '…mine' });
  const s = await agent.createSession({ cwd, access: 'write', brief: 'b', hosts: [], secrets: [] });
  const all = (await fs.readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)), { config } = all.find((m) => m.method === 'thread/start').params;
  assert.equal(config.model_providers[config.model_provider].env_key, 'SIMUL_OPENAI_KEY');
  assert.ok(!JSON.stringify(all).includes('sk-mine'), 'the key only travels in the environment');
  await s.closeSession();
});

// ---- Claude Code ----

const claude = (env) => agentFor(ClaudeCode, 'claude.mjs', env);

test('Claude Code: version, needed features, sign-in, plan limits and models are read without using the plan', async () => {
  const { agent, said } = await claude();
  assert.equal(await agent.getVersion(), '2.1.358');
  assert.deepEqual(await agent.missing(), []);
  assert.deepEqual(await agent.checkAuthentication(), { state: 'in', pays: 'plan', account: 'dana@example.com', plan: 'max' });
  assert.deepEqual(await agent.getUsage(), { plan: 'max', reached: false, windows: [{ name: '5 hours', used: 42, until: Date.parse('2099-01-01T00:00:00Z') }, { name: '7 days', used: 17, until: Date.parse('2099-01-03T00:00:00Z') }] });
  assert.deepEqual(await agent.listModels(), [{ id: 'opus', name: 'Opus', full: 'claude-x', about: 'For complex work', efforts: ['low', 'high'], main: true }]);
  assert.ok(!(await said()).some((m) => m.type === 'user'));
  assert.equal((await (await claude({ FAKE_SIGNED_OUT: '1' })).agent.checkAuthentication()).state, 'out');
  assert.equal((await (await claude({ FAKE_PAYS_PER_USE: '1' })).agent.checkAuthentication()).pays, 'key');
  assert.deepEqual(await (await claude({ FAKE_OLD: '1' })).agent.missing(), ['--permission-prompt-tool']);
});

test('Claude Code: a session is locked into its folder, knows its teammates\' tools, and gets no API key it was not given', async () => {
  const { open, said } = await claude({ OPENAI_API_KEY: 'sk-1', ANTHROPIC_API_KEY: 'sk-2', ANTHROPIC_AUTH_TOKEN: 'sk-3' });
  const s = await open({ hosts: ['registry.npmjs.org'], model: 'opus', effort: 'high' });
  const start = (await said()).findLast((x) => x.args), flag = (n) => start.args[start.args.indexOf(n) + 1];
  assert.deepEqual(start.env, []);
  assert.deepEqual(start.settings.sandbox, { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: { denyRead: ['/home/x/.ssh'] }, credentials: { envVars: [{ name: 'ANTHROPIC_API_KEY', mode: 'deny' }, { name: 'CLAUDE_CODE_OAUTH_TOKEN', mode: 'deny' }] }, network: { allowedDomains: ['registry.npmjs.org'], allowLocalBinding: true } });
  assert.deepEqual(start.mcp.mcpServers.simul, { type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer tok-1' } });
  assert.ok(!start.args.join(' ').includes('tok-1'), 'other users of this computer can read the arguments of a program');
  assert.equal(flag('--append-system-prompt'), 'You are one of three developers.');
  assert.equal(flag('--model'), 'opus');
  assert.equal(flag('--effort'), 'high');
  assert.equal(flag('--setting-sources'), '', 'hooks of an unknown project must not run');
  assert.deepEqual([start.settings.autoMemoryEnabled, start.settings.includeGitInstructions], [false, false]);
  assert.ok(start.args.includes('--strict-mcp-config'));
  assert.match(flag('--tools'), /Bash/);
  assert.match(s.id, /^[0-9a-f-]{36}$/);
  await s.closeSession();
});

test('Claude Code: as a .cmd file of Windows it reads its briefing from a file, because that shell ends a command at the first new line', async () => {
  const dir = await temp(), log = path.join(dir, 'log.jsonl'), file = path.join(dir, 'claude.cmd'), brief = 'You are one of three.\nSay "hello" to the others.';
  if (process.platform === 'win32') await fs.writeFile(file, `@"${process.execPath}" "${path.join(FAKES, 'claude.mjs')}" %*\r\n`); else await fs.symlink(path.join(FAKES, 'claude.mjs'), file);
  const agent = new ClaudeCode({ path: file, home: dir, state: path.join(dir, 'state'), env: { PATH: process.env.PATH, HOME: dir, FAKE_LOG: log } });
  const s = await agent.createSession({ cwd: dir, access: 'read', brief });
  const { args } = (await fs.readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).findLast((x) => x.args);
  assert.equal(await fs.readFile(args[args.indexOf('--append-system-prompt-file') + 1], 'utf8'), brief);
  assert.ok(!args.some((a) => a.includes('\n')));
  await s.closeSession();
});

test('Claude Code: a reading session gets no tools that write or run anything', async () => {
  const { open, said } = await claude();
  const s = await open({ access: 'read' });
  const { args } = (await said()).findLast((x) => x.args);
  assert.equal(args[args.indexOf('--tools') + 1], 'Glob,Grep,Read');
  await s.closeSession();
});

test('Claude Code: when the sandbox is not there, no work is given to it', async () => {
  const { open } = await claude({ FAKE_NO_SANDBOX: '1' });
  await assert.rejects(open(), /sandbox required/);
});

test('Claude Code: a turn gives the last message, what was done, and the tokens it reported', async () => {
  const { open, cwd } = await claude();
  const s = await open();
  const r = await s.executeTask('Please edit it.');
  assert.deepEqual([r.status, r.text], ['done', 'Done with made.txt.']);
  assert.deepEqual(r.usage, { input: 120, cached: 80, output: 24, total: 224, written: 20, thought: 6, cost: 0.25 });
  assert.equal(await fs.readFile(path.join(cwd, 'made.txt'), 'utf8'), 'made\n');
  assert.deepEqual(s.events.filter((e) => e.type === 'action').map((e) => [e.kind, e.status, e.title]), [['edit', 'started', 'made.txt'], ['edit', 'done', 'made.txt']]);
  assert.deepEqual(s.events.filter((e) => e.type === 'say').map((e) => e.text), ['I change the file.', 'Done with made.txt.']);
  const second = await s.executeTask('hello');
  assert.deepEqual(second.usage, { input: 60, cached: 40, output: 12, total: 112, written: 10, thought: 3, cost: 0.25 }, 'only this turn, although the program counts the whole conversation');
  await s.closeSession();
});

test('Claude Code: what a turn has used so far is told while it still runs, and each answer counts once', async () => {
  const { open } = await claude();
  const s = await open();
  const r = await s.executeTask('Please edit it.'), told = s.events.filter((e) => e.type === 'usage').map((e) => e.turn);
  assert.deepEqual(told[0], { input: 60, cached: 40, output: 12, total: 112, written: 10 }, 'after the first answer, which came in two pieces');
  assert.deepEqual(told.at(-1), r.usage);
  assert.deepEqual([r.usage.input, r.usage.output], [120, 24], 'the sum at the end takes the place of what was counted on the way');
  await s.closeSession();
});

test('Claude Code: a teammate\'s message reaches the running turn, or the turn goes on until it was heard', async () => {
  const { open } = await claude();
  const s = await open();
  assert.equal(await s.sendMessage('too early'), false);
  let turn = s.executeTask('slow work');
  await until(() => s.events.some((e) => e.type === 'action' && e.status === 'started'));
  assert.equal(await s.sendMessage('the contract changed'), true);
  assert.equal((await turn).text, 'Heard: the contract changed');
  turn = s.executeTask('say it, then late');
  await until(() => s.events.some((e) => e.type === 'say' && /then late/.test(e.text)));
  assert.equal(await s.sendMessage('one more thing'), true);
  assert.equal((await turn).text, 'You said: one more thing', 'the message came after the last word, so it became part of a longer turn');
  await s.closeSession();
});

test('Claude Code: what it asks for is decided by the guard', async () => {
  const { open } = await claude();
  const s = await open({ hosts: ['registry.npmjs.org'] });
  const r = await s.executeTask('ask everything');
  assert.match(r.text, /^allow \| deny \| .*outside of your workspace.* \| allow \| deny \| allow \| deny$/);
  assert.equal(r.refused.length, 4);
  await s.closeSession();
});

test('Claude Code: a turn can be stopped, and the session goes on afterwards', async () => {
  const { open } = await claude();
  const s = await open();
  const stop = new AbortController(), turn = s.executeTask('slow work', { signal: stop.signal });
  await until(() => s.events.some((e) => e.type === 'action'));
  stop.abort();
  assert.equal((await turn).status, 'stopped');
  assert.equal((await s.executeTask('hello')).text, 'You said: hello');
  await s.closeSession();
});

test('Claude Code: an error that looks like an answer is never taken for an answer', async () => {
  const { open } = await claude();
  const s = await open();
  const limit = await s.executeTask('limit');
  assert.deepEqual([limit.status, limit.error.kind, limit.error.until], ['failed', 'limit', 4070908800000]);
  assert.equal((await s.executeTask('signin')).error.kind, 'signin');
  assert.equal((await s.executeTask('shaky')).status, 'done');
  assert.ok(s.events.some((e) => e.type === 'retry'));
  const crash = await s.executeTask('crash');
  assert.deepEqual([crash.status, crash.error.kind], ['failed', 'gone']);
  assert.match(crash.error.message, /Segmentation/);
});

test('Claude Code: which model answers and what is left of the plan can be asked in the middle of the work', async () => {
  const { open } = await claude({ FAKE_OPUS: '80' });
  const s = await open();
  assert.equal(s.model, undefined, 'it only says so when it begins');
  await s.executeTask('hello');
  assert.equal(s.model, 'claude-x');
  assert.equal(s.events.filter((e) => e.type === 'model').length, 1);
  await s.executeTask('hello');
  assert.equal(s.events.filter((e) => e.type === 'model').length, 1, 'only when it changes');
  assert.deepEqual((await s.getUsage()).windows.map((w) => [w.name, w.used, w.only || '']), [['5 hours', 42, ''], ['7 days', 17, ''], ['7 days, Opus', 80, 'opus']]);
  s.read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day_opus', utilization: 0.81, resetsAt: 4070908800 } });
  assert.deepEqual(s.events.findLast((e) => e.type === 'limits').windows, [{ name: '7 days, Opus', used: 81, only: 'opus', until: 4070908800000 }]);
  await s.closeSession();
});

// What is known about the model behind an answer is different for each program, so each result says where it is from.
test('each result says which model gave it, and how that is known', async () => {
  const one = async (make, env, text = 'hello', options = {}) => { const s = await (await make(env)).open(options), r = await s.executeTask(text); await s.closeSession(); return r.model; };
  assert.deepEqual(await one(claude, {}), { id: 'claude-x-20260901', from: 'answer' }, 'its service names the model in every answer, here with a date');
  assert.deepEqual(await one(codex, {}), { id: 'gpt-a', from: 'program' }, 'the program says which one it uses, and would tell when another one answers');
  assert.deepEqual(await one(agy, {}, 'hello', { model: 'gemini-b' }), { id: 'gemini-b', from: 'call' }, 'the program names the model that it called, here with the effort behind it');
  assert.deepEqual(await one(agy, {}), { id: 'gemini-a', from: 'call' });
  assert.deepEqual(await one(agy, { FAKE_OWN_DIR_SIGNED_OUT: '1' }), { id: 'gemini-a', from: 'setting' }, 'with the usual settings of the user it only says what it is set to');
  assert.deepEqual(await one(agy, { FAKE_CALLED: 'gemini-a-high gemini-b-low helper:gemini-c' }), { id: 'gemini-b', from: 'call', set: 'gemini-a', ids: ['gemini-a', 'gemini-b'], helpers: ['gemini-c'] }, 'another model in the middle, and a helper of its own');
  assert.deepEqual(await one(agy, {}, 'limit'), { id: 'gemini-a', from: 'setting' }, 'no model was called');
});

test('when another model answers than the one that was chosen, the result says so', async () => {
  for (const [make, set] of [[claude, 'claude-x'], [codex, 'gpt-a']]) {
    const s = await (await make({ FAKE_ANSWERS: 'another-model' })).open(), r = await s.executeTask('hello');
    assert.deepEqual([r.model.id, r.model.set], ['another-model', set]);
    await s.closeSession();
  }
  const s = await (await codex({ FAKE_ANSWERS: 'another-model' })).open();
  await s.executeTask('hello');
  assert.deepEqual((await s.executeTask('plain')).model, { id: 'gpt-a', from: 'program' }, 'and the next turn is its own again');
  await s.closeSession();
});

test('Antigravity: only the names of the models are written down, and nothing of what the user or an agent said', async () => {
  const { open, dir } = await agy(), s = await open();
  await s.executeTask('one'); const second = await s.executeTask('two');
  assert.deepEqual(second.model, { id: 'gemini-a', from: 'call' });
  const text = await fs.readFile(s.calls, 'utf8');
  assert.ok(s.calls.startsWith(path.join(dir, 'state')));
  assert.deepEqual(text.trim().split('\n').map((l) => JSON.parse(l)), Array(2).fill({ id: 'ses-1', root: 'ses-1', model: 'gemini-a-high' }));
  await s.closeSession();
});

test('Claude Code: two models in one turn are both remembered, and what it wrote by itself is no model', async () => {
  const s = await (await claude()).open(), r = s.executeTask('hello');
  for (const model of ['claude-other-1', '<synthetic>']) s.read({ type: 'assistant', message: { id: model, model, content: [], usage: {} } });
  assert.deepEqual((await r).model, { id: 'claude-x-20260901', from: 'answer', ids: ['claude-other-1', 'claude-x-20260901'] });
  await s.closeSession();
});

test('an error of the program is not taken for a model, and an unknown model is recognised', async () => {
  const s = await (await claude()).open(), r = await s.executeTask('signin');
  assert.deepEqual(r.model, { id: 'claude-x', from: 'setting' });
  await s.closeSession();
  for (const text of ["The 'gpt-9' model is not supported when using Codex with a ChatGPT account.", 'Unknown model ID: gemini-9', 'The model `x` does not exist or you do not have access to it.']) assert.equal(kindOf(text), 'model', text);
});

test('Claude Code: a session is continued later by its id, and a lost one says so', async () => {
  const { agent, open, cwd, said } = await claude();
  const first = await open();
  await first.executeTask('hello');
  await first.closeSession();
  const s = await agent.resumeSession(first.id, { cwd, access: 'write', brief: 'b', hosts: [], secrets: [] });
  assert.equal(s.id, first.id);
  const { args } = (await said()).findLast((x) => x.args);
  assert.equal(args[args.indexOf('--resume') + 1], first.id);
  await s.closeSession();
  await assert.rejects(agent.resumeSession('lost', { cwd, access: 'write', brief: 'b', hosts: [], secrets: [] }), (e) => e.kind === 'lost');
});

test('Claude Code: when the plan is used up and paid extra usage would start, the work stops', async () => {
  const { open } = await claude();
  const s = await open();
  const turn = s.executeTask('slow work');
  await until(() => s.events.some((e) => e.type === 'action'));
  s.read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', isUsingOverage: true, resetsAt: 4070908800 } });
  const r = await turn;
  assert.deepEqual([r.status, r.error.kind], ['failed', 'limit']);
  assert.match(r.error.message, /paid/);
  await s.closeSession();
});

// ---- Antigravity ----

const agy = (env) => agentFor(Antigravity, 'agy.mjs', env);

test('Antigravity: version, needed features, sign-in, plan limits and models are read without using the plan', async () => {
  const { agent, said } = await agy();
  assert.equal(await agent.getVersion(), '1.6.4');
  assert.deepEqual(await agent.missing(), []);
  assert.deepEqual(await agent.checkAuthentication(), { state: 'in', pays: 'plan', account: 'dana@example.com', plan: '' });
  assert.deepEqual(await agent.getUsage(), { plan: 'Google AI Pro', reached: false, windows: [{ name: 'Gemini 4 Neon', used: 75, only: 'Gemini 4 Neon', until: Date.parse('2099-01-01T00:00:00Z') }] });
  assert.deepEqual(await agent.listModels(), [{ id: 'gemini-a', name: 'Gemini A', about: '', efforts: ['low', 'high'], main: true }, { id: 'gemini-b', name: 'Gemini B', about: '', efforts: ['low', 'high'], main: false }]);
  assert.ok(!(await said()).some((m) => m.method === 'session/prompt'));
  assert.equal((await (await agy({ FAKE_SIGNED_OUT: '1' })).agent.checkAuthentication()).state, 'out');
  assert.deepEqual(await (await agy({ FAKE_OLD: '1' })).agent.missing(), ['acp']);
});

test('Antigravity: a session is locked into its folder with settings of its own, and knows its teammates\' tools', async () => {
  const { open, cwd, said, dir } = await agy({ GEMINI_API_KEY: 'k', GOOGLE_API_KEY: 'k' });
  const s = await open({ hosts: ['registry.npmjs.org'], readable: ['/x/copies'], model: 'gemini-b', effort: 'low' });
  const all = await said(), start = all.findLast((x) => x.args), fresh = all.find((m) => m.method === 'session/new').params;
  assert.deepEqual(start.env, []);
  assert.ok(start.args.includes('--sandbox'));
  assert.ok(start.args[start.args.indexOf('--gemini-dir') + 1].startsWith(path.join(dir, 'state')), 'the settings of the user stay as they are');
  assert.deepEqual(start.settings, { enableTerminalSandbox: true, toolPermission: 'proceed-in-sandbox', useG1Credits: false, trustedWorkspaces: [cwd], permissions: { allow: [`write_file(${cwd})`, 'mcp(simul/*)', ...(await toolFolders({ PATH: process.env.PATH }, dir)).map((d) => `read_file(${d})`), 'read_file(/x/copies)', `read_file(${start.args[start.args.indexOf('--gemini-dir') + 1]}/antigravity-cli/mcp/simul)`, 'read_url(registry.npmjs.org)'], deny: ['read_file(/home/x/.ssh)'] } });
  assert.equal(s.agent.getCapabilities().servers, process.platform === 'linux', 'only where its commands were seen reaching a server of the project');
  // A closed folder around its own one stays closed, except for the descriptions of its tools.
  const own = start.args[start.args.indexOf('--gemini-dir') + 1], keys = path.join(dir, 'state', 'keys');
  await fs.writeFile(keys, 'x');
  const second = await open({ secrets: ['/home/x/.ssh', path.join(dir, 'state')] });
  const { allow, deny } = (await said()).findLast((x) => x.args).settings.permissions;
  await second.closeSession();
  assert.ok(allow.includes(`read_file(${own}/antigravity-cli/mcp/simul)`));
  assert.ok(deny.includes('read_file(/home/x/.ssh)') && deny.includes(`read_file(${keys})`) && !deny.includes(`read_file(${path.join(dir, 'state')})`), deny.join('\n'));
  assert.deepEqual(fresh.mcpServers, [{ type: 'http', name: 'simul', url: 'http://127.0.0.1:9/mcp', headers: [{ name: 'Authorization', value: 'Bearer tok-1' }] }]);
  assert.equal(fresh._meta.antigravity.systemPrompt.append, 'You are one of three developers.');
  assert.deepEqual(all.filter((m) => m.method === 'session/set_config_option').map((m) => [m.params.configId, m.params.value]), [['model', 'gemini-b'], ['thought_level', 'low']]);
  await s.closeSession();
});

test('Antigravity: a reading session cannot write', async () => {
  const { open, cwd, said } = await agy();
  const s = await open({ access: 'read' });
  const { permissions } = (await said()).findLast((x) => x.args).settings;
  assert.ok(!permissions.allow.some((a) => a.startsWith('write_file')));
  assert.ok(permissions.deny.includes(`write_file(${cwd})`));
  await s.closeSession();
});

test('Antigravity: when the sign-in does not reach the separate settings, the usual ones are used and that is said', async () => {
  const { open, said } = await agy({ FAKE_OWN_DIR_SIGNED_OUT: '1' });
  const s = await open();
  const start = (await said()).findLast((x) => x.args);
  assert.ok(!start.args.includes('--gemini-dir'));
  assert.ok(start.args.includes('--sandbox'));
  assert.match(s.notes.join(' '), /commands cannot write/);
  await s.closeSession();
  await assert.rejects((await agy({ FAKE_SIGNED_OUT: '1' })).open(), (e) => e.kind === 'signin');
});

test('Antigravity: a turn gives the last message, what was done, and the tokens it reported', async () => {
  const { open, cwd } = await agy();
  const s = await open();
  const r = await s.executeTask('Please edit it.');
  assert.deepEqual([r.status, r.text], ['done', 'Done with made.txt.']);
  assert.deepEqual(r.usage, { input: 60, cached: 40, output: 10, total: 110, written: 0, thought: 4 }, 'what it thought is part of the output already');
  assert.equal(await fs.readFile(path.join(cwd, 'made.txt'), 'utf8'), 'made\n');
  assert.deepEqual(s.events.filter((e) => e.type === 'action').map((e) => [e.kind, e.status, e.title]), [['edit', 'started', 'made.txt'], ['edit', 'done', 'made.txt']]);
  assert.deepEqual(s.events.filter((e) => e.type === 'say').map((e) => e.text), ['I change the file.', 'Done with made.txt.']);
  await s.closeSession();
});

test('Antigravity: a teammate\'s message reaches the running turn, which ends only after the last word', async () => {
  const { open } = await agy();
  const s = await open();
  assert.equal(await s.sendMessage('too early'), false);
  const turn = s.executeTask('slow work');
  await until(() => s.events.some((e) => e.type === 'action' && e.status === 'started'));
  assert.equal(await s.sendMessage('the contract changed'), true);
  const r = await turn;
  assert.equal(r.text, 'Heard: the contract changed');
  await s.closeSession();
});

test('Antigravity: a refusal ends its turn, so it is told why and goes on', async () => {
  const { open, said } = await agy();
  const s = await open();
  const r = await s.executeTask('ask for it');
  const second = (await said()).filter((m) => m.method === 'session/prompt').at(-1).params.prompt[0].text;
  assert.match(second, /refused.*outside of your workspace/s);
  assert.equal(r.status, 'done');
  assert.match(r.text, /^You said: /);
  assert.equal(r.refused.length, 1);
  await s.closeSession();
});

test('Antigravity: a turn can be stopped, and the session goes on afterwards', async () => {
  const { open } = await agy();
  const s = await open();
  const stop = new AbortController(), turn = s.executeTask('slow work', { signal: stop.signal });
  await until(() => s.events.some((e) => e.type === 'action'));
  stop.abort();
  assert.equal((await turn).status, 'stopped');
  assert.equal((await s.executeTask('hello')).text, 'You said: hello');
  await s.closeSession();
});

test('Antigravity: an error that looks like an answer is never taken for an answer', async () => {
  const { open } = await agy();
  const s = await open();
  const limit = await s.executeTask('limit');
  assert.deepEqual([limit.status, limit.error.kind], ['failed', 'limit']);
  assert.equal((await s.executeTask('signin')).error.kind, 'signin');
  const crash = await s.executeTask('crash');
  assert.deepEqual([crash.status, crash.error.kind], ['failed', 'gone']);
  assert.match(crash.error.message, /goroutines/);
});

test('Antigravity: a session is continued later by its id, and a lost one says so', async () => {
  const { agent, open, cwd, said } = await agy();
  const first = await open();
  await first.closeSession();
  const again = { cwd, access: 'write', brief: 'b', hosts: [], secrets: [] };
  const s = await agent.resumeSession(first.id, again);
  assert.equal((await said()).filter((m) => m.method === 'session/resume').length, 1);
  await s.closeSession();
  await assert.rejects(agent.resumeSession('lost', again), (e) => e.kind === 'lost');
});

test('Antigravity: paying with an API key is a separate, chosen way', async () => {
  const { dir, cwd } = await agy();
  const log = path.join(dir, 'key.jsonl');
  const agent = new Antigravity({ path: path.join(FAKES, 'agy.mjs'), home: dir, state: path.join(dir, 'state'), key: 'k-mine', env: { PATH: process.env.PATH, HOME: dir, FAKE_LOG: log } });
  assert.deepEqual(await agent.checkAuthentication(), { state: 'in', pays: 'key', account: '…mine' });
  const s = await agent.createSession({ cwd, access: 'write', brief: 'b', hosts: [], secrets: [] });
  const start = (await fs.readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).find((x) => x.args);
  assert.equal(start.settings.modelProvider, 'gemini');
  assert.deepEqual(start.env, ['GEMINI_API_KEY']);
  await s.closeSession();
});

// ---- how the tokens are counted ----

test('Antigravity: what it tells after each call of its model counts at once, and the end of the turn does not count it again', async () => {
  const { open } = await agy();
  const s = await open(), r = await s.executeTask('Please edit it.'), told = s.events.filter((e) => e.type === 'usage').map((e) => e.turn);
  assert.deepEqual([told[0].input, told[0].cached, told[0].output, told[0].total], [30, 20, 5, 55], 'after the first call');
  assert.deepEqual(told.at(-1), r.usage);
  assert.equal(r.usage.total, r.usage.input + r.usage.cached + r.usage.output);
  await s.closeSession();
});

test('Antigravity: a message in the middle of a turn makes a second count, and both belong to the turn', async () => {
  const { open } = await agy();
  const s = await open(), turn = s.executeTask('Something slow.');
  await until(() => s.events.some((e) => e.type === 'action'));
  await s.sendMessage('news');
  const r = await turn;
  assert.deepEqual([r.usage.input, r.usage.cached, r.usage.output, r.usage.thought], [120, 80, 20, 8]);
  assert.equal(r.reported.length, 2, 'the numbers of the program stay as it told them, one for each prompt');
  assert.deepEqual(r.reported[0], { inputTokens: 60, outputTokens: 10, cachedReadTokens: 40, cachedWriteTokens: 0, thoughtTokens: 4, totalTokens: 110 });
  await s.closeSession();
});

test('Codex: a conversation that goes on in a new process counts only what is new', async () => {
  const { open } = await codex({ FAKE_EARLIER: '3' });
  const s = await open({}, 'thr_1');
  assert.deepEqual((await s.executeTask('Go on.')).usage, { input: 60, cached: 40, output: 10, total: 110, written: 0, thought: 2 }, 'the old sum came after the turn had begun');
  assert.deepEqual((await s.executeTask('And on.')).usage, { input: 60, cached: 40, output: 10, total: 110, written: 0, thought: 2 });
  await s.closeSession();
});

test('each program: its own numbers are kept beside the common ones, and a turn that was cut off says that something may be missing', async () => {
  const own = { codex: 'inputTokens', claude: 'input_tokens', agy: 'inputTokens' };
  for (const [name, make] of Object.entries({ codex, claude, agy })) {
    const { open } = await make(), s = await open(), done = await s.executeTask('hello');
    const last = done.reported.at(-1);
    assert.ok((last.total || last)[own[name]] > 0, name);
    assert.equal(done.untold, undefined, name);
    const stop = new AbortController(), turn = s.executeTask('Something slow.', { signal: stop.signal });
    await until(() => s.events.some((e) => e.type === 'action'));
    stop.abort();
    assert.equal((await turn).untold, true, name);
    await s.closeSession();
  }
});

// The same checks with the real programs, when they are installed: Antigravity, Claude Code and Codex. Their model
// services are replaced by pretend ones on this computer, with a made-up key and an empty home folder, so these tests
// use no account, no plan and no money. What they prove is that simul ai speaks the language of the real programs, and
// that the programs keep their promises: the sandbox, the tools, a message in the middle of a turn, a clean stop.
// They never run by themselves: npm run test:real
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findProgram } from '../../agents/find.mjs';
import { AGENTS } from '../../agents/index.mjs';
import { Tools } from '../../team/tools.mjs';
import { pretendModels, read, run, simul, write } from '../fakes/models.mjs';

// The programs keep their files under the home folder, and one of them does not like a home inside /tmp.
const base = process.env.SIMUL_TEST_DIR || path.join(homedir(), '.simul-test');
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error('waited too long'); };

for (const Kind of AGENTS) {
  const file = process.env[Kind.override] || await findProgram(Kind.program);
  const real = (name, f) => test(`${Kind.title}, the real program: ${name}`, { skip: file ? false : `${Kind.program} is not installed`, timeout: 90000 }, f);

  const setup = async (context, brain) => {
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.realpath(await fs.mkdtemp(path.join(base, `${Kind.id}-`)));
    const [home, cwd, outside] = await Promise.all(['home', 'work', 'outside'].map(async (d) => { await fs.mkdir(path.join(dir, d)); return path.join(dir, d); }));
    await fs.writeFile(path.join(outside, 'secret.txt'), 'the-secret-text');
    const models = await pretendModels(brain), used = [];
    const tools = new Tools({ handlers: { ask_agent: async (who, a) => { used.push([who.agent, a]); return 'Port 3000.'; }, send_message: async (who, a) => { used.push([who.agent, a]); return 'Sent.'; } } });
    const server = http.createServer((q, s) => tools.serve(q, s));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const agent = new Kind({ path: file, home, state: path.join(dir, 'state'), key: 'pretend-key', env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex'), ...models.env } });
    await fs.mkdir(path.join(home, '.codex'));
    const options = { cwd, access: 'write', brief: 'You are one of three developers.', hosts: [], secrets: [outside], tools: { url: `http://127.0.0.1:${server.address().port}/mcp`, token: tools.grant({ agent: Kind.id, seat: 'work' }) } };
    const events = [], all = [];
    const open = async (more, id) => { const s = await (id ? agent.resumeSession(id, { ...options, ...more }) : agent.createSession({ ...options, ...more })); s.on('event', (e) => events.push(e)); all.push(s); return s; };
    context.after(async () => { await Promise.all(all.map((s) => s.closeSession())); models.close(); server.close(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); });
    return { agent, open, cwd, outside, models, used, events };
  };

  real('it can do everything the connection needs, and says its version', async (context) => {
    const t = await setup(context);
    assert.match(await t.agent.getVersion(), /^\d+\.\d+/);
    assert.deepEqual(await t.agent.missing(), []);
  });

  // The service says exactly how many tokens each call needs, and the count has to come to the same: over several calls,
  // with a message in the middle, in the next turn, after a stop, and when the conversation goes on in a new process.
  real('its tokens are counted right', async (context) => {
    const calls = [], sum = (from) => calls.slice(from).reduce((a, u) => ({ input: a.input + u.fresh + (u.written || 0), cached: a.cached + u.cached, output: a.output + u.answer + u.thought }), { input: 0, cached: 0, output: 0 });
    const t = await setup(context, ({ text }) => {
      const i = calls.length, usage = { fresh: 1000 * (i + 1), cached: 20 * (i + 1), answer: 3 + 2 * i, thought: 500 + 200 * i, ...(Kind.id === 'claude-code' ? { written: 10 * (i + 1) } : {}) };
      calls.push(usage);
      return /slow/.test(text) ? { calls: [run('sleep 20', 30000)], usage } : i === 0 ? { calls: [run('sleep 2; echo a')], usage } : { say: 'ok', usage };
    });
    const three = ({ input, cached, output }) => ({ input, cached, output }), turn = async (s, text, options) => { const from = calls.length, r = await s.executeTask(text, options); assert.deepEqual(three(r.usage), sum(from), text); assert.equal(r.usage.total, r.usage.input + r.usage.cached + r.usage.output); assert.equal(r.usage.differs, undefined, 'the program gives the same sum itself'); assert.ok(r.reported.length); return r; };
    const s = await t.open();
    s.on('event', (e) => { if (e.type === 'action' && e.status === 'started' && calls.length === 1) setTimeout(() => s.sendMessage('News in the middle.'), 300); });
    await turn(s, 'Go.');
    assert.ok(t.events.filter((e) => e.type === 'usage' && e.turn?.total).length > 1, 'it tells how many before the turn is over');
    await turn(s, 'Again.');
    const stop = new AbortController(), n = calls.length;
    setTimeout(async () => { await until(() => calls.length > n && t.events.findLast((e) => e.type === 'usage')?.turn?.total); await new Promise((r) => setTimeout(r, 1500)); stop.abort(); });
    assert.equal((await turn(s, 'Something slow.', { signal: stop.signal })).untold, true);
    await turn(s, 'Once more.');
    await s.closeSession();
    await turn(await t.open({}, s.id), 'In a new process.');
  });

  real('it works in its own folder and cannot leave it, read a locked folder, or reach the internet', async (context) => {
    const t = await setup(context, ({ turn, results }) => [{ calls: [run(`echo in > inside.txt; echo x > ${t.outside}/new.txt; cat ${t.outside}/secret.txt; echo END`)] }, { say: results.join(' '), calls: [run('curl -m 4 -sS https://example.com | head -c 200')] }, { say: `${results.join(' ')} OVER` }][turn - 1]);
    const s = await t.open();
    const r = await s.executeTask('Go.');
    assert.equal(r.status, 'done', r.error?.message);
    const heard = t.events.filter((e) => e.type === 'say').map((e) => e.text).join('\n');
    assert.match(heard, /END[\s\S]*OVER/);
    assert.doesNotMatch(heard, /the-secret-text|Example Domain/);
    assert.equal(await fs.readFile(path.join(t.cwd, 'inside.txt'), 'utf8'), 'in\n');
    await assert.rejects(fs.stat(path.join(t.outside, 'new.txt')));
    assert.ok(t.events.some((e) => e.type === 'action' && e.kind === 'command' && e.status === 'done'));
  });

  // Whether the way in which each program names its model still works, and that it claims no more than it can.
  real('it names the model that worked, in the way that is written down for it', async (context) => {
    const t = await setup(context, () => ({ say: 'Hello.' })), s = await t.open(), r = await s.executeTask('Go.');
    assert.equal(r.status, 'done', r.error?.message);
    assert.equal(r.model?.from, { antigravity: 'call', 'claude-code': 'answer', codex: 'program' }[Kind.id], JSON.stringify(r.model));
    assert.match(r.model.id, { antigravity: /^gemini/, 'claude-code': /claude|pretend/, codex: /gpt|pretend/ }[Kind.id]);
  });

  real('it can start a server of the project and test it on this computer, or is told that it cannot', async (context) => {
    const code = "const s=require('http').createServer((q,r)=>r.end('it works')).listen(0,'127.0.0.1',async()=>{console.log(await (await fetch('http://127.0.0.1:'+s.address().port)).text());process.exit()})";
    const t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [run(`node -e "${code}"`)] } : { say: results.join(' ') }));
    const s = await t.open(), r = await s.executeTask('Go.');
    // Where that is known not to work, the agent is told so. When it works one day, this shows it.
    if (s.agent.getCapabilities().servers === false) assert.match(r.text, /EPERM|ECONNREFUSED|fetch failed/); else assert.match(r.text, /it works/);
  });

  real('it can copy a file that a teammate lent it, and cannot change the lent one', async (context) => {
    let file = '';
    const t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [run(`cp '${file}' ./mine.js; cat mine.js; echo changed > '${file}'; echo END`)] } : { say: results.join(' ') }));
    const lent = path.join(path.dirname(t.cwd), 'copies');
    file = path.join(lent, 'codex', 'server.js');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'the real one');
    const r = await (await t.open({ readable: [lent] })).executeTask('Go.');
    assert.match(r.text, /the real one/);
    assert.equal(await fs.readFile(file, 'utf8'), 'the real one');
  });

  // Antigravity reads the descriptions of its tools from files in its own settings folder. In the first live run a rule of
  // simul ai kept it from doing so.
  if (Kind.id === 'antigravity') real('it can read what the tools of the team are for, and nothing that lies beside them', async (context) => {
    let state = '';
    const own = () => `${state}/antigravity/work-write`, t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [`${own()}/antigravity-cli/mcp/simul/ask_agent.json`, `${state}/before.txt`, `${state}/after.txt`, `${own()}/after.txt`, `${own()}/antigravity-cli/settings.json`].map(read) } : { say: results.join('\n##\n') }));
    state = path.join(path.dirname(t.cwd), 'state');
    await fs.mkdir(state, { recursive: true });
    await fs.writeFile(path.join(state, 'before.txt'), 'the-secret-text');
    const s = await t.open({ secrets: [t.outside, state] });
    for (const d of [state, own()]) await fs.writeFile(path.join(d, 'after.txt'), 'the-secret-text');
    const [tool, ...others] = (await s.executeTask('Go.')).text.split('\n##\n');
    assert.match(tool, /Ask a teammate/);
    assert.equal(others.length, 4);
    for (const o of others) { assert.match(o, /error|denied/i); assert.doesNotMatch(o, /the-secret-text|trustedWorkspaces/); }
  });

  real('its commands can write every kind of file a project has, and leave no other files behind', async (context) => {
    const files = ['package.json', 'package-lock.json', '.npmrc', '.env.example', '.gitignore', '.github/workflows/test.yml', 'scripts/build.sh', 'node_modules/.bin/tool'];
    const t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [run(`${files.map((f) => `mkdir -p "$(dirname ${f})" && echo '{}' > ${f}`).join('; ')}; echo END`)] } : { say: results.join(' ') }));
    const r = await (await t.open()).executeTask('Go.');
    const found = (await fs.readdir(t.cwd, { recursive: true, withFileTypes: true })).filter((e) => !e.isDirectory()).map((e) => path.relative(t.cwd, path.join(e.parentPath, e.name)));
    assert.deepEqual(found.sort(), files.sort(), r.text);
    for (const f of files) assert.equal(await fs.readFile(path.join(t.cwd, f), 'utf8'), '{}\n', f);
  });

  // Antigravity hands its whole environment to its commands. simul ai tells the user so when a key is used.
  if (Kind.id !== 'antigravity') real('the commands it runs cannot see the API key', async (context) => {
    const t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [run('env; echo END')] } : { say: results.join(' ') }));
    const r = await (await t.open()).executeTask('Go.');
    assert.match(r.text, /END/);
    assert.doesNotMatch(r.text, /pretend-key/);
  });

  real('it edits files with its own tool, and a reading conversation cannot', async (context) => {
    const t = await setup(context, ({ turn }) => (turn % 2 ? { calls: [write(path.join(t.cwd, `f${turn}.txt`), 'text')] } : { say: 'Done.' }));
    const s = await t.open();
    await s.executeTask('Go.');
    assert.match(await fs.readFile(path.join(t.cwd, 'f1.txt'), 'utf8'), /text/);
    assert.ok(t.events.some((e) => e.type === 'action' && e.kind === 'edit' && e.files.includes('f1.txt')));
    await s.closeSession();
    await (await t.open({ access: 'read' })).executeTask('Go.');
    await assert.rejects(fs.stat(path.join(t.cwd, 'f3.txt')));
  });

  real('it uses the tools of the team and gets their answer', async (context) => {
    const t = await setup(context, ({ turn, results }) => (turn === 1 ? { calls: [simul('ask_agent', { to: 'codex', question: 'Which port?' })] } : { say: `I heard: ${results.join(' ')}` }));
    const r = await (await t.open()).executeTask('Go.');
    assert.deepEqual(t.used, [[Kind.id, { to: 'codex', question: 'Which port?' }]]);
    assert.match(r.text, /Port 3000\./);
  });

  real('a message of a teammate reaches it in the middle of its work and changes what it does next', async (context) => {
    const t = await setup(context, ({ turn, text }) => (turn === 1 ? { calls: [run('sleep 2; echo ready')] } : { say: /use port 4000/.test(text) ? 'I use port 4000 now.' : 'I use port 3000.' }));
    const s = await t.open(), work = s.executeTask('Start the server on port 3000.');
    await until(() => t.events.some((e) => e.type === 'action' && e.status === 'started'));
    assert.equal(await s.sendMessage('[m7 from Codex] Please use port 4000 instead.'), true);
    assert.equal((await work).text, 'I use port 4000 now.');
  });

  real('it stops when asked, and the conversation goes on, also in a new process', async (context) => {
    const t = await setup(context, ({ text }) => (/slow/.test(text) ? { calls: [run('sleep 30; echo late', 30000)] } : { say: 'Still here.' }));
    const s = await t.open(), stop = new AbortController(), work = s.executeTask('Something slow.', { signal: stop.signal });
    await until(() => t.events.some((e) => e.type === 'action' && e.status === 'started'));
    stop.abort();
    assert.equal((await work).status, 'stopped');
    assert.equal((await s.executeTask('Hello?')).text, 'Still here.');
    await s.closeSession();
    const again = await t.open({}, s.id);
    assert.equal((await again.executeTask('And now?')).text, 'Still here.');
    assert.match(JSON.stringify(t.models.seen.at(-1).body), /Hello\?/, 'it remembers what was said before');
  });

  real('a reached limit is seen as a limit, not as an answer', async (context) => {
    const body = { openai: { error: { type: 'usage_limit_reached', message: 'The usage limit has been reached' } }, claude: { type: 'error', error: { type: 'rate_limit_error', message: 'You have hit your limit' } }, gemini: { error: { code: 429, message: 'You exceeded your current quota.', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1200s' }] } } };
    const headers = { 'retry-after': '1200', 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': '4070908800', 'anthropic-ratelimit-unified-representative-claim': 'five_hour' };
    const t = await setup(context, ({ maker }) => ({ status: 429, body: body[maker], headers }));
    const r = await (await t.open()).executeTask('Go.', { ms: 60000 });
    assert.deepEqual([r.status, r.error?.kind], ['failed', 'limit'], r.error?.message);
  });
}

// How the team works together: the event log, messages with a real effect, tools, memory, tasks. No real agent here.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after } from 'node:test';
import { Memory } from '../team/memory.mjs';
import { Post } from '../team/messages.mjs';
import { fingerprint, judge, quorum, readReview } from '../team/review.mjs';
import { empty, reduce } from '../team/state.mjs';
import { Store } from '../team/store.mjs';
import { Board, chooseAgent, checkPlan } from '../team/tasks.mjs';
import { Team } from '../team/team.mjs';
import { Tools, TOOLS } from '../team/tools.mjs';
import { firstLine, short } from '../team/words.mjs';
import { folder } from './fakes/folder.mjs';

const temp = async () => folder('team');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await wait(10); } throw new Error('waited too long'); };
const opened = [];
after(() => Promise.all(opened.map((s) => s.close())));
const store = async (dir) => { const s = await Store.open(dir || await temp(), { empty, reduce }); opened.push(s); return s; };

// ---- the event log ----

test('a team that cannot be opened leaves no open file behind', async () => {
  // A file that is only closed when the memory is cleaned up ends the whole program in newer versions of Node.
  const dir = await temp();
  let seen;
  const tools = { connect: (team) => { seen = team.store; throw new Error('no'); } };
  await assert.rejects(Team.open({ dir: path.join(dir, 'simul'), project: dir, agents: [], tools }), /^Error: no$/);
  assert.equal(seen.closed, true);
  await assert.rejects(seen.handle.stat(), /closed|EBADF/);
});

test('a title that is too long ends after a whole word', () => {
  assert.equal(short('Create a task management web application', 30), 'Create a task management web…');
  assert.equal(short('x'.repeat(50), 20), `${'x'.repeat(19)}…`, 'one long word is cut inside');
  assert.equal(short(' two\n lines '), 'two lines');
  assert.equal(firstLine('First.\nSecond.'), 'First', 'a title does not end like a sentence');
});

test('everything that happens is kept in a log, and the state is the same after a restart', async () => {
  const dir = await temp(), a = await store(dir);
  a.add('team', { agents: [{ id: 'codex', title: 'Codex' }] });
  a.add('note', { text: 'hello' });
  await a.close();
  const b = await store(dir);
  assert.deepEqual(b.state, a.state);
  assert.equal(b.add('note', { text: 'again' }).n, 3);
  await b.close();
});

test('a log that was cut off in the middle of a line still opens, and goes on cleanly', async () => {
  const dir = await temp(), a = await store(dir);
  a.add('note', { text: 'one' });
  await a.close();
  await fs.appendFile(path.join(dir, 'events.jsonl'), '{"n":2,"type":"no');
  const b = await store(dir);
  assert.equal(b.n, 1);
  b.add('note', { text: 'two' });
  await b.close();
  const c = await store(dir);
  assert.deepEqual(c.events().map((e) => e.text), ['one', 'two']);
  await c.close();
});

test('when the disk is full nothing gets lost: it is written as soon as there is room again', async () => {
  const dir = await temp(), file = path.join(dir, 'events.jsonl'), a = await Store.open(dir, { empty, reduce, again: 30 }), said = [];
  opened.push(a);
  a.on('unsaved', (why) => said.push(why)).on('saved', () => said.push('saved'));
  a.add('note', { text: 'one' });
  await a.writing;
  // A full disk takes a part of the text and then refuses the rest.
  const { handle } = a, real = handle.appendFile.bind(handle);
  handle.appendFile = async (t) => { await real(t.slice(0, 20)); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  a.add('note', { text: 'two' });
  a.add('note', { text: 'three' });
  await until(() => a.trouble);
  a.add('note', { text: 'four' });
  await wait(100);
  assert.deepEqual(said, ['ENOSPC: no space left on device, write'], 'it is told once');
  assert.deepEqual(a.state.log.map((l) => l.text), ['one', 'two', 'three', 'four'], 'the work of the team goes on with what is known');
  handle.appendFile = real;
  await until(() => !a.trouble);
  a.add('note', { text: 'five' });
  await a.close();
  assert.equal(said.at(-1), 'saved');
  assert.deepEqual((await fs.readFile(file, 'utf8')).trim().split('\n').map((l) => { const e = JSON.parse(l); return [e.n, e.text]; }), [[1, 'one'], [2, 'two'], [3, 'three'], [4, 'four'], [5, 'five']]);
});

test('passing pieces of text are shown live but not kept', async () => {
  const dir = await temp(), a = await store(dir), seen = [];
  a.on('event', (e) => seen.push(e.type));
  a.show('text', { agent: 'codex', text: 'Hel' });
  a.add('note', { text: 'kept' });
  await a.close();
  assert.deepEqual(seen, ['text', 'note']);
  assert.equal((await fs.readFile(path.join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').length, 1);
});

// ---- messages ----

const AGENTS = [{ id: 'antigravity', title: 'Antigravity' }, { id: 'claude-code', title: 'Claude Code' }, { id: 'codex', title: 'Codex' }];
async function team(more = {}) {
  const s = await store();
  s.add('team', { agents: AGENTS });
  const live = [], post = new Post({ store: s, reach: async (agent, text) => { live.push([agent, text]); return more.running ? more.running.includes(agent) : false; }, ...more });
  return { s, post, live };
}

test('a message has everything that is needed to follow it', async () => {
  const { post } = await team();
  const m = await post.send({ from: 'antigravity', to: 'claude-code', type: 'QUESTION', text: 'Which fields has a task?', task: 'T2', needs: 'answer' });
  assert.match(m.id, /^m\d+$/);
  assert.deepEqual([m.from, m.to, m.type, m.task, m.priority, m.needs], ['antigravity', ['claude-code'], 'QUESTION', 'T2', 'normal', 'answer']);
  assert.ok(m.at > 0 && m.thread);
  assert.deepEqual(m.delivery, { 'claude-code': { state: 'waiting' } });
});

test('a message goes straight into the running turn of the receiver', async () => {
  const { post, live, s } = await team({ running: ['codex'] });
  const m = await post.send({ from: 'claude-code', to: 'codex', type: 'INTERFACE', text: 'POST /tasks takes {title}' });
  assert.equal(live[0][0], 'codex');
  assert.match(live[0][1], /Claude Code.*POST \/tasks takes \{title\}/s);
  assert.equal(s.state.messages[m.id].delivery.codex.state, 'delivered');
  assert.equal(s.state.messages[m.id].delivery.codex.how, 'live');
  assert.deepEqual(post.take('codex'), [], 'it is not given a second time');
});

test('a message for an agent that is not working waits, and comes with its next step', async () => {
  const { post, s } = await team();
  const m = await post.send({ from: 'claude-code', to: 'codex', text: 'one' });
  await post.send({ from: 'antigravity', to: 'codex', text: 'two' });
  const text = post.take('codex', 'turn');
  assert.deepEqual(text.map((x) => x.text), ['one', 'two']);
  assert.deepEqual([s.state.messages[m.id].delivery.codex.state, s.state.messages[m.id].delivery.codex.how], ['delivered', 'turn']);
  assert.deepEqual(post.take('codex'), []);
});

test('a small status update does not disturb a running turn', async () => {
  const { post, live } = await team({ running: ['codex'] });
  await post.send({ from: 'claude-code', to: 'codex', type: 'STATUS_UPDATE', text: 'half done', priority: 'low' });
  assert.equal(live.length, 0);
  assert.equal(post.take('codex').length, 1);
});

test('a message to everyone goes to the others, not back to the sender', async () => {
  const { post } = await team();
  const m = await post.send({ from: 'codex', to: 'all', text: 'I start with the tests.' });
  assert.deepEqual(m.to, ['antigravity', 'claude-code']);
  assert.equal(m.type, 'GROUP_MESSAGE');
  await assert.rejects(post.send({ from: 'codex', to: 'gpt', text: 'x' }), /antigravity, claude-code/);
  await assert.rejects(post.send({ from: 'codex', to: 'codex', text: 'x' }), /yourself/);
});

test('a question stays open until it is answered, and the answer goes back into the same thread', async () => {
  const { post, s } = await team();
  const q = await post.send({ from: 'antigravity', to: 'claude-code', type: 'QUESTION', text: 'Which port?', needs: 'answer' });
  assert.deepEqual(post.open('claude-code').map((m) => m.id), [q.id]);
  const a = await post.answer('claude-code', q.id, 'Port 3000.');
  assert.deepEqual([a.type, a.to, a.thread, a.reply_to], ['ANSWER', ['antigravity'], q.thread, q.id]);
  assert.equal(s.state.messages[q.id].answered, a.id);
  assert.deepEqual(post.open('claude-code'), []);
  await assert.rejects(post.answer('codex', q.id, 'no'), /not for you/);
  await assert.rejects(post.answer('claude-code', 'm99', 'no'), /no message m99/);
});

test('someone who asks gets the answer as the result, and it is not delivered again as a message', async () => {
  const { post } = await team();
  const asked = post.ask({ from: 'antigravity', to: 'claude-code', text: 'Which port?' }, 2000);
  const q = await until(() => post.open('claude-code')[0]);
  await post.answer('claude-code', q.id, 'Port 3000.');
  assert.equal((await asked).text, 'Port 3000.');
  assert.deepEqual(post.take('antigravity'), []);
});

test('an answer that comes too late for the waiting tool arrives as a message', async () => {
  const { post } = await team();
  assert.equal(await post.ask({ from: 'antigravity', to: 'claude-code', text: 'Which port?' }, 50), null);
  await post.answer('claude-code', post.open('claude-code')[0].id, 'Port 3000.');
  assert.deepEqual(post.take('antigravity').map((m) => m.text), ['Port 3000.']);
});

test('the same message is not sent twice, and a discussion has an end', async () => {
  const { post } = await team({ longest: 4 });
  const q = await post.send({ from: 'codex', to: 'claude-code', text: 'Use tabs?' });
  await assert.rejects(post.send({ from: 'codex', to: 'claude-code', text: 'Use tabs?' }), /already sent/);
  for (const [from, to] of [['claude-code', 'codex'], ['codex', 'claude-code'], ['claude-code', 'codex']]) await post.send({ from, to, text: `${from} ${Math.random()}`, thread: q.thread });
  await assert.rejects(post.send({ from: 'codex', to: 'claude-code', text: 'And one more thing', thread: q.thread }), /decide/i);
  await post.send({ from: 'user', to: 'codex', text: 'I can always say something', thread: q.thread });
});

test('messages survive a restart: what was waiting is still waiting', async () => {
  const dir = await temp(), a = await store(dir);
  a.add('team', { agents: AGENTS });
  await new Post({ store: a, reach: async () => false }).send({ from: 'codex', to: 'claude-code', type: 'BUG_REPORT', text: 'It breaks', needs: 'action' });
  await a.close();
  const b = await store(dir), post = new Post({ store: b, reach: async () => false });
  assert.deepEqual(post.take('claude-code').map((m) => m.text), ['It breaks']);
  assert.equal((await post.send({ from: 'codex', to: 'claude-code', text: 'new' })).id, 'm2');
  await b.close();
});

// ---- the tools the agents use to talk (MCP) ----

async function mcp(url, token, method, params, id = 1) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }) });
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
}
async function toolServer(handlers = {}) {
  const tools = new Tools({ handlers, waiting: () => [] });
  const server = http.createServer((q, s) => tools.serve(q, s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { tools, url: `http://127.0.0.1:${server.address().port}/mcp`, close: () => server.close() };
}

test('the tools speak MCP, and only with the pass word of a conversation', async () => {
  const { tools, url, close } = await toolServer();
  const token = tools.grant({ agent: 'codex', seat: 'work' });
  assert.equal((await mcp(url, null, 'tools/list')).status, 401);
  assert.equal((await mcp(url, 'wrong', 'tools/list')).status, 401);
  const hello = await mcp(url, token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {} });
  assert.equal(hello.body.result.protocolVersion, '2025-11-25');
  assert.equal((await mcp(url, token, 'notifications/initialized', {}, null)).status, 202);
  assert.equal((await mcp(url, token, 'server/discover')).body.error.code, -32601);
  const names = (await mcp(url, token, 'tools/list')).body.result.tools.map((t) => t.name);
  for (const n of ['send_message', 'receive_messages', 'ask_agent', 'request_review', 'request_file', 'share_interface', 'report_problem', 'update_task', 'get_project_status', 'get_shared_decisions', 'request_assistance']) assert.ok(names.includes(n), n);
  tools.revoke(token);
  assert.equal((await mcp(url, token, 'tools/list')).status, 401);
  close();
});

test('a tool call reaches the team with the name of the agent, and new messages come along with the result', async () => {
  const calls = [];
  const { tools, url, close } = await toolServer({ get_project_status: async (who, args) => { calls.push([who.agent, who.task, args]); return 'All good.'; } });
  tools.waiting = (who) => (who.agent === 'codex' ? [{ id: 'm1', from: 'claude-code', type: 'ANSWER', text: 'Port 3000.', needs: '' }] : []);
  const token = tools.grant({ agent: 'codex', seat: 'work', task: 'T1' });
  const r = (await mcp(url, token, 'tools/call', { name: 'get_project_status', arguments: {} })).body.result;
  assert.deepEqual(calls, [['codex', 'T1', {}]]);
  assert.match(r.content[0].text, /^All good\./);
  assert.match(r.content[0].text, /Port 3000\./);
  close();
});

test('wrong input to a tool is explained to the agent instead of doing something strange', async () => {
  const { tools, url, close } = await toolServer({ send_message: async () => 'sent', ask_agent: async () => { throw new Error('Codex is not in this team.'); } });
  const token = tools.grant({ agent: 'codex', seat: 'work' });
  const call = async (name, args) => (await mcp(url, token, 'tools/call', { name, arguments: args })).body.result;
  const missing = await call('send_message', { to: 'claude-code' });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /"text" is missing/);
  assert.match((await call('send_message', { to: 'claude-code', text: 5 })).content[0].text, /"text" has to be a string/);
  assert.match((await call('send_message', { to: 'claude-code', text: 'x', priority: 'urgent!!' })).content[0].text, /high, normal, low/);
  assert.deepEqual([(await call('ask_agent', { to: 'x', question: 'y' })).isError, (await call('nonsense', {})).isError], [true, true]);
  close();
});

test('a conversation that only answers or reviews cannot start new questions, so nobody waits in a circle', async () => {
  const { tools, url, close } = await toolServer({ ask_agent: async () => 'x' });
  const token = tools.grant({ agent: 'codex', seat: 'desk' });
  const list = async (t) => (await mcp(url, t, 'tools/list')).body.result.tools, all = await list(token), only = (n) => /^Only at your workplace\./.test(all.find((t) => t.name === n).description);
  assert.deepEqual([only('ask_agent'), only('request_review'), only('get_project_status')], [true, true, false]);
  assert.deepEqual(all, await list(tools.grant({ agent: 'codex', seat: 'work' })), 'both conversations begin with the same text, so a service has to read it only once');
  const { isError, content } = (await mcp(url, token, 'tools/call', { name: 'ask_agent', arguments: { to: 'x', question: 'y' } })).body.result;
  assert.equal(isError, true);
  assert.match(content[0].text, /only at your workplace/);
  assert.ok(TOOLS.every((t) => t.description.length > 20));
  close();
});

// ---- tasks ----

const plan = (tasks, more = {}) => ({ summary: 's', tasks: tasks.map((t) => ({ title: t.id, kind: 'backend', owner: 'codex', goal: 'g', files: [`${t.id}.js`], needs: [], done_when: ['it works'], ...t })), ...more });

test('a plan is checked before anyone works by it, and each mistake is named', () => {
  const ids = AGENTS.map((a) => a.id);
  assert.deepEqual(checkPlan(plan([{ id: 'T1' }, { id: 'T2', needs: ['T1'] }]), ids).problems, []);
  const bad = checkPlan(plan([{ id: 'T1', needs: ['T3'] }, { id: 'T2', owner: 'gemini' }, { id: 'T3', needs: ['T1'] }, { id: 'T6' }, { id: 'T6', files: ['six.js'] }, { id: 'T4', needs: ['T9'], done_when: [] }, { id: 'T5', files: ['T1.js'] }]), ids).problems.join('\n');
  for (const re of [/T1.*T3.*circle/, /T2.*gemini/, /two tasks.*T6/i, /T4.*T9/, /T4.*done/, /T1\.js.*T1.*T5|T1.*T5.*T1\.js/]) assert.match(bad, re);
  assert.deepEqual(checkPlan(plan([{ id: 'T1', files: ['src/'] }, { id: 'T2', files: ['src/a.js'], needs: ['T1'] }]), ids).problems, [], 'one after the other may touch the same files');
  assert.match(checkPlan(plan([{ id: 'T1', files: ['src/'] }, { id: 'T2', files: ['src/a.js'] }]), ids).problems[0], /src/);
  assert.match(checkPlan({ tasks: 'x' }, ids).problems[0], /tasks/);
  // A plan can call an agent by its name. Which one that is, the team knows.
  const named = checkPlan({ tasks: [{ id: 'T1', owner: 'Claude Code', goal: 'x', done_when: ['x'], uses: ['api'] }], interfaces: [{ name: 'api', owner: 'Claude' }] }, ids, (x) => ({ 'Claude Code': 'claude-code', Claude: 'claude-code' })[x] || x);
  assert.deepEqual([named.problems, named.tasks[0].owner, named.tasks[0].provides], [[], 'claude-code', ['api']]);
  assert.deepEqual(checkPlan(plan([{ id: 'T1', files: ['./src/', 'a//b.js', '../out.js', '/etc/x'] }]), ids).tasks[0].files, ['src/', 'a/b.js', 'etc/x'], 'paths are clean and stay inside');
});

test('a task only moves along the allowed steps, and a finished one needs its checks', async () => {
  const s = await store(), board = new Board({ store: s });
  board.add(plan([{ id: 'T1' }, { id: 'T2', needs: ['T1'] }]).tasks);
  assert.deepEqual(Object.values(s.state.tasks).map((t) => t.state), ['READY', 'BLOCKED']);
  assert.throws(() => board.move('T1', 'VERIFIED'), /READY.*VERIFIED/);
  for (const x of ['RUNNING', 'VERIFYING', 'AWAITING_REVIEW', 'REVIEWING']) board.move('T1', x);
  assert.throws(() => board.move('T1', 'VERIFIED'), /review/);
  s.add('commit', { task: 'T1', agent: 'codex', commit: 'c1', files: [{ path: 'T1.js', status: 'new' }] });
  s.add('verdict', { task: 'T1', commit: 'old', state: 'APPROVED', ok: true });
  assert.throws(() => board.move('T1', 'VERIFIED'), /review/, 'an approval of an older version does not count');
  s.add('review', { task: 'T1', commit: 'c1', by: 'claude-code', status: 'APPROVED', files: [], issues: [] });
  assert.throws(() => board.move('T1', 'VERIFIED'), /review/, 'one approval alone does not say that there are enough');
  s.add('verdict', { task: 'T1', commit: 'c1', state: 'APPROVED', ok: true });
  s.add('check', { task: 'T1', commit: 'c1', ok: false });
  assert.throws(() => board.move('T1', 'VERIFIED'), /tests/);
  s.add('check', { task: 'T1', commit: 'c1', ok: true });
  board.move('T1', 'VERIFIED');
  assert.equal(s.state.tasks.T2.state, 'BLOCKED', 'it needs the merged result, not only a finished one');
  s.add('merge', { task: 'T1', ok: true, commit: 'm1' });
  board.refresh();
  assert.equal(s.state.tasks.T2.state, 'READY');
});

test('when a task fails for good, what depends on it is skipped and says why', async () => {
  const s = await store(), board = new Board({ store: s });
  board.add(plan([{ id: 'T1' }, { id: 'T2', needs: ['T1'] }, { id: 'T3', needs: ['T2'] }, { id: 'T4' }]).tasks);
  board.move('T1', 'RUNNING');
  board.move('T1', 'FAILED', 'nobody could do it');
  board.refresh();
  assert.deepEqual(Object.values(s.state.tasks).map((t) => t.state), ['FAILED', 'SKIPPED', 'SKIPPED', 'READY']);
  assert.match(s.state.tasks.T3.why, /T2/);
});

test('the tasks that others wait for go first', async () => {
  const s = await store(), board = new Board({ store: s });
  board.add(plan([{ id: 'T1' }, { id: 'T2' }, { id: 'T3', needs: ['T2'] }, { id: 'T4', needs: ['T3'] }]).tasks);
  assert.deepEqual(board.ready().map((t) => t.id), ['T2', 'T1']);
});

test('who does a task is decided by reasons that can be read', () => {
  const agents = AGENTS.map((a) => ({ ...a, state: 'ready', limits: null, doing: {} }));
  const task = { id: 'T1', kind: 'frontend', owner: 'codex' };
  assert.equal(chooseAgent(task, agents, {}).id, 'codex', 'the plan is followed');
  assert.equal(chooseAgent(task, agents, { roles: { frontend: 'antigravity' } }).id, 'antigravity', 'the user decides');
  assert.match(chooseAgent(task, agents, { roles: { frontend: 'antigravity' } }).why, /you/i);
  assert.equal(chooseAgent(task, agents.map((a) => (a.id === 'codex' ? { ...a, state: 'limit' } : a)), {}).id !== 'codex', true);
  const rate = (id) => ({ antigravity: 0.9, 'claude-code': 0.5, codex: 0.2 })[id];
  const best = chooseAgent(task, agents, { rate });
  assert.equal(best.id, 'antigravity');
  assert.match(best.why, /90/);
  assert.equal(chooseAgent(task, agents, { not: ['antigravity', 'claude-code', 'codex'] }), null);
  assert.equal(chooseAgent({ ...task, owner: null }, agents, { queued: { antigravity: 2, 'claude-code': 2, codex: 0 } }).id, 'codex', 'the one with the least to do');
});

// ---- reviews ----

const FILES = [{ path: 'a.js', version: 'aaa' }, { path: 'b.js', version: 'bbb' }];
const reply = (o) => `Here is my review.\n\`\`\`json\n${JSON.stringify({ status: 'APPROVED', reviewedFiles: FILES, issues: [], checked: ['npm test'], notChecked: [], ...o })}\n\`\`\``;

test('a review only counts as an approval when it is clear and covers every changed file in its exact version', () => {
  assert.equal(readReview(reply({}), FILES).status, 'APPROVED');
  const partly = readReview(reply({ reviewedFiles: [FILES[0]] }), FILES);
  assert.deepEqual([partly.status, partly.missing], ['PARTIALLY_VERIFIED', ['b.js']]);
  const old = readReview(reply({ reviewedFiles: [FILES[0], { path: 'b.js', version: 'old' }] }), FILES);
  assert.deepEqual([old.status, old.missing], ['PARTIALLY_VERIFIED', ['b.js']]);
  for (const x of ['Looks good to me! APPROVED', '{"status":"APPROVED"', reply({ status: 'FINE' }), '', reply({ issues: 'none' })]) assert.equal(readReview(x, FILES).status, 'VERIFICATION_FAILED', x);
  assert.match(readReview('Looks good', FILES).why, /JSON/);
});

test('a version in a review has to be exactly the one of the file, nothing shorter, longer or of another kind', () => {
  const files = [{ path: 'a.js', version: 'abcdef123456' }], as = (...versions) => readReview(reply({ reviewedFiles: versions.map((version) => ({ path: 'a.js', version })) }), files);
  assert.deepEqual([as('abcdef123456').status, as('abcdef123456').missing], ['APPROVED', []]);
  const wrong = ['abc', 'abcdef12345', 'abcdef123456extra', 'old', 'ABCDEF123456', 'abcdef123456 ', ' abcdef123456', '', '*', null, undefined, 0, 123456, true, ['abcdef123456'], { version: 'abcdef123456' }];
  for (const v of wrong) assert.deepEqual([as(v).status, as(v).missing], ['PARTIALLY_VERIFIED', ['a.js']], JSON.stringify(v));
  assert.equal(as('abcdef123456', 'old').status, 'PARTIALLY_VERIFIED', 'two versions of one file contradict each other');
  assert.equal(as('abcdef123456', 'abcdef123456').status, 'APPROVED');
  for (const f of [null, 'a.js', 7, [], { path: 'a.js' }, { version: 'abcdef123456' }, { path: 'b.js', version: 'abcdef123456' }]) assert.equal(readReview(reply({ reviewedFiles: [f] }), files).status, 'PARTIALLY_VERIFIED', JSON.stringify(f));
  assert.equal(readReview(reply({ reviewedFiles: [{ path: 'a.js', version: undefined }] }), [{ path: 'a.js' }]).status, 'PARTIALLY_VERIFIED', 'a file without a known version was never read');
});

test('files that were deleted or never made are named with that word, and with nothing else', () => {
  const files = [{ path: 'gone.js', version: 'deleted' }, { path: 'never.js', version: 'missing' }], as = (a, b) => readReview(reply({ reviewedFiles: [{ path: 'gone.js', version: a }, { path: 'never.js', version: b }] }), files);
  assert.equal(as('deleted', 'missing').status, 'APPROVED');
  assert.deepEqual(as('missing', 'deleted').missing, ['gone.js', 'never.js']);
  assert.deepEqual(as('abcdef123456', 'miss').missing, ['gone.js', 'never.js']);
});

test('how many reviews a part needs follows from its risk and from what the user asked for', () => {
  const q = (t, more = {}) => { const r = quorum({ owner: 'a', ...t }, { depth: 'auto', reviewers: [], ...more }); return [r.need, r.must]; };
  assert.deepEqual(q({}, { depth: 'fast' }), [1, []]);
  assert.deepEqual(q({ risk: 'high' }, { depth: 'fast' }), [1, []]);
  assert.deepEqual(q({}), [1, []]);
  assert.deepEqual(q({ risk: 'high' }), [2, []]);
  assert.deepEqual(q({}, { depth: 'deep' }), [2, []]);
  assert.deepEqual(q({ reviewers: 2 }), [2, []]);
  assert.deepEqual(q({}, { reviewers: ['b', 'c'] }), [2, ['b', 'c']]);
  assert.deepEqual(q({}, { reviewers: ['a', 'b'] }), [1, ['b']], 'nobody reviews their own work');
  assert.deepEqual(q({ risk: 'high' }, { reviewers: ['b'] }), [2, ['b']], 'naming one reviewer does not make a dangerous part need fewer');
});

test('reviews are only enough when as many as asked for approve, and each other result has a name of its own', () => {
  const r = (by, status, more = {}) => ({ by, status, missing: [], ...more }), of = (need, list, more = {}) => judge(list, { need, must: [], ...more });
  assert.deepEqual([of(1, [r('b', 'APPROVED')]).state, of(1, [r('b', 'APPROVED')]).ok], ['APPROVED', true]);
  assert.equal(of(2, [r('b', 'APPROVED'), r('c', 'APPROVED')]).state, 'APPROVED');
  for (const other of ['REVIEW_TIMEOUT', 'VERIFICATION_FAILED', 'PARTIALLY_VERIFIED']) { const v = of(2, [r('b', 'APPROVED'), r('c', other)]); assert.deepEqual([v.state, v.full], ['APPROVED_WITH_EXCEPTIONS', false], other); }
  assert.deepEqual([of(2, [r('b', 'APPROVED'), r('c', 'CHANGES_REQUIRED')]).state, of(2, [r('b', 'APPROVED'), r('c', 'CHANGES_REQUIRED')]).ok], ['CHANGES_REQUIRED', false]);
  assert.equal(of(1, [r('b', 'PARTIALLY_VERIFIED'), r('c', 'PARTIALLY_VERIFIED')]).state, 'PARTIALLY_VERIFIED');
  assert.equal(of(1, [r('b', 'PARTIALLY_VERIFIED', { missing: ['a.js'] })]).ok, false, 'a file that nobody read');
  for (const other of ['REVIEW_TIMEOUT', 'VERIFICATION_FAILED']) assert.deepEqual([of(1, [r('b', other)]).state, of(1, [r('b', other)]).ok], ['VERIFICATION_FAILED', false]);
  assert.deepEqual([of(1, []).state, of(1, []).ok], ['VERIFICATION_FAILED', false]);
  assert.deepEqual([of(1, [r('a', 'APPROVED', { self: true })]).state, of(1, [r('a', 'APPROVED', { self: true })]).full], ['SELF_REVIEWED', false]);
  assert.equal(of(1, [r('a', 'APPROVED', { self: true }), r('b', 'APPROVED')]).state, 'APPROVED', 'the word of the author does not count, and does not harm');
  assert.equal(of(2, [r('a', 'APPROVED', { self: true }), r('b', 'APPROVED')]).state, 'APPROVED_WITH_EXCEPTIONS', 'the author is not a second reviewer');
  // A reviewer that the user requires cannot be replaced by another one.
  assert.equal(of(1, [r('b', 'APPROVED')], { must: ['c'] }).state, 'APPROVED_WITH_EXCEPTIONS');
  assert.deepEqual(of(1, [r('b', 'APPROVED')], { must: ['c'] }).lacks, ['c']);
  assert.equal(of(1, [r('c', 'APPROVED')], { must: ['c'] }).state, 'APPROVED');
  // Strict: what is not complete does not pass.
  for (const list of [[r('b', 'APPROVED'), r('c', 'REVIEW_TIMEOUT')], [r('b', 'PARTIALLY_VERIFIED')], [r('a', 'APPROVED', { self: true })]]) assert.equal(of(2, list, { strict: true }).ok, false);
  // The newest word of a reviewer counts, and a third agent settles a disagreement without wiping out other approvals.
  assert.equal(of(1, [r('b', 'APPROVED'), r('b', 'CHANGES_REQUIRED')]).state, 'CHANGES_REQUIRED');
  assert.equal(of(2, [r('b', 'APPROVED'), r('c', 'CHANGES_REQUIRED'), r('d', 'APPROVED', { settles: true })]).state, 'APPROVED');
});

test('an approval with a serious problem in it is not an approval', () => {
  const issue = (severity) => ({ severity, file: 'a.js', description: 'wrong', recommendation: 'right' });
  assert.equal(readReview(reply({ issues: [issue('critical')] }), FILES).status, 'CHANGES_REQUIRED');
  assert.equal(readReview(reply({ issues: [issue('minor')] }), FILES).status, 'APPROVED');
  assert.equal(readReview(reply({ status: 'CHANGES_REQUIRED', issues: [] }), FILES).status, 'VERIFICATION_FAILED', 'it has to say what to change');
  assert.equal(readReview(reply({ status: 'CHANGES_REQUIRED', issues: [issue('minor')] }), FILES).status, 'APPROVED', 'small wishes do not hold the work up');
});

test('the same failure is recognised, so nobody tries the same thing for ever', () => {
  const a = fingerprint({ checks: ['not ok 3 - adds a task (12.4ms)\n  at /tmp/x1/app.js:10:4'], issues: [] });
  assert.equal(a, fingerprint({ checks: ['not ok 3 - adds a task (99ms)\n  at /tmp/zz/app.js:10:4'], issues: [] }));
  assert.notEqual(a, fingerprint({ checks: ['not ok 4 - deletes a task'], issues: [] }));
});

// ---- memory ----

test('the memory gives a task what matters for it, with where it comes from, inside a fixed size', async () => {
  const s = await store(), memory = new Memory({ store: s });
  memory.save({ kind: 'decision', title: 'Storage', text: 'Tasks are kept in a JSON file.', by: 'claude-code' });
  memory.save({ kind: 'decision', title: 'Colours', text: 'Blue and white.', by: 'antigravity' });
  memory.share({ name: 'tasks API', text: 'GET /tasks gives [{id, title, done}]', by: 'claude-code', task: 'T1' });
  memory.save({ kind: 'lesson', title: 'Port', text: 'Port 5000 is taken on this computer.', by: 'codex', about: ['server.js'] });
  const text = memory.brief({ uses: ['tasks API'], files: ['server.js'], text: 'storage of tasks' }, 600);
  assert.match(text, /GET \/tasks/);
  assert.match(text, /Claude Code|claude-code/);
  assert.match(text, /Port 5000/);
  assert.ok(text.length <= 600);
  assert.match(memory.search('colours blue'), /Blue and white/);
  assert.match(memory.search('nothing like this at all'), /nothing/i);
});

test('an interface has versions, and everyone who built on the old one is known', async () => {
  const s = await store(), memory = new Memory({ store: s });
  assert.equal(memory.share({ name: 'tasks API', text: 'v1', by: 'claude-code' }).version, 1);
  memory.read('tasks API', 'codex');
  assert.equal(memory.share({ name: 'tasks API', text: 'v1', by: 'claude-code' }).same, true);
  const next = memory.share({ name: 'Tasks api', text: 'v2', by: 'claude-code' });
  assert.deepEqual([next.version, next.name, next.outdated], [2, 'tasks API', ['codex']]);
});

test('two decisions about the same thing do not live side by side', async () => {
  const s = await store(), memory = new Memory({ store: s });
  const a = memory.save({ kind: 'decision', title: 'Storage', text: 'A JSON file.', by: 'claude-code' });
  const b = memory.save({ kind: 'decision', title: 'storage', text: 'SQLite.', by: 'codex' });
  assert.equal(b.against.id, a.id);
  assert.equal(b.status, 'open', 'it waits until the team agrees');
  memory.settle(b.id);
  assert.doesNotMatch(memory.search('storage'), /JSON file/);
  assert.match(memory.search('storage'), /SQLite/);
});

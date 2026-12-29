// The way from the page to the teams and to the classroom, over real HTTP. The agents are stand-ins and scripts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { opener } from '../server/http.mjs';
import { start } from '../server/start.mjs';
import { folder } from './fakes/folder.mjs';
import { install, mode } from './fakes/install.mjs';

// The practice class plays its script without the pauses that people need to follow it.
process.env.SIMUL_PRACTICE_SPEED ||= '25';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function computer(t, { programs = ['agy', 'claude', 'codex'], pace = 0.02, ...more } = {}) {
  const dir = folder('server'), bin = await install(path.join(dir, 'bin'), programs), home = path.join(dir, 'simul');
  const s = await start({ home, port: 0, userHome: dir, folders: false, platform: 'linux', pace, env: { PATH: bin, HOME: dir }, checks: { run: async () => ({ skipped: true, why: 'not in this test' }), close: async () => {} }, ...more });
  t.after(() => s.close());
  return { dir, home, ...s, ...client(s) };
}

function client({ address, secret }) {
  const ask = (way, { method = 'GET', body, headers = {} } = {}) => fetch(`${address}/api/${way}`, { method, headers: { 'x-simul': secret, ...(method === 'GET' ? {} : { origin: address }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const get = async (way) => { const r = await ask(way), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; };
  const post = async (way, body = {}) => { const r = await ask(way, { method: 'POST', body }), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; };
  // Reads events until one fits.
  const live = async (way, until, ms = 40000) => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(new Error('waited too long')), ms), seen = [];
    const res = await fetch(`${address}/api/${way}`, { headers: { 'x-simul': secret }, signal: stop.signal });
    assert.equal(res.status, 200);
    let rest = '';
    try {
      for await (const piece of res.body.pipeThrough(new TextDecoderStream())) {
        const list = (rest + piece).split('\n');
        rest = list.pop();
        for (const l of list) if (l.trim()) { const e = JSON.parse(l); seen.push(e); if (until(e)) return seen; }
      }
      return seen;
    } finally { clearTimeout(timer); stop.abort(); }
  };
  return { ask, get, post, live };
}

// A request with exactly these headers. fetch does not let a program choose its Host.
const raw = (address, way, headers, method = 'GET') => new Promise((ok, no) => { const u = new URL(address); http.request({ host: '127.0.0.1', port: u.port, path: way, method, headers }, (res) => { let s = ''; res.on('data', (d) => { s += d; }).on('end', () => ok({ status: res.statusCode, text: s, headers: res.headers })); }).on('error', no).end(); });

describe('the server', { concurrency: 4 }, () => {
test('only the page that was opened by simul ai gets an answer', async (t) => {
  const { address, secret, ask, home, way } = await computer(t);
  assert.equal((await fetch(address)).status, 200, 'the page itself has no secrets in it');
  assert.equal((await fetch(`${address}/api/setup`)).status, 401);
  assert.equal((await fetch(`${address}/api/setup`, { headers: { 'x-simul': 'x'.repeat(secret.length) } })).status, 401);
  assert.equal((await ask('setup')).status, 200);
  const port = new URL(address).port;
  assert.equal((await raw(address, '/api/setup', { host: `evil.example:${port}`, 'x-simul': secret })).status, 403, 'a name that points to this computer');
  assert.equal((await ask('look', { method: 'POST', body: {}, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await raw(address, '/api/look', { host: `localhost:${port}`, 'x-simul': secret }, 'POST')).status, 403, 'a change has to come from the page');
  // The door is a small private file, so that the secret is not in the list of running programs.
  const door = path.join(home, '.agents', 'open.html');
  assert.equal(way.file, door);
  assert.equal(await mode(door), 0o600);
  assert.ok((await fs.readFile(door, 'utf8')).includes(`${address}/#open=${secret}`));
});

test('the page learns what is here, and looking at the agents is a step of its own', async (t) => {
  const { get, post } = await computer(t, { programs: ['claude'] });
  const s = await get('setup');
  assert.equal(s.agents, null, 'nothing has to be waited for');
  assert.deepEqual(s.modes.map((m) => m.id), ['auto', 'team', 'trio', 'checked', 'duo', 'pair', 'solo', 'debate', 'compete', 'direct']);
  assert.ok(s.modes.every((m) => m.title && m.text));
  assert.deepEqual(s.projects, []);
  const agents = (await post('look')).agents;
  assert.deepEqual(agents.map((a) => a.state), ['missing', 'ready', 'missing']);
  assert.deepEqual((await get('setup')).agents.map((a) => a.id), agents.map((a) => a.id));
  assert.equal((await post('choose', { id: 'claude-code', model: 'claude-x' })).agent.model, 'claude-x');
  await assert.rejects(post('choose', { id: 'claude-code', pay: 'key' }), /no key/i);
  assert.deepEqual((await post('test', { id: 'claude-code' })).steps.map((x) => [x.name, x.ok]), [['start', true], ['locked', true]]);
  assert.ok((await get('models/claude-code')).models.length);
  await assert.rejects(get('models/nobody'), /no agent/);
});

test('a team is started, followed live, and its files, changes and result can be looked at', async (t) => {
  const { get, post, live, home, address } = await computer(t);
  const { id } = await post('team', { practice: true });
  const seen = await live(`team/${id}/live`, (e) => e.type === 'run-state' && e.state !== 'running');
  assert.equal(seen[0].type, 'hello');
  assert.equal(seen[0].practice, true);
  assert.equal(seen.at(-1).state, 'done', seen.at(-1).text);
  assert.ok(seen.some((e) => e.type === 'message' && e.kind === 'QUESTION' && e.from === 'antigravity'));
  assert.ok(seen.some((e) => e.type === 'text'), 'also sentences while they are written');
  assert.ok(seen.every((e, i) => !e.n || i === 0 || !seen[i - 1].n || e.n > seen[i - 1].n), 'in the right order');

  const hello = (await live(`team/${id}/live`, () => true))[0];
  assert.equal(hello.state.run.state, 'done');
  const files = await get(`team/${id}/files`);
  assert.ok(files.files.includes('public/app.js') && files.files.includes('server.mjs'));
  assert.match((await get(`team/${id}/file?path=server.mjs`)).text, /createServer/);
  await assert.rejects(get(`team/${id}/file?path=../project.json`), /not found/);
  await assert.rejects(get(`team/${id}/file?path=server.mjs&from=nobody`), /not found/);
  assert.ok((await get(`team/${id}/files?from=codex`)).files.length, 'the copy of one agent');
  const d = await get(`team/${id}/diff?of=T2`);
  assert.ok(d.files.some((f) => f.path === 'public/app.js' && f.status === 'new' && f.add > 10));
  assert.match(d.diff, /^diff --git a\/public\/app\.js/m);
  assert.ok((await get(`team/${id}/diff?of=all`)).files.length > d.files.length);
  await assert.rejects(get(`team/${id}/diff?of=--output=x`), /not found/);
  const { report, text } = await get(`team/${id}/report`);
  assert.ok(report.agents.every((a) => a.practice) && report.files.length > 3);
  assert.match(text, /practice run.*no AI was asked/);

  // The result is in the folder. It can be taken back, and put there again.
  const there = () => fs.readFile(path.join(home, id, 'server.mjs'), 'utf8').then(() => true, () => false);
  assert.equal(await there(), true);
  await post(`team/${id}/undo`);
  assert.equal(await there(), false);
  assert.equal((await live(`team/${id}/live`, () => true))[0].state.delivered.undone, true);
  await post(`team/${id}/deliver`);
  assert.equal(await there(), true);
  assert.equal((await get('setup')).projects[0].id, id);
  await assert.rejects(get('team/nothing/files'), (e) => e.status === 404);
  assert.equal(address.startsWith('http://localhost:'), true);
});

test('the user can pause, go on, stop, and talk to one agent or to everyone', async (t) => {
  const { post, live } = await computer(t, { pace: 1 });
  const { id } = await post('team', { practice: true }), state = async () => (await live(`team/${id}/live`, () => true))[0].state;
  await post(`team/${id}/pause`);
  assert.equal((await state()).run.state, 'paused');
  await post(`team/${id}/resume`);
  assert.equal((await state()).run.state, 'running');
  await post(`team/${id}/say`, { to: 'all', text: 'Keep it simple.' });
  const s = await state();
  assert.ok(Object.values(s.messages).some((m) => m.from === 'user' && m.text === 'Keep it simple.' && m.to.length === 3));
  await post(`team/${id}/link`, { a: 'codex', b: 'antigravity', on: false });
  await assert.rejects(post(`team/${id}/link`, { a: 'codex', b: 'nobody', on: false }), /no agent/);
  await assert.rejects(post(`team/${id}/say`, { to: 'nobody', text: 'x' }), /no agent/);
  await assert.rejects(post(`team/${id}/say`, { to: 'all', text: ' ' }), /no text/);
  await post(`team/${id}/stop`);
  assert.equal((await state()).run.state, 'stopped');
  await assert.rejects(post(`team/${id}/pause`), /not working/);
});

test('a page of a project is shown from another address, and only that project', async (t) => {
  const { post, live, get, home, preview } = await computer(t);
  const { id } = await post('team', { practice: true });
  await live(`team/${id}/live`, (e) => e.type === 'run-state' && e.state !== 'running');
  const { view } = await get(`team/${id}/files`);
  assert.ok(view.startsWith(preview) && view.endsWith('/public/index.html'), view);
  const root = view.replace(/public\/index\.html$/, '');
  const r = await fetch(view);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<html/i);
  await fs.writeFile(path.join(home, id, '.secret'), 'x');
  for (const bad of ['.secret', '%2e%2e/%2e%2e/.agents/pass', 'nothing.html']) assert.equal((await fetch(root + bad)).status, 404, bad);
  assert.equal((await fetch(root.replace(/\/[^/]+\/$/, '/wrong/'))).status, 404, 'another project cannot guess the address');
  // Pages often name their files from the top. The page they belong to tells which project is meant.
  const moved = await fetch(`${preview}/public/app.js`, { headers: { referer: view }, redirect: 'manual' });
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, new URL(`${root}public/app.js`).pathname]);
  assert.equal((await fetch(`${preview}/public/app.js`)).status, 404);
  assert.equal((await fetch(`${preview}/api/setup`)).status, 404, 'there are no controls at this address');
});

test('a second computer is connected with an invitation, and the first page sees it at once', async (t) => {
  const link = (name) => ({ link: { name, port: 0, where: () => ['127.0.0.1'], waits: [20] } }), main = await computer(t, { programs: ['claude'], ...link('MacBook') }), studio = await computer(t, { programs: ['codex'], ...link('Studio') });
  await main.post('look');
  assert.deepEqual((await main.get('setup')).link, { name: 'MacBook', computers: [], invitation: null, helps: { main: '', connected: false, trouble: '', working: [] }, trouble: '' });
  const { invitation } = await main.post('computers/invite'), seen = main.live('live', (e) => e.agents?.some((a) => a.id === 'codex-on-studio'));
  assert.match(invitation.line, /^simul \d+ /);
  await assert.rejects(studio.post('computers/join', { line: 'hello' }), /not an invitation/);
  assert.equal((await studio.post('computers/join', { line: invitation.line })).helps.main, 'MacBook');
  const now = (await seen).at(-1);
  assert.deepEqual([now.type, now.link.computers[0].name, now.link.computers[0].connected, now.link.invitation], ['agents', 'Studio', true, null]);
  assert.equal((await main.post('computers/remove', { id: now.link.computers[0].id })).computers.length, 0);
  assert.equal((await studio.post('computers/leave')).helps.main, '');
  await assert.rejects(main.post('computers/close'), /not found/i);
  await assert.rejects(main.post('computers/constructor'), /not found/i);
});

test('the classroom with API keys still works the same way', async (t) => {
  const { get, post, live, dir } = await computer(t);
  const c = await get('classroom');
  assert.ok(c.providers.some((p) => p.id === 'claude') && c.levels.auto);
  await assert.rejects(post('start', { request: 'x', seats: [{ provider: 'claude', model: 'm' }] }), /API key/);
  for (const folder of ['/', dir]) await assert.rejects(post('start', { request: 'x', folder, seats: [{ provider: 'claude', model: 'm' }] }), /project folder itself/, 'nobody wants everything on their computer in a project');
  const { id } = await post('start', { practice: true });
  const seen = await live(`room/${id}`, (e) => e.type === 'status' && e.status !== 'running', 60000);
  assert.equal(seen[0].type, 'hello');
  assert.equal(seen.at(-1).status, 'done');
  assert.ok((await get(`files/${id}`)).files.length);
  assert.match((await get(`files/${id}`)).view, /\.html$/);
  const p = (await get('setup')).projects.find((x) => x.id === id);
  assert.deepEqual([p.kind, p.state], ['classroom', 'done']);
});

test('started from the Terminal, it says where it is, and ends all its work when it is closed', { skip: process.platform === 'win32' && 'Windows has no signal for this that another program could send' }, async () => {
  const home = folder('cli');
  const p = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { env: { PATH: process.env.PATH, HOME: home, SIMUL_HOME: path.join(home, 'simul'), PORT: '48190', SIMUL_NO_BROWSER: '1' } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  for (const end = Date.now() + 15000; !/#open=/.test(out) && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  const [, address, secret] = out.match(/(http:\/\/localhost:\d+)\/#open=(\S+)/) || assert.fail(out);
  const { post } = client({ address, secret });
  const { id } = await post('team', { practice: true });
  assert.ok(id);
  const gone = new Promise((r) => p.on('exit', (code) => r(code)));
  p.kill('SIGTERM');
  assert.equal(await gone, 0);
  const last = (await fs.readFile(path.join(home, 'simul', '_teams', id, 'events.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.type === 'run-state').at(-1);
  assert.equal(last.state, 'stopped');
});
});

test('a page is opened with the program of this system, and out of WSL with the browser of Windows', () => {
  assert.deepEqual(opener('/home/dana/a b/open.html', { platform: 'darwin' }), ['open', '/home/dana/a b/open.html']);
  assert.deepEqual(opener('C:\\Users\\dana\\open.html', { platform: 'win32' }), ['explorer', 'C:\\Users\\dana\\open.html']);
  assert.deepEqual(opener('/home/dana/a b/open.html', { platform: 'linux', env: {} }), ['xdg-open', '/home/dana/a b/open.html']);
  assert.deepEqual(opener('/home/dana/a b/open.html', { platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu-24.04' } }), ['explorer.exe', '\\\\wsl.localhost\\Ubuntu-24.04\\home\\dana\\a b\\open.html']);
  assert.deepEqual(opener('/mnt/c/Users/dana/open.html', { platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' } }), ['explorer.exe', '\\\\wsl.localhost\\Ubuntu\\mnt\\c\\Users\\dana\\open.html']);
});

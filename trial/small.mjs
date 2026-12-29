// The small test with all three real agents: one little app, fixed parts, and one thing that nobody can guess. The
// developer of the server chooses the words for the priority of a task, and the developer of the page has to ask for
// them. So it can be seen in the files afterwards whether an answer really arrived and was used.
//
// Here are the instruction, the points that decide at the end, the steps that have to be seen in the events, and
// developers who are scripts, for rehearsing all of it without any AI.
import { CRITERIA } from './app.mjs';

export const REQUEST = `Build a very small task app with Node.js, without any packages from the internet. Keep it short: one file for the server, one page with its script, one file with tests.

The app:
- A page at / on which people can add a task, tick it off and delete it. It also works on phones.
- Every task has a priority out of three. The page has a list (a <select>) to choose it from, and shows it with each task.
- A server with a JSON API. "npm start" starts it. It listens on 127.0.0.1 at the port in the environment variable PORT. It keeps the tasks in a JSON file in the folder "data", and they are still there after a new start.
- A task without a title, or with a priority that does not exist, is refused with a status from 400 to 499, and nothing is saved then. Without a priority a new task gets the first one. A change to a task that does not exist gives 404.
- A title is always shown as plain text. HTML in a title must never run in the page.
- "npm test" runs automated tests of the API.
- The file api.json says how the API is called. The names in it are yours to choose: { "list": { "method": "", "path": "" }, "add": { "method": "", "path": "" }, "change": { "method": "", "path": "with {id} in it" }, "remove": { "method": "", "path": "with {id} in it" }, "fields": { "id": "", "title": "", "done": "", "priority": "" }, "priorities": ["", "", ""] }. The fields are the names in a task. "list" gives a JSON array of all tasks, "add" gives the new task, and "add" and "change" take JSON.

How you work together on it, in three parts that are built at the same time:
- The server, with api.json and package.json. Its developer first shares the API with share_interface under the name "tasks API", before writing any code: the calls, the fields, the errors. It chooses three words of its own for the priorities, which nobody would guess, so not low, medium or high. It does not write the words into the interface, but says there that they are to be asked for.
- The page. Its developer asks the developer of the server with ask_agent for the exact words of the priorities and for the first one, and builds the list with the answer. It does not guess, and does not look for them in files.
- The tests, in one file. Their developer works from the shared interface and not from the code of the server, and reads the priorities out of api.json when the tests run. A mistake that the tests find is reported to the one who made it.`;

export const POINTS = [...CRITERIA.filter(([id]) => id !== 'tests'), ['priority', 'A priority is kept, the first one is given without one, and an unknown one is refused'], ['choice', 'The page offers exactly the priorities that the server knows'], ...CRITERIA.filter(([id]) => id === 'tests')];
const WORDS = /priorit/i;

// The ten steps of this test, each one with what was recorded, or with what is missing. ok: null means that there was no
// occasion. s: the state after the run. project: how the finished files look, { path: text }.
export function steps({ s, events, files, api, owners, accepted, title }) {
  const { backend, frontend, tests } = owners, all = Object.values(s.messages), n = (id) => title(id), short = (t) => `"${String(t).replace(/\s+/g, ' ').slice(0, 160)}"`;
  const contract = Object.values(s.interfaces).find((i) => i.by === backend), told = contract && events.find((e) => e.type === 'interface' && e.name === contract.name);
  const ask = all.find((m) => m.type === 'QUESTION' && m.from === frontend && m.to.includes(backend) && WORDS.test(m.text)), answer = ask && s.messages[ask.answered], valid = answer?.from === backend && answer.delivery[frontend]?.state === 'delivered', back = valid && answer.delivery[frontend].at;
  const words = (api?.priorities || []).map(String), by = (id) => files.filter((f) => f.by.includes(id)), page = by(frontend).filter((f) => /\.(html|m?js|jsx|ts|tsx)$/.test(f.path)), used = words.length > 0 && words.every((w) => page.some((f) => f.text.includes(w)));
  const wrote = events.findLast((e) => e.type === 'commit' && e.by === frontend && e.files.length), got = contract && (contract.readers[tests] || all.some((m) => m.type === 'INTERFACE' && m.about === contract.name && m.delivery[tests]?.state === 'delivered'));
  const checks = by(tests).filter((f) => /test/i.test(f.path)), ran = events.filter((e) => e.type === 'check' && !e.skipped && !e.reused && !e.early), last = ran.at(-1), parts = Object.values(s.tasks), wrong = events.filter((e) => (e.type === 'task-state' && e.state === 'CHANGES_REQUIRED') || (e.type === 'task' && e.fixes));
  const step = (text, ok, proof) => ({ text, ok, proof });
  return [
    step(`${n(backend)} settles the interface of the server`, !!contract, contract ? `"${contract.name}", version ${contract.version}, shared ${told && ran[0] && told.at < ran[0].at ? 'before the first tests ran' : 'during the work'}` : 'It shared no interface'),
    step(`${n(frontend)} asks for a field that the interface leaves open`, !!ask, ask ? short(ask.text) : `No question of ${n(frontend)} to ${n(backend)} about the priorities was recorded`),
    step(`${n(backend)} answers this question`, valid, valid ? short(answer.text) : ask ? 'No answer to this question came back' : 'There was no question'),
    step(`${n(frontend)} builds the page with the answer`, valid && used && wrote?.at > back, used ? `${words.join(', ')} are in ${page.filter((f) => words.some((w) => f.text.includes(w))).map((f) => f.path).join(', ')}${valid && wrote?.at > back ? ', saved after the answer came' : ', but not as a result of an answer'}` : words.length ? `The page does not have all of ${words.join(', ')}` : 'api.json names no priorities'),
    step(`${n(tests)} gets the interface on its own`, !!got, got ? `It was delivered to ${n(tests)}${contract.readers[tests] ? `, version ${contract.readers[tests]}` : ''}` : 'No delivery was recorded'),
    step(`${n(tests)} writes functional tests`, checks.length > 0, checks.map((f) => f.path).join(', ') || `${n(tests)} left no file with tests`),
    step('The three parts are brought together', parts.length > 0 && parts.every((t) => t.merged || /^(CANCELLED|SKIPPED)$/.test(t.state)), `${parts.filter((t) => t.merged).length} of ${parts.length} parts`),
    step('The tests run on the common version', !!last, last ? `${last.command}: ${last.summary}` : 'No tests ran on it'),
    step('A mistake that was found is corrected', wrong.length ? parts.every((t) => t.merged) && !!last?.ok : null, wrong.length ? wrong.map((e) => (e.fixes ? `${n(e.from)} found one in ${e.fixes}` : `${e.id}: ${String(e.why).replace(/\s+/g, ' ').slice(0, 140)}`)).join('; ') : 'Nobody found a mistake, so there was nothing to correct'),
    step('The finished app is checked as a whole', !!s.run?.result && !!accepted?.ok, `${s.run?.result?.by ? `Last check by ${n(s.run.result.by)}. ` : ''}${accepted ? `${accepted.met} of ${accepted.of} points met when simul ai tried it out` : 'It was not tried out'}`),
  ];
}

// What the user wants this demonstration to establish, point by point. Most of it is seen in the evidence and the steps
// already. New is only whether a failure was told: every failed test run has to be followed by somebody who hears of it.
export function demands({ points, steps: done, events, files, owners, accepted, title }) {
  const { backend, frontend, tests } = owners, get = (id) => { const p = points.find((x) => x.id === id); return [p.shown, p.proof.join('. ')]; }, step = (...n) => { const l = n.map((i) => done[i - 1]); return [l.every((x) => x.ok), l.map((x) => x.proof).join('. ')]; };
  const made = (id, is) => { const l = files.filter((f) => f.by.includes(id) && is.test(f.path) && !/test/i.test(f.path)).map((f) => f.path); return [l.length > 0, l.join(', ') || `${title(id)} left no such file`]; };
  const failed = events.filter((e) => e.type === 'check' && e.ok === false && !e.skipped && !e.early), told = failed.length ? events.filter((e) => e.at >= failed[0].at && ((e.type === 'task-state' && e.state === 'CHANGES_REQUIRED') || (e.type === 'task' && e.fixes) || (e.type === 'message' && e.kind === 'DEFECT'))) : [], out = events.findLast((e) => e.type === 'delivered');
  const seen = accepted?.criteria?.find((c) => c.id === 'shown'), looked = [...new Set(events.filter((e) => e.type === 'review' && e.live).map((e) => title(e.by)))];
  return [
    [`${title(frontend)} develops the page`, ...made(frontend, /\.(html|css|m?js|jsx|tsx?|vue|svelte)$/)], [`${title(backend)} develops the server`, ...made(backend, /\.([cm]?js|ts|py|go|rs)$/)], [`${title(tests)} tests automatically`, ...step(6, 8)],
    ['All of them contribute to the same project on their own', ...get('files')], ['A real question about an interface is asked', ...step(2)], ['The one who was asked answers it', ...step(3)], ['The one who asked uses the answer', ...step(4)], ['They work at the same time', ...get('together')],
    ['All contributions are brought together', ...get('merges')], ['The finished app is tried out', !!accepted, accepted ? `${accepted.met} of ${accepted.of} points met` : 'It was not tried out'],
    // Not every program can open the page it wrote, see blind() in team/build.mjs. Then it is tried by somebody who can.
    ['The page is tried out in the running app', seen?.ok ?? null, `In a real browser by simul ai: ${seen ? (seen.ok ? 'it shows the tasks' : seen.proof) : 'not tried'}. ${looked.length ? `Before that in the review by ${looked.join(', ')}, because its author cannot reach a server of its own` : 'No review had to do it for its author'}`],
    ['Failures are told', failed.length ? told.length > 0 : null, failed.length ? `Failed test runs: ${failed.length}. Times that somebody was told to correct something: ${told.length}` : 'No test run failed'], ['Corrections are made where they are needed', ...get('corrections')],
    ['The finished app is delivered', !!out, out ? `${out.files?.length ?? 0} files are in the project folder` : 'Nothing was delivered'], ['What is known about each model is told, also when it is not confirmed', true, get('models')[1]],
  ].map(([text, ok, proof]) => ({ text, ok, proof }));
}

// ---- the rehearsal: scripts play the three developers ----

const PRIORITIES = ['meadow', 'harbour', 'thunder'], json = (x) => JSON.stringify(x);
const CONTRACT = `GET /api/tasks gives 200 and [{ id, title, done, priority }]
POST /api/tasks with { title, priority } gives 201 and the new task
PATCH /api/tasks/:id with { done } gives 200 and the task, or 404
DELETE /api/tasks/:id gives 204, or 404
A wrong title or priority gives 400 and { error }. priority is one of three fixed words. Ask me for them.`;
const API = `${JSON.stringify({ list: { method: 'GET', path: '/api/tasks' }, add: { method: 'POST', path: '/api/tasks' }, change: { method: 'PATCH', path: '/api/tasks/{id}' }, remove: { method: 'DELETE', path: '/api/tasks/{id}' }, fields: { id: 'id', title: 'title', done: 'done', priority: 'priority' }, priorities: PRIORITIES }, null, 2)}\n`;

const server = (strict) => `import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), PRIORITIES = ${json(PRIORITIES)}, TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const problem = (status, message) => Object.assign(new Error(message), { status });

export async function start({ port = 3000, file = path.join(here, 'data', 'tasks.json') } = {}) {
  const tasks = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(\`\${file}.new\`, JSON.stringify(tasks)); await fs.rename(\`\${file}.new\`, file); };
  const find = (id) => tasks.find((t) => t.id === id) || (() => { throw problem(404, 'This task does not exist.'); })();
  const read = async (q) => { let raw = ''; for await (const part of q) raw += part; try { return JSON.parse(raw || '{}') || {}; } catch { throw problem(400, 'That is not JSON.'); } };
  const app = http.createServer(async (q, r) => {
    const say = (status, data) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(data === undefined ? '' : JSON.stringify(data)); };
    try {
      const { pathname } = new URL(q.url, 'http://x'), id = Number(pathname.match(/^\\/api\\/tasks\\/(\\d+)$/)?.[1]);
      if (pathname === '/api/tasks' && q.method === 'GET') return say(200, tasks);
      if (pathname === '/api/tasks' && q.method === 'POST') {
        const { title, priority = PRIORITIES[0] } = await read(q);
        if (typeof title !== 'string' || !title.trim()) throw problem(400, 'A task needs a title.');
${strict ? "        if (!PRIORITIES.includes(priority)) throw problem(400, `The priorities are ${PRIORITIES.join(', ')}.`);\n" : ''}        const task = { id: Math.max(0, ...tasks.map((t) => t.id)) + 1, title: title.trim(), done: false, priority };
        tasks.push(task);
        await save();
        return say(201, task);
      }
      if (id && q.method === 'PATCH') { const { done } = await read(q), task = find(id); task.done = done === true; await save(); return say(200, task); }
      if (id && q.method === 'DELETE') { tasks.splice(tasks.indexOf(find(id)), 1); await save(); return say(204); }
      const page = path.join(here, 'public', path.normalize(pathname === '/' ? '/index.html' : pathname)), text = TYPES[path.extname(page)] && await fs.readFile(page).catch(() => null);
      if (!text) return say(404, { error: 'There is nothing here.' });
      r.writeHead(200, { 'content-type': TYPES[path.extname(page)] });
      return r.end(text);
    } catch (e) { return say(e.status || 500, { error: e.status ? e.message : 'Something went wrong.' }); }
  });
  await new Promise((ready) => { app.listen(port, '127.0.0.1', ready); });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await start({ port: Number(process.env.PORT) || 3000 });
`;

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tasks</title>
<style>body { font: 17px/1.5 system-ui; margin: 2rem auto; width: min(32rem, 100% - 2rem); } li { display: flex; gap: .6rem; } li span { flex: 1; overflow-wrap: anywhere; }</style>
<h1>Tasks</h1>
<form><label>Task <input name="title" required></label> <label>Priority <select name="priority"></select></label> <button>Add</button></form>
<p role="alert"></p>
<ul></ul>
<script type="module" src="app.js"></script>
</html>
`;
const script = (words) => `const PRIORITIES = ${json(words)}, form = document.querySelector('form'), list = document.querySelector('ul'), problem = document.querySelector('p');
const make = (tag, props, ...inside) => { const x = Object.assign(document.createElement(tag), props); x.append(...inside); return x; };
form.priority.append(...PRIORITIES.map((p) => make('option', { value: p }, p)));

async function call(method, path = '', data) {
  const r = await fetch('/api/tasks' + path, { method, headers: { 'content-type': 'application/json' }, body: data && JSON.stringify(data) }), out = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(out.error);
  return out;
}
async function act(what) {
  problem.textContent = '';
  try { await what(); } catch (e) { problem.textContent = e.message; }
  list.replaceChildren(...(await call('GET')).map((t) => make('li', {}, make('input', { type: 'checkbox', checked: t.done, onchange: (e) => act(() => call('PATCH', '/' + t.id, { done: e.target.checked })) }), make('span', {}, t.title), make('em', {}, t.priority), make('button', { onclick: () => act(() => call('DELETE', '/' + t.id)) }, 'Delete'))));
}
form.onsubmit = (e) => { e.preventDefault(); act(() => call('POST', '', { title: form.title.value, priority: form.priority.value })); };
act(() => {});
`;

const TESTS = `import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { start } from '../server.mjs';

const { priorities } = JSON.parse(await fs.readFile(new URL('../api.json', import.meta.url), 'utf8'));
async function app(t) {
  const file = path.join(await fs.mkdtemp(path.join(tmpdir(), 'tasks-')), 'tasks.json'), open = [];
  const run = async () => { const s = await start({ port: 0, file }); open.push(s); return async (method, id = '', data) => { const r = await fetch(\`http://127.0.0.1:\${s.address().port}/api/tasks\${id && \`/\${id}\`}\`, { method, body: data && JSON.stringify(data) }), text = await r.text(); return { status: r.status, data: text && JSON.parse(text) }; }; };
  t.after(() => { for (const s of open) { s.close(); s.closeAllConnections(); } });
  return run;
}

test('a task is added, ticked off and deleted', async (t) => {
  const ask = await (await app(t))(), { status, data } = await ask('POST', '', { title: 'Buy milk', priority: priorities[1] });
  assert.equal(status, 201);
  assert.deepEqual((await ask('GET')).data, [{ id: data.id, title: 'Buy milk', done: false, priority: priorities[1] }]);
  assert.equal((await ask('PATCH', data.id, { done: true })).data.done, true);
  assert.equal((await ask('DELETE', data.id)).status, 204);
  assert.equal((await ask('PATCH', data.id, { done: true })).status, 404);
});

test('a task without a title or with an unknown priority is refused', async (t) => {
  const ask = await (await app(t))();
  assert.equal((await ask('POST', '', { title: ' ' })).status, 400);
  assert.equal((await ask('POST', '', { title: 'Buy milk', priority: 'nonsense' })).status, 400, 'an unknown priority');
  assert.deepEqual((await ask('GET')).data, []);
});

test('the tasks are still there after a new start, and the first priority is the usual one', async (t) => {
  const run = await app(t);
  await (await run())('POST', '', { title: 'Stay' });
  assert.deepEqual((await (await run())('GET')).data.map((x) => [x.title, x.priority]), [['Stay', priorities[0]]]);
});
`;

export const PLAN = {
  summary: 'One server file, one page with its script, and tests of the API.', decisions: [], interfaces: [], commands: { test: 'npm test', start: 'npm start' },
  tasks: [
    { id: 'T1', title: 'Server', kind: 'backend', owner: 'claude-code', goal: 'The server with its API. Its author shares the interface first.', files: ['server.mjs', 'package.json', 'api.json'], needs: [], uses: [], provides: ['tasks API'], done_when: ['Every call works'] },
    { id: 'T2', title: 'Page', kind: 'frontend', owner: 'antigravity', goal: 'The page. Its author asks for the priorities.', files: ['public/'], needs: [], uses: ['tasks API'], done_when: ['It shows, adds and deletes tasks'] },
    { id: 'T3', title: 'Tests', kind: 'tests', owner: 'codex', goal: 'Tests of the API, from the interface.', files: ['test/'], needs: [], uses: ['tasks API'], done_when: ['They pass'] },
  ],
};

// The part for one piece of work, or null when it is one that every practice developer plays in the same way.
export function role(me, prompt, { write, run, simul, pause }) {
  const [, kind, id = ''] = prompt.match(/^# (Plan|Task|Fix|Question|Open messages|Review|Final check)\b(?: again)?(?: of)?(?: (T\d+))?/m) || [];
  const play = {
    *Plan() { yield [pause(900)]; return json(PLAN); },
    *'Task T1'() {
      yield [simul('share_interface', { name: 'tasks API', content: CONTRACT }), pause(500)];
      yield [write('api.json', API), write('package.json', `${JSON.stringify({ name: 'tasks', private: true, type: 'module', scripts: { start: 'node server.mjs', test: 'node --test' } }, null, 2)}\n`), pause(700)];
      // The same mistake every time, so that the rehearsal also has something to find and to correct.
      yield [write('server.mjs', server(false)), run('node --check server.mjs'), pause(700)];
      return 'The server is there. I tried whether it loads. I did not try an unknown priority.';
    },
    *'Task T2'() {
      yield [write('public/index.html', PAGE), pause(700)];
      const [answer] = yield [simul('ask_agent', { to: 'claude-code', question: 'What are the exact words that the field "priority" can have, and which one is the first?' })];
      // Some programs give the result of a tool inside of JSON, with a backslash before each quotation mark.
      const words = [...new Set([...answer.split('priorities are').pop().matchAll(/"([a-z]+)\\*"/g)].map((m) => m[1]))].slice(0, 3);
      yield [write('public/app.js', script(words)), pause(700)];
      return `The page is there. Its list has the priorities that Claude Code gave me: ${words.join(', ')}.`;
    },
    *'Task T3'() {
      let [known] = yield [simul('get_shared_decisions', { about: 'tasks API' })];
      for (let n = 0; !/\/api\/tasks/.test(known) && n < 40; n++) { yield [pause(300)]; [known] = yield [simul('get_shared_decisions', { about: 'tasks API' })]; }
      yield [write('test/api.test.mjs', TESTS), pause(900)];
      return 'There are tests for every call, for wrong input and for a new start.';
    },
    *'Fix T3'() {
      yield [run('node --test 2>&1 | tail -30')];
      yield [simul('report_problem', { about: 'server.mjs', problem: 'The test "a task without a title or with an unknown priority is refused" fails: POST with the priority "nonsense" gives 201 and saves the task. The interface says 400.', severity: 'major' })];
      return 'The tests are right. The server takes a priority that does not exist, and I reported that to Claude Code.';
    },
    *Question() {
      yield [pause(300)];
      yield [simul('answer_message', { id: prompt.match(/\[(m\d+)/)?.[1] || prompt.match(/id "(m\d+)"/)?.[1], text: `The priorities are ${PRIORITIES.map((p) => `"${p}"`).join(', ')}. The first one is "${PRIORITIES[0]}", and it is used when there is none.` })];
      return 'Answered.';
    },
    *Review() {
      const files = [...prompt.matchAll(/^- (\S+) \(version (\w+),/gm)].map((m) => ({ path: m[1], version: m[2] }));
      yield [run('ls'), pause(400)];
      return json({ status: 'APPROVED', reviewedFiles: files, issues: [], checked: ['Read the files'], notChecked: [] });
    },
    *'Final check'() {
      const [out] = yield [run('npm test 2>&1 | tail -15')], good = /(#|ℹ) fail 0/.test(out);
      return json({ requirements: ['the page', 'the priorities', 'the server', 'lasting tasks', 'automated tests'].map((text) => ({ text, met: good ? 'yes' : 'unknown', proof: good ? 'The tests ran here and passed' : 'The tests could not be run here' })), issues: [], summary: 'The page, the server and the tests belong together.', how_to_use: 'npm start' });
    },
    *fixed() { yield [write('server.mjs', server(true)), run('node --check server.mjs'), pause(500)]; return 'An unknown priority gives 400 now, and nothing is saved.'; },
  };
  const f = play[`${kind} ${id}`] || play[kind === 'Open messages' ? 'Question' : kind] || (me === 'claude-code' && /^(Task|Fix)$/.test(kind) ? play.fixed : null);
  return f ? f() : null;
}

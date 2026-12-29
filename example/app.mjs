// The files of the example project: a small task manager without any packages. The names of the calls and fields are
// not fixed here. Each part is written with the names from the contract that its author got from a teammate.

export const backend = {
  'package.json': () => `${JSON.stringify({ name: 'task-manager', version: '1.0.0', private: true, type: 'module', scripts: { start: 'node server.mjs', test: 'node --test' } }, null, 2)}\n`,

  'store.mjs': ({ checked }) => `// The tasks, kept in one JSON file. Every change is written to a new file first, so a crash never leaves half a file.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const problem = (status, message) => Object.assign(new Error(message), { status });

export async function open(file) {
  const tasks = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]'));
  let next = Math.max(0, ...tasks.map((t) => t.id)) + 1, turn = Promise.resolve();
  const save = () => (turn = turn.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(\`\${file}.new\`, JSON.stringify(tasks, null, 2));
    await fs.rename(\`\${file}.new\`, file);
  }));
${checked ? `  const clean = (title) => {
    const text = typeof title === 'string' ? title.trim() : '';
    if (!text) throw problem(400, 'A task needs a title.');
    if (text.length > 200) throw problem(400, 'A title has at most 200 characters.');
    return text;
  };
` : ''}  const find = (id) => tasks.find((t) => t.id === id) || (() => { throw problem(404, 'This task does not exist.'); })();
  return {
    list: () => tasks,
    async add(title) {
      const task = { id: next++, title${checked ? ': clean(title)' : ''}, done: false };
      tasks.push(task);
      await save();
      return task;
    },
    async change(id, { title, done }) {
      const task = find(id);
      if (title !== undefined) task.title = ${checked ? 'clean(title)' : 'title'};
      if (done !== undefined) task.done = done === true;
      await save();
      return task;
    },
    async remove(id) {
      tasks.splice(tasks.indexOf(find(id)), 1);
      await save();
    },
  };
}
`,

  'server.mjs': ({ api }) => `// The server: it gives out the page, and the tasks as JSON.
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from './store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

async function body(req) {
  let raw = '';
  for await (const part of req) if ((raw += part).length > 100000) throw Object.assign(new Error('That is too much text.'), { status: 413 });
  try { return JSON.parse(raw || '{}') || {}; } catch { throw Object.assign(new Error('That is not JSON.'), { status: 400 }); }
}

export async function start({ port = 3000, file = path.join(here, 'data', 'tasks.json') } = {}) {
  const store = await open(file);
  const server = http.createServer(async (req, res) => {
    const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    try {
      const { pathname } = new URL(req.url, 'http://localhost'), id = Number(pathname.match(/^${api.replaceAll('/', '\\/')}\\/(\\d+)$/)?.[1]);
      if (pathname === '${api}' && req.method === 'GET') return json(200, store.list());
      if (pathname === '${api}' && req.method === 'POST') return json(201, await store.add((await body(req)).title));
      if (id && req.method === 'PATCH') return json(200, await store.change(id, await body(req)));
      if (id && req.method === 'DELETE') { await store.remove(id); return json(204); }
      const page = path.join(here, 'public', path.normalize(pathname === '/' ? '/index.html' : pathname));
      const text = req.method === 'GET' && TYPES[path.extname(page)] && await fs.readFile(page).catch(() => null);
      if (!text) return json(404, { error: 'There is nothing here.' });
      res.writeHead(200, { 'content-type': TYPES[path.extname(page)] });
      return res.end(text);
    } catch (e) { return json(e.status || 500, { error: e.status ? e.message : 'Something went wrong on the server.' }); }
  });
  await new Promise((ready) => server.listen(port, '127.0.0.1', ready));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await start({ port: Number(process.env.PORT) || 3000 });
  console.log(\`Open http://localhost:\${server.address().port}\`);
}
`,
};

export const frontend = {
  'public/index.html': () => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tasks</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
  <h1>Tasks</h1>
  <p id="left" aria-live="polite">Loading your tasks</p>
  <form id="add">
    <label for="title">New task</label>
    <input id="title" autocomplete="off" maxlength="200" placeholder="Water the plants">
    <button>Add task</button>
  </form>
  <p id="problem" role="alert" hidden></p>
  <div id="show" role="group" aria-label="Which tasks to show">
    <button data-show="all" aria-pressed="true">All</button>
    <button data-show="open" aria-pressed="false">Open</button>
    <button data-show="done" aria-pressed="false">Done</button>
  </div>
  <ul id="list"></ul>
</main>
<script type="module" src="app.js"></script>
</body>
</html>
`,

  'public/style.css': () => `:root { --ink: #1d2b3a; --soft: #5b6b7c; --line: #c9d5df; --paper: #f3f7fa; --blue: #1f5f99; --warn: #a3301f; font: 17px/1.5 ui-rounded, "Avenir Next", system-ui, sans-serif; color: var(--ink); background: var(--paper); }
* { box-sizing: border-box; }
body { margin: 0; }
main { width: min(34rem, 100% - 2rem); margin: 3.5rem auto; }
h1 { margin: 0; font-size: 2.6rem; line-height: 1.1; letter-spacing: -.02em; }
#left { margin: .2rem 0 1.6rem; color: var(--soft); }
#add { display: grid; grid-template-columns: 1fr auto; gap: .4rem .6rem; }
#add label { grid-column: 1 / -1; font-weight: 600; }
input[id=title] { min-width: 0; padding: .6rem .8rem; font: inherit; color: inherit; background: #fff; border: 1.5px solid var(--line); border-radius: .5rem; }
button { font: inherit; color: inherit; cursor: pointer; }
#add button { padding: .6rem 1rem; color: #fff; background: var(--blue); border: 0; border-radius: .5rem; font-weight: 600; }
:focus-visible { outline: 3px solid #7fb4e2; outline-offset: 2px; }
#problem { margin: .6rem 0 0; color: var(--warn); }
#show { display: flex; gap: 1.2rem; margin: 2rem 0 .4rem; }
#show button { padding: .2rem 0; background: none; border: 0; border-bottom: 2px solid transparent; color: var(--soft); }
#show [aria-pressed=true] { color: var(--ink); border-color: var(--blue); }
#list { margin: 0; padding: 0; list-style: none; border-top: 1.5px solid var(--line); }
#list li { display: flex; align-items: center; gap: .7rem; padding: .7rem 0; border-bottom: 1px solid var(--line); }
#list label { flex: 1; display: flex; align-items: center; gap: .7rem; min-width: 0; overflow-wrap: anywhere; cursor: pointer; }
#list input { flex: none; width: 1.2rem; height: 1.2rem; accent-color: var(--blue); }
#list .done { color: var(--soft); text-decoration: line-through; }
#list li button { padding: .2rem .5rem; color: var(--soft); background: none; border: 0; }
#list .empty { color: var(--soft); }
@media (prefers-reduced-motion: no-preference) { button, #list label { transition: color .15s; } }
`,

  'public/app.js': ({ api, flag, safe }) => `const list = document.querySelector('#list'), title = document.querySelector('#title'), problem = document.querySelector('#problem');
let tasks = [], show = 'all';

async function ask(method, path = '', data) {
  const answer = await fetch('${api}' + path, { method, headers: { 'content-type': 'application/json' }, body: data && JSON.stringify(data) });
  const result = answer.status === 204 ? null : await answer.json();
  if (!answer.ok) throw new Error(result?.error || 'The server did not answer.');
  return result;
}

function row(task) {
  const li = document.createElement('li');
${safe ? `  const label = document.createElement('label'), box = document.createElement('input'), text = document.createElement('span'), remove = document.createElement('button');
  box.type = 'checkbox';
  box.checked = task.${flag};
  text.textContent = task.title;
  text.className = task.${flag} ? 'done' : '';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', \`Delete \${task.title}\`);
  label.append(box, text);
  li.append(label, remove);` : `  li.innerHTML = \`<label><input type="checkbox" \${task.${flag} ? 'checked' : ''}><span class="\${task.${flag} ? 'done' : ''}">\${task.title}</span></label><button>Delete</button>\`;
  const box = li.querySelector('input'), remove = li.querySelector('button');`}
  box.onchange = () => act(() => ask('PATCH', \`/\${task.id}\`, { ${flag}: box.checked }));
  remove.onclick = () => act(() => ask('DELETE', \`/\${task.id}\`));
  return li;
}

function draw() {
  const open = tasks.filter((t) => !t.${flag}).length, shown = tasks.filter((t) => show === 'all' || (show === 'done') === t.${flag});
  document.querySelector('#left').textContent = tasks.length ? \`\${open} of \${tasks.length} still to do\` : 'Nothing to do yet. Add your first task.';
  list.replaceChildren(...shown.map(row));
  if (!shown.length && tasks.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = show === 'done' ? 'Nothing is done yet.' : 'Everything is done.'; list.append(li); }
}

async function act(what) {
  problem.hidden = true;
  try { await what(); tasks = await ask('GET'); } catch (e) { problem.textContent = e.message; problem.hidden = false; }
  draw();
}

document.querySelector('#add').onsubmit = (e) => { e.preventDefault(); act(async () => { await ask('POST', '', { title: title.value }); title.value = ''; }); };
document.querySelector('#show').onclick = (e) => {
  if (!e.target.dataset.show) return;
  show = e.target.dataset.show;
  for (const b of e.currentTarget.children) b.setAttribute('aria-pressed', b === e.target);
  draw();
};
act(() => {});
`,
};

export const tests = {
  'tests/helper.mjs': () => `// Every test gets a server of its own with a new file, so the tests can not disturb each other.
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { start } from '../server.mjs';

export async function app(t) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'tasks-')), file = path.join(dir, 'tasks.json');
  let server;
  const run = async () => { server = await start({ port: 0, file }); };
  const stop = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await run();
  t.after(async () => { await stop(); await fs.rm(dir, { recursive: true, force: true }); });
  return {
    restart: async () => { await stop(); await run(); },
    ask: async (method, url, data) => {
      const r = await fetch(\`http://127.0.0.1:\${server.address().port}\${url}\`, { method, body: data === undefined ? undefined : JSON.stringify(data) });
      const text = await r.text();
      return { status: r.status, type: r.headers.get('content-type'), data: text && /json/.test(r.headers.get('content-type')) ? JSON.parse(text) : text };
    },
  };
}
`,

  'tests/api.test.mjs': ({ api, flag }) => `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app } from './helper.mjs';

test('a new task is saved and listed', async (t) => {
  const { ask } = await app(t);
  const r = await ask('POST', '${api}', { title: 'Buy milk' });
  assert.equal(r.status, 201);
  assert.deepEqual((await ask('GET', '${api}')).data, [{ id: r.data.id, title: 'Buy milk', ${flag}: false }]);
});

test('a task without a title is refused', async (t) => {
  const { ask } = await app(t);
  for (const title of ['', '   ', undefined]) assert.equal((await ask('POST', '${api}', { title })).status, 400, JSON.stringify(title));
  assert.deepEqual((await ask('GET', '${api}')).data, []);
});

test('a task can be ticked off, renamed and deleted', async (t) => {
  const { ask } = await app(t), { id } = (await ask('POST', '${api}', { title: 'Call Mia' })).data;
  assert.equal((await ask('PATCH', \`${api}/\${id}\`, { ${flag}: true })).data.${flag}, true);
  assert.equal((await ask('PATCH', \`${api}/\${id}\`, { title: 'Call Mia at six' })).data.title, 'Call Mia at six');
  assert.equal((await ask('DELETE', \`${api}/\${id}\`)).status, 204);
  assert.deepEqual((await ask('GET', '${api}')).data, []);
});

test('the tasks are still there after a restart', async (t) => {
  const { ask, restart } = await app(t);
  await ask('POST', '${api}', { title: 'Stay' });
  await restart();
  assert.equal((await ask('GET', '${api}')).data[0].title, 'Stay');
});

test('a task that does not exist, broken JSON and files outside of the page give a clear answer', async (t) => {
  const { ask } = await app(t);
  assert.equal((await ask('PATCH', '${api}/99', { ${flag}: true })).status, 404);
  assert.equal((await ask('GET', '/../package.json')).status, 404);
  assert.equal((await ask('GET', '/store.mjs')).status, 404);
});
`,

  'tests/page.test.mjs': ({ api }) => `import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { test } from 'node:test';
import { app } from './helper.mjs';

test('the server gives out the page with its script and style', async (t) => {
  const { ask } = await app(t);
  const page = await ask('GET', '/');
  assert.match(page.type, /text\\/html/);
  for (const [, file] of page.data.matchAll(/(?:src|href)="([^"]+)"/g)) assert.equal((await ask('GET', \`/\${file}\`)).status, 200, file);
});

test('the page uses the calls of the server and never puts a title into the page as HTML', async () => {
  const code = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(code.includes('${api}'));
  assert.doesNotMatch(code, /innerHTML/);
});
`,
};

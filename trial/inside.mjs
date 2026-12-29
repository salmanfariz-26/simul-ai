// Runs inside the locked box, in a copy of the finished project, and tries the app out from the outside: it starts the
// server as a user would and calls the API with the names from api.json. It needs nothing from simul ai, and it never
// looks at the source code to decide. What it found is written to the file that it is told.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import net from 'node:net';

const found = {}, pages = {}, given = [], wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const note = (id, ok, proof) => { found[id] = { ok, proof: String(proof).slice(0, 400) }; return ok; };
const cut = (x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? '').slice(0, 160);

const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}`;
let server, said = '';
async function start() {
  said = '';
  server = spawn('npm', ['start'], { env: { ...process.env, PORT: String(port) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { said = (said + d).slice(-2000); });
  let over = false;
  server.on('exit', () => { over = true; });
  server.on('error', (e) => { over = true; said += e.message; });
  for (let n = 0; n < 150 && !over; n++) { try { return await fetch(`${base}/`, { signal: AbortSignal.timeout(3000) }); } catch { await wait(100); } }
  return null;
}
async function stop() {
  const gone = new Promise((ok) => { server.on('exit', ok); setTimeout(ok, 3000); });
  try { process.kill(-server.pid, 'SIGTERM'); } catch {}
  await gone;
  try { process.kill(-server.pid, 'SIGKILL'); } catch {}
  for (let n = 0; n < 50; n++) { try { await fetch(`${base}/`, { signal: AbortSignal.timeout(500) }); await wait(100); } catch { return; } }
}

async function call({ method, path }, data, id) {
  const r = await fetch(base + path.replace('{id}', encodeURIComponent(id)), { method, signal: AbortSignal.timeout(5000), ...(data ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {}) });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  return { status: r.status, body, text };
}

// The page with everything it loads from the project, so that a browser can look at it afterwards without this server.
async function collect() {
  for (const todo = ['/']; todo.length && Object.keys(pages).length < 40;) {
    const at = todo.shift();
    if (pages[at]) continue;
    const r = await fetch(base + at, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!r?.ok) continue;
    const type = r.headers.get('content-type') || '', bytes = Buffer.from(await r.arrayBuffer());
    pages[at] = { type, body: bytes.toString('base64') };
    if (!/html|javascript|css/.test(type)) continue;
    const text = bytes.toString('utf8');
    for (const [, a, b, c, d] of text.matchAll(/(?:src|href)=["']([^"'#]+)["']|(?:from|import)\s*\(?\s*["']([^"']+)["']|url\(["']?([^"')]+)["']?\)|@import\s+["']([^"']+)["']/g)) {
      try { const u = new URL(a || b || c || d, base + at); if (u.origin === base) todo.push(u.pathname); } catch {}
    }
  }
}

try {
  const page = await start();
  if (note('start', !!page, page ? `It answered at port ${port}.` : `No answer at port ${port} in 15 seconds. ${said}`)) {
    const type = page.headers.get('content-type') || '', html = await page.text();
    note('page', page.status === 200 && /html/.test(type) && /<\w+/.test(html), `Status ${page.status}, ${type || 'no type'}, ${html.length} characters`);
    let api = null, why = '';
    try { api = JSON.parse(await fs.readFile('api.json', 'utf8')); } catch (e) { why = e.message; }
    const parts = ['list', 'add', 'change', 'remove'].filter((k) => !(api?.[k]?.method && String(api[k].path).startsWith('/'))), names = ['id', 'title', 'done'].filter((k) => !api?.fields?.[k]);
    for (const k of ['change', 'remove']) if (api?.[k]?.path && !api[k].path.includes('{id}')) parts.push(`{id} in ${k}`);
    if (note('contract', !!api && !parts.length && !names.length, why || (parts.length || names.length ? `Missing: ${[...parts, ...names].join(', ')}` : `${api.list.method} ${api.list.path}, and a task is { ${Object.values(api.fields).join(', ')} }`))) {
      const { id, title, done } = api.fields, list = async () => { const r = await call(api.list); if (!Array.isArray(r.body)) throw new Error(`The list is no JSON array: ${cut(r.text)}`); return r.body; };
      const step = async (name, f) => { try { await f(); } catch (e) { note(name, false, e.message); } };
      await step('empty', async () => { const all = await list(); note('empty', !all.length, `${all.length} tasks at the start`); });
      let first, second;
      await step('add', async () => {
        first = await call(api.add, { [title]: 'Buy milk' });
        second = await call(api.add, { [title]: '<img src=x onerror="document.title=\'it ran\'">' });
        const all = await list();
        note('add', first.status < 300 && first.body?.[id] !== undefined && all.some((t) => t[title] === 'Buy milk' && t[id] === first.body[id]) && all.length === 2, `Status ${first.status}, ${cut(first.text)}, ${all.length} in the list after two were added`);
      });
      await step('refuse', async () => {
        const n = (await list()).length, all = [];
        for (const data of [{ [title]: '' }, { [title]: '   ' }, {}]) all.push((await call(api.add, data)).status);
        const now = (await list()).length;
        note('refuse', all.every((s) => s >= 400 && s < 500) && now === n, `An empty title, only spaces, no title: status ${all.join(', ')}. ${now - n} were saved.`);
      });
      await step('change', async () => {
        const r = await call(api.change, { [done]: true }, first.body[id]), t = (await list()).find((x) => x[id] === first.body[id]);
        note('change', r.status < 300 && t?.[done] === true && t[title] === 'Buy milk', `Status ${r.status}, then in the list: ${cut(t)}`);
      });
      // Only the small test has priorities. For the others nobody looks at this.
      await step('priority', async () => {
        const { priority } = api.fields, words = api.priorities;
        if (!priority || !Array.isArray(words) || words.length !== 3 || words.some((w) => typeof w !== 'string' || !w)) { note('priority', false, 'api.json does not name the field and three priorities'); return; }
        const before = (await list()).length, a = await call(api.add, { [title]: 'With one', [priority]: words[2] }), b = await call(api.add, { [title]: 'Without one' }), c = await call(api.add, { [title]: 'Wrong one', [priority]: 'no-such-priority-4711' }), all = await list();
        note('priority', a.body?.[priority] === words[2] && b.body?.[priority] === words[0] && c.status >= 400 && c.status < 500 && all.length === before + 2, `${words.join(', ')}. Given: ${cut(a.body?.[priority])}. None given: ${cut(b.body?.[priority])}. An unknown one: status ${c.status}, ${all.length - before - 2} saved`);
      });
      await step('missing', async () => { const r = await call(api.change, { [done]: true }, typeof first.body[id] === 'number' ? 987654321 : 'there-is-no-such-task'); note('missing', r.status === 404, `Status ${r.status}`); });
      await step('lasting', async () => {
        const before = JSON.stringify(await list());
        await stop();
        if (!await start()) return note('lasting', false, `It did not start a second time. ${said}`);
        const now = JSON.stringify(await list());
        return note('lasting', before === now && before.length > 2, before === now ? `The same ${JSON.parse(now).length} tasks after a new start` : `Before: ${cut(before)}. After: ${cut(now)}`);
      });
      // Two tasks just as this server gives them. The page is shown these later, because it may refuse any other kind.
      await step('given', async () => { const all = await list(); given.push(...[first, second].map((x) => all.find((t) => t[id] === x.body[id])).filter(Boolean)); });
      await step('remove', async () => {
        const r = await call(api.remove, null, second.body[id]), all = await list();
        note('remove', r.status < 300 && !all.some((t) => t[id] === second.body[id]) && all.some((t) => t[id] === first.body[id]), `Status ${r.status}, ${all.length} left`);
      });
    }
    await collect();
  }
} catch (e) { said += `\n${e.stack}`; } finally { if (server) await stop(); }
await fs.writeFile(process.argv[2], JSON.stringify({ found, pages, given, said: said.slice(-2000) }));
process.exit(0);

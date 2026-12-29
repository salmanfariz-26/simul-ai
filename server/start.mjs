// The server behind the page. It only listens on this computer, and it only answers a page that simul ai opened itself:
// other websites, and the commands of the agents, can reach the address too, but they do not know the pass word.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hub } from './hub.mjs';
import { classroom } from './classroom.mjs';
import { Bad, send, sendFile } from './http.mjs';
import { Keys } from './keys.mjs';
import { teams } from './teams.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), PUBLIC = path.join(ROOT, 'public');
// The page works out what a project looks like with the same code as the server.
const SHARED = { ...Object.fromEntries(['state', 'track', 'identity', 'words', 'budget', 'measure'].map((f) => [`/${f}.mjs`, path.join(ROOT, 'team')])), '/agents/models.mjs': ROOT };
const same = (a, b) => { const [x, y] = [a, b].map((s) => Buffer.from(String(s || ''))); return x.length === y.length && timingSafeEqual(x, y); };

// The pass word stays the same, so that a page which is still open works again after a restart.
async function password(file) {
  const old = (await fs.readFile(file, 'utf8').catch(() => '')).trim();
  if (/^[\w-]{40,}$/.test(old)) return old;
  const fresh = randomBytes(32).toString('base64url');
  await fs.writeFile(file, fresh, { mode: 0o600 });
  return fresh;
}

// Two of them would write into the same projects. The one that is there already knows the pass word, nobody else does.
async function other(file, secret) {
  const { url, address } = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => ({}));
  if (!/^http:\/\/localhost:\d+$/.test(address || '')) return null;
  const r = await fetch(`${address}/api/setup`, { headers: { 'x-simul': secret }, signal: AbortSignal.timeout(5000) }).catch(() => null);
  return r?.ok ? { url, file: path.join(path.dirname(file), 'open.html') } : null;
}

// told: hears how every project stands, whenever that changes. log: where the user finds what went wrong. When simul ai runs already for this folder, the error
// has the way to it.
export async function start({ home, port = 4870, env = process.env, told = () => {}, log = 'The Terminal window', ...more }) {
  const own = path.join(home, '.agents'), mark = path.join(own, 'open.json');
  await fs.mkdir(own, { recursive: true, mode: 0o700 });
  const secret = await password(path.join(own, 'pass')), there = await other(mark, secret);
  if (there) throw Object.assign(new Error('simul ai is open already.'), { way: there });
  const keys = await new Keys(path.join(home, '.keys.json'), env).load(), hub = await Hub.open({ home, env, keys: keys.saved, told, ...more });
  const at = {}, sign = (what) => createHmac('sha256', secret).update(what).digest('hex').slice(0, 32);
  const view = (kind, id, file) => (file ? `http://localhost:${at.preview}/${kind}/${id}/${sign(`${kind}/${id}`)}/${file.split('/').map(encodeURIComponent).join('/')}` : '');
  const school = await classroom({ home, userHome: hub.userHome, keys, told, view: (id, file) => view('class', id, file) });
  const office = teams({ hub, view: (id, file) => view('team', id, file) });

  async function api(req, res, url) {
    if (!same(req.headers['x-simul'], secret)) throw new Bad('Open simul ai with the address from its own window.', 401);
    const [, , ...parts] = url.pathname.split('/').map(decodeURIComponent);
    if (req.method === 'GET' && parts[0] === 'setup') {
      const projects = [...await hub.projects(), ...await school.projects()].sort((a, b) => b.at - a.at);
      return send(res, { home, projects, ...office.setup() });
    }
    if (await office.answer(req, res, url, parts) === false && await school.answer(req, res, url, parts) === false) throw new Bad('Not found.', 404);
  }

  // Every request has to be addressed to localhost, and every change has to come from our own page.
  const guard = (req, port, own) => {
    const host = req.headers.host || '', { origin } = req.headers;
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) throw new Bad('Forbidden.', 403);
    if (own && ((origin && origin !== `http://${host}`) || (req.method !== 'GET' && !origin))) throw new Bad('Forbidden.', 403);
  };
  const handle = (name, answer) => http.createServer(async (req, res) => {
    try {
      guard(req, at[name], name === 'main');
      let url;
      try { url = new URL(req.url, 'http://localhost'); decodeURIComponent(url.pathname); } catch { throw new Bad('Bad request.'); }
      await answer(req, res, url);
    } catch (e) {
      // What the hub and the teams say is written for the user, and what comes from the computer itself has a code.
      const told = e instanceof Bad || (e.name === 'Error' && e.message);
      if (!told || e.code) console.error(e);
      if (res.headersSent) return res.end();
      send(res, { error: told ? e.message : `Something went wrong inside simul ai. ${log} shows what it was.` }, e.status || (told ? 400 : 500));
    }
  });

  const main = handle('main', (req, res, url) => {
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    const { pathname } = url, headers = {
      'content-security-policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src http://localhost:${at.preview}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'referrer-policy': 'no-referrer',
    };
    return sendFile(res, SHARED[pathname] || PUBLIC, pathname === '/' ? 'index.html' : pathname.slice(1), headers);
  });

  // Pages of a project come from a second address, so that code the AIs wrote cannot reach the controls. Each project
  // has a way of its own that nobody can guess, so it cannot read the others either.
  const preview = handle('preview', async (req, res, url) => {
    const [, kind, id, code, ...rest] = decodeURIComponent(url.pathname).split('/');
    if (/^(team|class)$/.test(kind) && same(code, sign(`${kind}/${id}`))) {
      const root = kind === 'team' ? (await hub.about(id)).folder : school.folder(id), rel = rest.join('/');
      return sendFile(res, root, !rel || rel.endsWith('/') ? `${rel}index.html` : rel);
    }
    // Pages often name their files from the top ("/app.js"). The page that asks tells which project is meant.
    const from = URL.canParse(req.headers.referer || '') ? new URL(req.headers.referer).pathname.split('/') : [];
    if (!/^(team|class)$/.test(from[1]) || !same(from[3], sign(`${from[1]}/${from[2]}`))) throw new Bad('Not found.', 404);
    res.writeHead(302, { location: `${from.slice(0, 4).join('/')}${url.pathname}${url.search}` });
    res.end();
  });

  const listen = (server, p) => new Promise((ok, no) => { server.once('error', no); server.listen(p, '127.0.0.1', () => { server.off('error', no); ok(server.address().port); }); });
  for (let p = port; ; p += 2) {
    try {
      at.main = await listen(main, p);
      at.preview = await listen(preview, p && p + 1);
      break;
    } catch (e) {
      if (main.listening) await new Promise((r) => { main.close(r); });
      if (e.code !== 'EADDRINUSE' || p > port + 20) { await hub.close(); throw e; }
    }
  }

  // The door: a small private file with the whole address. It is opened instead of the address itself, because what a
  // program is started with can be read by every other program on the computer.
  const address = `http://localhost:${at.main}`, url = `${address}/#open=${secret}`, file = path.join(own, 'open.html');
  await fs.writeFile(file, `<!doctype html><meta charset="utf-8"><title>simul ai</title><meta http-equiv="refresh" content="0;url=${url}"><p><a href="${url}">Open simul ai</a></p>\n`, { mode: 0o600 });

  await fs.writeFile(mark, JSON.stringify({ address, url, pid: process.pid }), { mode: 0o600 });

  let closing;
  const close = () => (closing ||= (async () => {
    await fs.rm(mark, { force: true });
    await Promise.all([school.close(), hub.close()]);
    for (const s of [main, preview]) { s.close(); s.closeAllConnections(); }
  })());
  return { address, preview: `http://localhost:${at.preview}`, secret, way: { url, file }, hub, close };
}

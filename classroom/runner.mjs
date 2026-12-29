// Runs the project's tests in the classroom. The code was written by AIs, so none of it runs unless this computer can
// lock it in: Node and Python tests run in the locked box (box.mjs). Page tests run in a separate, empty Chrome profile.
import { execFile, spawn } from 'node:child_process';
import { existsSync, promises as fs, realpathSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { openBox, watch } from '../box/box.mjs';
import { cleanPath, importFolder, mime, writeFile } from '../files.mjs';

const clip = (s, n = 3000) => (s.length > n ? `${s.slice(0, n / 2)}\n...\n${s.slice(-n / 2)}` : s);
const NODE = realpathSync(process.execPath);

async function tempDir() {
  return fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-run-')));
}

async function findPython() {
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    const f = path.join(d, 'python3');
    if (!existsSync(f)) continue;
    // On a Mac without developer tools, /usr/bin/python3 only opens an installer window.
    if (process.platform === 'darwin' && f === '/usr/bin/python3' && !await new Promise((r) => execFile('/usr/bin/xcode-select', ['-p'], (e) => r(!e)))) continue;
    return f;
  }
  return null;
}

function findChrome() {
  if (process.env.SIMUL_CHROME) return process.env.SIMUL_CHROME;
  const mac = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].flatMap((n) => [`/Applications/${n}.app/Contents/MacOS/${n}`, `${homedir()}/Applications/${n}.app/Contents/MacOS/${n}`]);
  const linux = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map((n) => `/usr/bin/${n}`);
  return [...mac, ...linux].find((f) => existsSync(f)) || null;
}

let found;
export function abilities() {
  found ||= (async () => {
    const [box, python] = await Promise.all([openBox(), findPython()]);
    return { box, node: box.ok, why: box.why, detail: box.detail, python: box.ok ? python : null, chrome: findChrome() };
  })();
  return found;
}

// ---- Chrome, driven directly over a pipe ----

// An error that says which limit it was: { kind: 'memory' | 'unmeasured' | 'crash' | 'time', most, used }.
const stopped = (text, limit) => Object.assign(new Error(text), { limit });

async function openChrome(bin, mb) {
  const profile = await tempDir();
  const extra = (process.env.SIMUL_CHROME_ARGS || '').split(' ').filter(Boolean);
  const p = spawn(bin, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--use-mock-keychain', '--mute-audio', ...extra, 'about:blank'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(), listeners = new Set();
  let id = 0, buf = '', dead = null;
  const kill = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} };
  const end = (e) => { fail(e); kill(); };
  const memory = watch(p.pid, { mb }, (_, limit) => end(stopped(limit.kind === 'memory' ? `The page used so much memory that Chrome had to be stopped (${limit.used} MB, and ${mb} MB are allowed).` : 'It could not be measured how much memory the page uses, so Chrome was stopped.', limit)));
  const fail = (e) => { dead ||= e; memory.end(); for (const w of waiting.values()) w.no(dead); waiting.clear(); };
  p.on('error', fail);
  p.on('exit', () => fail(new Error('Chrome closed.')));
  p.stdio[3].on('error', fail);
  p.stdio[4].setEncoding('utf8').on('data', (d) => {
    buf += d;
    const parts = buf.split('\0');
    buf = parts.pop();
    for (const t of parts) {
      const m = JSON.parse(t);
      if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result); } else if (m.method === 'Inspector.targetCrashed') end(stopped('The page crashed. That also happens when the computer has no memory left.', { kind: 'crash' })); else listeners.forEach((f) => f(m));
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    if (dead) return no(dead);
    const n = ++id;
    waiting.set(n, { ok, no });
    p.stdio[3].write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`);
  });
  return {
    send, listeners, end,
    get dead() { return dead; },
    async close() {
      memory.end();
      const gone = p.exitCode !== null || p.signalCode || new Promise((r) => { p.once('exit', r); setTimeout(r, 3000); });
      kill();
      await gone;
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    },
  };
}

const HARNESS = `(() => {
  const tests = [];
  const one = (s) => { const e = typeof s === 'string' ? document.querySelector(s) : s; if (!e) throw new Error('Nothing on the page matches ' + s); return e; };
  const wait = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 3000)));
  const say = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };
  const t = {
    $: (s) => document.querySelector(s), $$: (s) => [...document.querySelectorAll(s)], wait,
    text: (s) => one(s).textContent.trim(),
    visible: (s) => { const e = typeof s === 'string' ? document.querySelector(s) : s; return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; },
    click: async (s) => { one(s).click(); await wait(30); },
    type: async (s, v) => { const e = one(s); e.focus(); const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value'); d?.set ? d.set.call(e, v) : (e.value = v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); await wait(30); },
    press: async (s, key) => { const e = one(s); for (const k of ['keydown', 'keyup']) e.dispatchEvent(new KeyboardEvent(k, { key, bubbles: true, cancelable: true })); await wait(30); },
    submit: async (s) => { one(s).requestSubmit(); await wait(30); },
    waitFor: async (f, what = 'the expected change') => { const end = Date.now() + 5000; while (Date.now() < end) { if (await f()) return; await wait(50); } throw new Error('Waited 5 seconds for ' + what); },
    ok: (v, m) => { if (!v) throw new Error(m || 'Expected something true, got ' + say(v)); },
    equal: (a, b, m) => { if (!Object.is(a, b) && say(a) !== say(b)) throw new Error((m ? m + ': ' : '') + 'expected ' + say(b) + ', got ' + say(a)); },
  };
  window.__simul = { names: () => tests.map((x) => x.name), run: async (i) => { try { await tests[i].fn(t); return null; } catch (e) { return e?.message || String(e); } } };
  return (name, fn) => tests.push({ name: String(name), fn });
})()`;

async function serve(dir) {
  const server = http.createServer(async (req, res) => {
    try {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      if (!cleanPath(rel)) throw new Error();
      const data = await fs.readFile(path.join(dir, rel));
      res.writeHead(200, { 'content-type': mime(rel) });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server;
}

// Opens a page in a fresh browser context and collects everything that goes wrong on it.
async function openPage(chrome, url, work) {
  const { browserContextId } = await chrome.send('Target.createBrowserContext');
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank', browserContextId, width: 1200, height: 800 });
  const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
  const errors = new Set();
  let loaded;
  const load = new Promise((r) => { loaded = r; });
  const requests = new Map();
  const base = new URL(url).origin;
  const name = (u) => (u.startsWith(base) ? u.slice(base.length + 1) : u);
  const hear = (m) => {
    if (m.sessionId !== sessionId) return;
    const p = m.params;
    if (m.method === 'Page.loadEventFired') loaded();
    else if (m.method === 'Page.javascriptDialogOpening') chrome.send('Page.handleJavaScriptDialog', { accept: true, promptText: p.defaultPrompt || 'test' }, sessionId).catch(() => {});
    else if (m.method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails;
      errors.add(`${(d.exception?.description || d.text).split('\n')[0]}${d.url ? ` (${name(d.url)}, line ${d.lineNumber + 1})` : ''}`);
    } else if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.add(`console.error: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
    else if (m.method === 'Network.requestWillBeSent') requests.set(p.requestId, p.request.url);
    else if (m.method === 'Network.responseReceived' && p.response.status >= 400 && !/favicon\.ico$/.test(p.response.url)) errors.add(`Missing file: ${name(p.response.url)}`);
    else if (m.method === 'Network.loadingFailed' && !p.canceled) errors.add(`Could not load ${name(requests.get(p.requestId) || 'a file')}`);
  };
  chrome.listeners.add(hear);
  const evaluate = async (expression) => {
    const r = await chrome.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text).split('\n')[0]);
    return r.result.value;
  };
  try {
    for (const d of ['Page', 'Runtime', 'Network']) await chrome.send(`${d}.enable`, {}, sessionId);
    await chrome.send('Page.navigate', { url }, sessionId);
    await soon(load, 10000).catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    return { value: await work?.(evaluate), errors: [...errors] };
  } finally {
    chrome.listeners.delete(hear);
    await chrome.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

const soon = (p, ms, late) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(late?.() || new Error('late')), ms); })]).finally(() => clearTimeout(t)); };
// A page that does not come to an end would go on working beside the next one. So its Chrome ends with it.
const inTime = (chrome, p, ms, text) => soon(p, ms, () => { const e = stopped(text, { kind: 'time', most: ms / 1000 }); chrome.end(e); return e; });

// open: gives a Chrome that works, a new one when the last one had to be stopped.
async function pageTests(open, origin, file, code, ms) {
  const page = code.match(/^\s*\/\/\s*page:\s*(\S+)/m)?.[1] || 'index.html';
  const url = `${origin}/${page}`;
  const setup = `(() => { const test = ${HARNESS};\n${code}\n;return window.__simul.names(); })()`;
  const chrome = await open(), first = await inTime(chrome, openPage(chrome, url, (ev) => ev(setup)), 25000, 'The page did not finish loading.');
  const r = { file, passed: 0, failed: 0, broken: [], detail: '' };
  if (!first.value.length) return { ...r, failed: 1, detail: 'The test file has no tests in it.' };
  // Every test gets a fresh page and empty storage, so tests can't disturb each other.
  for (const [i, name] of first.value.entries()) {
    let bad = '';
    try {
      const chrome = await open(), o = await inTime(chrome, openPage(chrome, url, async (ev) => { await ev(setup); return ev(`window.__simul.run(${i})`); }), ms, `The test did not finish within ${ms / 1000} seconds.`);
      // Only null means that it passed. Everything else is no success, also when it says nothing.
      if (o.value !== null) bad = o.value || 'The test ended with an error that has no text.';
      if (bad && o.errors.length) bad += `\n  The page also reported: ${o.errors.slice(0, 4).join(' | ')}`;
    } catch (e) {
      // What was found before the time was up still counts.
      if (e.over && !i) throw e;
      if (e.over) return { ...r, failed: r.failed + 1, broken: [...r.broken, name], detail: `${r.detail}NOT TRIED: ${name}, and what comes after it\n  ${e.message}\n` };
      bad = e.message || 'Something went wrong, and nobody said what.'; if (e.limit) (r.stopped ||= []).push({ test: name, ...e.limit });
    }
    if (bad) { r.failed++; r.broken.push(name); r.detail += `FAILED: ${name}\n  ${bad}\n`; } else r.passed++;
  }
  return r;
}

// ---- running a set of files ----

export const isTest = (p) => /^tests\/.*(\.test\.m?js|\.page\.js)$|^tests\/test_\w+\.py$/.test(p);

const limits = (r) => (r.limit ? { stopped: [{ test: '', ...r.limit }] } : {});

let turns = Promise.resolve();

// root: the project folder. overlay: files that are not saved yet. tests: which test files to run.
// Returns { results: [{ file, passed, failed, broken, detail }], pages: [{ page, errors }], skipped: [{ file, why }] }
// "broken" holds the names of the tests that failed. A result also has "stopped" when a limit ended something:
// [{ test, kind: 'memory' | 'programs' | 'time' | 'crash' | 'unmeasured', most, used }].
export function runTests(root, overlay, tests, options = {}) {
  const mine = turns.then(() => runNow(root, overlay, tests, options));
  turns = mine.catch(() => {});
  return mine;
}

async function runNow(root, overlay, tests, { pages = [], signal, can, codeMB = 1024, pageMB = 3072, testMs = 25000, totalMs = 5 * 60_000 } = {}) {
  can ||= await abilities();
  const out = { results: [], pages: [], skipped: [] };
  if (signal?.aborted) throw signal.reason;
  const end = Date.now() + totalMs;
  const late = (file) => Date.now() > end && out.skipped.push({ file, why: 'the tests before it took too long' });
  const dir = await tempDir();
  let chrome, server;
  const stop = () => chrome?.close();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await importFolder(root, dir);
    for (const [p, c] of Object.entries(overlay)) await writeFile(dir, p, c);
    const inBox = (cmd, args, env) => can.box.run([cmd, ...args], { dir, signal, env, mb: codeMB });

    for (const file of tests.filter((f) => /\.test\.m?js$/.test(f))) {
      if (late(file)) continue;
      if (!can.node) { out.skipped.push({ file, why: can.why || 'code can not be run safely here' }); continue; }
      const r = await inBox(NODE, ['--test-reporter=tap', file]);
      const n = (k) => Number(r.out.match(new RegExp(`^# ${k} (\\d+)`, 'm'))?.[1] || 0);
      const missing = r.out.match(/Cannot find package '([^']+)'/);
      if (missing) { out.skipped.push({ file, why: `it needs the package "${missing[1]}", which is not installed` }); continue; }
      const failed = n('fail') + n('cancelled') || (r.code || !n('pass') ? 1 : 0);
      const detail = r.stopped || (!failed ? '' : !n('pass') && !r.code ? 'The test file has no tests in it.' : clip(r.out.split('\n').filter((l) => !/^\s*(ok |duration_ms|---|\.\.\.|type:|# (Subtest|tests|suites|skipped|todo|duration)|TAP version|1\.\.)/.test(l)).join('\n')));
      out.results.push({ file, passed: n('pass'), failed, broken: [...r.out.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]), detail: detail.replaceAll(dir, ''), ...limits(r) });
    }

    for (const file of tests.filter((f) => f.endsWith('.py'))) {
      if (late(file)) continue;
      if (!can.python) { out.skipped.push({ file, why: can.node ? 'Python 3 was not found' : can.why }); continue; }
      const r = await inBox(can.python, ['-B', '-m', 'unittest', 'discover', '-s', 'tests', '-p', path.basename(file)], { PYTHONPATH: dir });
      const total = Number(r.out.match(/^Ran (\d+) tests?/m)?.[1] || 0);
      const missing = r.out.match(/ModuleNotFoundError: No module named '([^'.]+)/)?.[1];
      if (missing && !existsSync(path.join(dir, missing)) && !existsSync(path.join(dir, `${missing}.py`))) { out.skipped.push({ file, why: `it needs the Python package "${missing}", which was not found` }); continue; }
      const f = r.out.match(/^FAILED \((.*)\)/m)?.[1] || '';
      const failed = [...f.matchAll(/(?:failures|errors)=(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0) || (r.code || !total ? 1 : 0);
      out.results.push({ file, passed: Math.max(0, total - failed), failed, broken: [...r.out.matchAll(/^(?:FAIL|ERROR): (.+)$/gm)].map((m) => m[1]), detail: r.stopped || (failed ? clip(r.out).replaceAll(dir, '') : ''), ...limits(r) });
    }

    const pageFiles = tests.filter((f) => f.endsWith('.page.js'));
    if (pageFiles.length || pages.length) {
      server = await serve(dir);
      const origin = `http://127.0.0.1:${server.address().port}`;
      let off = can.chrome ? '' : 'Chrome was not found on this computer';
      // A bad page can take Chrome down with it. The next one then gets a new Chrome.
      const ready = async (file) => {
        if (late(file)) return false;
        if (!off && (!chrome || chrome.dead)) {
          await chrome?.close();
          chrome = await openChrome(can.chrome, pageMB);
          await soon(chrome.send('Browser.getVersion'), 20000).catch(() => { off = 'Chrome did not start'; });
          if (signal?.aborted) throw signal.reason;
        }
        if (off) out.skipped.push({ file, why: off });
        return !off;
      };
      const fresh = (file) => async () => { if (await ready(file)) return chrome; throw Object.assign(new Error('No browser was left for it.'), { over: true }); };
      for (const page of pages) if (await ready(page)) out.pages.push({ page, errors: await inTime(chrome, openPage(chrome, `${origin}/${page}`), 25000, 'The page did not finish loading.').then((r) => r.errors, (e) => [e.message]) });
      for (const file of pageFiles) {
        const code = await fs.readFile(path.join(dir, file), 'utf8');
        // over: the time was up or Chrome did not start again. The file is in "skipped" then, with the reason.
        await pageTests(fresh(file), origin, file, code, testMs).then((r) => out.results.push(r), (e) => { if (signal?.aborted) throw signal.reason; if (!e.over) out.results.push({ file, passed: 0, failed: 1, broken: [e.message], detail: e.message, ...(e.limit ? { stopped: [{ test: '', ...e.limit }] } : {}) }); });
      }
    }
    if (signal?.aborted) throw signal.reason;
    return out;
  } finally {
    signal?.removeEventListener('abort', stop);
    await chrome?.close();
    server?.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

// Runs the project's own tests on one exact version, in the locked box. It never claims more than it saw: tests that
// could not run are "skipped", with the reason, and a project without tests has no result at all.
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { REGISTRIES } from '../agents/guard.mjs';
import { openBox } from '../box/box.mjs';

const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.simul', 'dist', 'build', 'coverage', 'target', 'vendor', '.next']);
const NODE_TEST = /(^|\/)(tests?|__tests__)\/.*\.[cm]?[jt]sx?$|[._-](test|spec)\.[cm]?[jt]sx?$/;
const PY_TEST = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/;
const NODE_LISTS = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock)$/;
const PY_LISTS = /(^|\/)(requirements[\w.-]*\.txt|pyproject\.toml)$/;
// Programs that a computer has or has not. Anything else that is not found is a mistake of the project.
const PROGRAMS = new Set(['go', 'cargo', 'rustc', 'java', 'javac', 'mvn', 'gradle', 'ruby', 'bundle', 'rake', 'php', 'composer', 'dotnet', 'swift', 'docker', 'make', 'cmake', 'gcc', 'g++', 'deno', 'bun', 'uv', 'poetry', 'pnpm', 'yarn', 'python3', 'python', 'pytest', 'psql', 'sqlite3', 'redis-server', 'mongod', 'google-chrome', 'chromium', 'flutter', 'dart', 'elixir', 'mix']);
const OFFLINE = /(?:ENOTFOUND|EAI_AGAIN|Could not resolve host:?|dial tcp: lookup) ([\w-]+(?:\.[\w-]+)+)|Temporary failure in name resolution|Name or service not known|Network is unreachable|ENETUNREACH/;
const q = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const clip = (s, n = 12000) => (s.length > n ? `${s.slice(0, n / 2)}\n...\n${s.slice(-n / 2)}` : s);
const json = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const plain = (s) => s.replace(/\u001b\[[\d;]*[A-Za-z]/g, '').replace(/\r/g, '');

async function list(dir) {
  const out = [];
  const walk = async (at) => {
    for (const e of await fs.readdir(path.join(dir, at), { withFileTypes: true }).catch(() => [])) {
      if (out.length > 20000) return;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) await walk(path.posix.join(at, e.name)); } else if (e.isFile()) out.push(path.posix.join(at, e.name));
    }
  };
  await walk('');
  return out.sort();
}

// ---- what to run ----

const real = (script) => !!script && !/no test specified/.test(script);

async function findTests(dir, files, planned, box) {
  const read = (f) => fs.readFile(path.join(dir, f), 'utf8').catch(() => '');
  const packs = await Promise.all(files.filter((f) => path.posix.basename(f) === 'package.json').map(async (f) => ({ at: path.posix.dirname(f), ...json(await read(f)) })));
  const node = files.filter((f) => NODE_TEST.test(f)), py = files.filter((f) => PY_TEST.test(f)), others = files.filter((f) => /_test\.go$|Test\.java$|_spec\.rb$|Tests?\.cs$|Test\.php$/.test(f) || (/\.rs$/.test(f) && files.includes('Cargo.toml')));
  // The command of the plan, as soon as what it speaks of exists.
  if (planned) {
    const needs = [];
    for (const m of planned.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:--?\S+\s+)*(?:run\s+)?(?:--?\S+\s+)*([\w:-]+)/g)) needs.push(packs.some((p) => real(p.scripts?.[m[1] === 't' ? 'test' : m[1]])));
    if (/\bnode\b.*--test\b|\b(vitest|jest|mocha)\b/.test(planned)) needs.push(node.length > 0);
    if (/\b(pytest|unittest)\b/.test(planned)) needs.push(py.length > 0);
    if (needs.length ? needs.every(Boolean) : node.length + py.length + others.length > 0) return [planned];
  }
  const out = [];
  const withTests = packs.filter((p) => real(p.scripts?.test)), root = withTests.find((p) => p.at === '.');
  const program = (at) => (files.includes(path.posix.join(at, 'pnpm-lock.yaml')) ? 'pnpm' : files.includes(path.posix.join(at, 'yarn.lock')) ? 'yarn' : 'npm');
  for (const p of root ? [root] : withTests) out.push(`${p.at === '.' ? '' : `cd ${q(p.at)} && `}${program(p.at)} test`);
  if (!out.length && node.length) {
    const texts = await Promise.all(node.map(read)), own = node.filter((_, i) => /['"]node:test['"]/.test(texts[i]) && !/\.[jt]sx$/.test(node[i]));
    const tool = ['vitest', 'jest', 'mocha'].find((n) => packs.some((p) => p.devDependencies?.[n] || p.dependencies?.[n]));
    if (own.length) out.push(`node --test ${own.map(q).join(' ')}`);
    else if (tool) out.push({ vitest: 'npx --no-install vitest run', jest: 'npx --no-install jest', mocha: `npx --no-install mocha ${node.map(q).join(' ')}` }[tool]);
  }
  if (py.length) {
    const texts = await Promise.all(py.map(read));
    if (texts.some((s) => /^\s*(import pytest|from pytest\b|def test_\w+\((?!self))/m.test(s))) out.push('python3 -m pytest -q');
    else out.push(...[...new Set(py.map((f) => path.posix.dirname(f)))].map((d) => `python3 -m unittest discover -s ${q(d)} -p ${q(py.some((f) => path.posix.dirname(f) === d && /_test\.py$/.test(f)) ? '*test*.py' : 'test_*.py')}`));
  }
  if (others.some((f) => f.endsWith('_test.go')) && files.includes('go.mod')) out.push('go test ./...');
  if (files.includes('Cargo.toml') && !out.length) { const texts = await Promise.all(others.filter((f) => f.endsWith('.rs')).map(read)); if (texts.some((s) => /#\[test\]/.test(s))) out.push('cargo test --offline'); }
  return out;
}

// ---- what came out ----

const all = (s, re) => [...s.matchAll(re)];
const sum = (s, re) => all(s, re).reduce((n, m) => n + Number(m[1]), 0);

// How many tests passed and failed, for the usual test programs. null: the program does not say it in a known way.
export function count(out) {
  const seen = [];
  const add = (known, passed, failed) => { if (known) seen.push([passed, failed]); };
  add(/^(#|ℹ) pass \d+/m.test(out), sum(out, /^(?:#|ℹ) pass (\d+)/gm), sum(out, /^(?:#|ℹ) (?:fail|cancelled) (\d+)/gm));
  const py = all(out, /^Ran (\d+) tests? in/gm);
  if (py.length) { const bad = all(out, /^FAILED \((.*)\)/gm).reduce((n, m) => n + sum(m[1], /(?:failures|errors)=(\d+)/g), 0); add(true, Math.max(0, py.reduce((n, m) => n + Number(m[1]), 0) - bad), bad); }
  for (const [line] of all(out, /^(?:=+ )?(?:\d+ (?:passed|failed|errors?|skipped|warnings?|deselected|xfailed|xpassed)(?:, )?)+ in [\d.]+m?s.*$|^(?:=+ )?no tests ran in .*$/gm)) add(true, sum(line, /(\d+) passed/g), sum(line, /(\d+) (?:failed|errors?)/g));
  for (const [line] of all(out, /^\s*Tests:?\s+(?:\d+ [a-z]+(?:, | \| )?)+.*$/gm)) add(true, sum(line, /(\d+) passed/g), sum(line, /(\d+) failed/g));
  if (/^\s*\d+ passing/m.test(out)) add(true, sum(out, /^\s*(\d+) passing/gm), sum(out, /^\s*(\d+) failing/gm));
  if (/^test result: /m.test(out)) add(true, sum(out, /^test result: .*?(\d+) passed/gm), sum(out, /^test result: .*?(\d+) failed/gm));
  if (/No tests? files? found|No tests found/i.test(out)) add(true, 0, 0);
  return seen.length ? seen.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]) : null;
}

const names = (out) => [...new Set([
  ...all(out, /^\s*not ok \d+ - (.+)$/gm), ...all(out, /^\s*[✖✕×] (.+?)(?: \([\d.]+ ?m?s\)| \d+ms)?$/gm), ...all(out, /^FAILED ([^\s(]\S*)/gm), ...all(out, /^(?:FAIL|ERROR): (\w+)/gm), ...all(out, /^\s*● (.+)$/gm), ...all(out, /^--- FAIL: (\S+)/gm), ...all(out, /^test (\S+) \.\.\. FAILED/gm),
].map((m) => m[1].trim()).filter((n) => !/^failing tests:?$/.test(n)))];

// Lines about what passed say nothing about a failure.
const useful = (out) => out.split('\n').filter((l) => !/^\s*(ok \d+|duration_ms|---$|\.\.\.$|type:|# (Subtest|tests|suites|skipped|todo|duration)|TAP version|1\.\.\d+$|✔ )/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();

// ---- running it ----

export class Checks {
  // hosts: more addresses that packages may come from, when the user allows them.
  constructor({ box = null, hosts = [], env = process.env } = {}) { Object.assign(this, { made: box, hosts, env }); }
  box() { return (this.opening ||= this.made ? Promise.resolve(this.made) : openBox({ env: this.env })); }
  async ready() { const { ok, why, detail } = await this.box(); return { ok, why, detail }; }
  async close() { await (await this.opening)?.close?.(); }

  // Gives { ok, command, summary, output }, or { skipped: true, why }, or null when there is nothing to run.
  // keep: a folder beside the project in which the packages stay between two runs.
  async run(dir, { commands = {}, signal, ms = 300000, keep = `${dir}.packages` } = {}) {
    dir = await fs.realpath(dir);
    const files = await list(dir), planned = typeof commands.test === 'string' ? commands.test.trim() : '';
    const box = await this.box(), todo = await findTests(dir, files, planned, box);
    if (!todo.length) return null;
    if (!box.ok) return { skipped: true, command: todo.join(' && '), why: `there is no locked box on this computer: ${box.why}` };
    const p = await this.packages(dir, files, todo, { keep, signal, box });
    if (p.result) return p.result;
    const env = { PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: dir, npm_config_update_notifier: 'false', npm_config_loglevel: 'error', ...(p.venv ? { VIRTUAL_ENV: p.venv, PATH: `${path.join(p.venv, 'bin')}${path.delimiter}${box.path}` } : {}) };
    const results = [];
    for (const command of todo) {
      const r = await box.run(command, { dir, env, signal, ms, mb: 4096, readable: p.venv ? [path.dirname(p.venv)] : [] });
      if (signal?.aborted) return null;
      results.push({ command, ...r, out: plain(r.out).replaceAll(`file://${dir}/`, '').replaceAll(`${dir}/`, '').replaceAll(dir, '.') });
    }
    return this.judge(results, p.note);
  }

  judge(results, note) {
    const command = results.map((r) => r.command).join(' && '), out = results.map((r) => r.out).join('\n');
    const bad = results.filter((r) => r.code || r.stopped), counts = results.map((r) => count(r.out));
    for (const r of bad) {
      if (r.stopped) continue;
      const lost = r.code === 127 && all(r.out, /(?:^|[\s:'"`])([\w.+-]+): (?:command )?not found|exec: "([\w.+-]+)": executable file not found|spawn ([\w.+-]+) ENOENT/gm).map((m) => m[1] || m[2] || m[3]).find((n) => PROGRAMS.has(n));
      if (lost) return { skipped: true, command, why: `"${lost}" is not installed on this computer` };
      if (/No module named '?pytest'?/.test(r.out)) return { skipped: true, command, why: '"pytest" is not installed on this computer' };
      const [closed, host] = r.out.match(OFFLINE) || [];
      if (host) r.outside.push(host);
      r.closed = !!closed || r.outside.length > 0;
      if (r.closed && (r.outside.some((h) => REGISTRIES.includes(h)) || !count(r.out)?.[1])) return { skipped: true, command, why: `the tests need something from the internet${r.outside.length ? ` (${[...new Set(r.outside)].join(', ')})` : ''}, and the locked box has none` };
      if (note) return { skipped: true, command, why: note };
    }
    if (!bad.some((r) => r.stopped) && counts.every((c) => c && c[0] + c[1] === 0)) return null;
    const known = counts.filter(Boolean), passed = known.reduce((n, c) => n + c[0], 0), failed = known.reduce((n, c) => n + c[1], 0);
    const ok = !bad.length && !failed, total = passed + failed, which = names(out).slice(0, 8).map((n) => clip(n, 160)).join('; ');
    const closed = bad.filter((r) => r.closed), asked = [...new Set(closed.flatMap((r) => r.outside))];
    const hint = closed.length ? ` The tests asked for ${asked.join(', ') || 'something on the internet'}, but there is no internet in the locked box: they need a stand-in for it.` : '';
    const summary = bad.find((r) => r.stopped)?.stopped
      || (ok ? (total ? `${total} ${total === 1 ? 'test' : 'tests'} passed.` : 'It ended without an error.')
        : failed ? `${failed} of ${total} ${total === 1 ? 'test' : 'tests'} failed${which ? `: ${which}` : ''}${which && !hint ? '' : '.'}${hint}` : `It ended with an error (${bad[0]?.code}).`);
    return { ok, command, summary, passed, failed, output: ok ? '' : clip(useful(out)) };
  }

  // ---- packages ----

  // The step that has a way to the internet does not see the code of the project, only its lists of packages. The tests
  // see the code, and have no internet. So a bad package has nothing to take away.
  async packages(dir, files, todo, { keep, signal, box }) {
    const read = (f) => fs.readFile(path.join(dir, f), 'utf8').catch(() => '');
    const texts = async (re) => Object.fromEntries(await Promise.all(files.filter((f) => re.test(f)).map(async (f) => [f, await read(f)])));
    const key = (o) => createHash('sha256').update(JSON.stringify([process.version, process.platform, process.arch, o])).digest('hex').slice(0, 24);
    const lay = async (to, o) => { for (const [f, s] of Object.entries(o)) { await fs.mkdir(path.dirname(path.join(to, f)), { recursive: true }); await fs.writeFile(path.join(to, f), s); } };
    const install = (at, command, env = {}) => box.run(command, { dir: at, hosts: [...REGISTRIES, ...this.hosts], signal, ms: 300000, mb: 4096, what: 'Installing the packages', readable: [], env });
    const fail = (command, r) => {
      const out = plain(r.out).replaceAll(keep, ''), far = r.refused.filter((h) => !REGISTRIES.includes(h));
      if (signal?.aborted) return { result: null };
      if (far.length) return { result: { skipped: true, command, why: `the project wants packages from ${far.join(', ')}, and simul ai only downloads from the official registries` } };
      if (/\bE404\b|\bETARGET\b|\bERESOLVE\b|\bEJSONPARSE\b|\bEBADENGINE\b|EINVALIDPACKAGENAME|No matching version|No matching distribution|Invalid requirement|ERR_PNPM_(NO_MATCHING|FETCH_404|OUTDATED)/.test(out)) return { result: { ok: false, command, summary: 'The packages could not be installed.', output: clip(out.trim()), passed: 0, failed: 0 } };
      return { result: { skipped: true, command, why: `the packages could not be installed: ${r.stopped || out.trim().split('\n').filter((l) => /err|fail/i.test(l)).slice(0, 2).join(' ').slice(0, 300) || 'no connection to the registry'}` } };
    };
    let note = '', venv = '';

    const lists = await texts(NODE_LISTS), packs = Object.entries(lists).filter(([f]) => f.endsWith('package.json')).map(([f, s]) => ({ at: path.posix.dirname(f), ...json(s) }));
    const wants = (p) => ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => Object.keys(p[k] || {}).length);
    if (packs.some(wants)) {
      const id = key(lists), mark = path.join(keep, 'node.json');
      // A folder whose parent speaks of workspaces is installed together with it.
      const spaces = packs.filter((p) => p.workspaces || files.includes(path.posix.join(p.at, 'pnpm-workspace.yaml'))).map((p) => p.at);
      const roots = packs.filter((p) => !spaces.some((s) => s !== p.at && (s === '.' || p.at.startsWith(`${s}/`))) && (wants(p) || spaces.includes(p.at)));
      const old = json(await fs.readFile(mark, 'utf8').catch(() => ''));
      const homes = packs.map((p) => path.posix.join(p.at, 'node_modules'));
      if (old.id !== id || !await Promise.all((old.homes || []).map((h) => fs.stat(path.join(dir, h)))).then(() => true, () => false)) {
        const at = path.join(keep, 'node');
        await Promise.all([fs.rm(at, { recursive: true, force: true }), fs.rm(mark, { force: true }), ...homes.map((h) => fs.rm(path.join(dir, h), { recursive: true, force: true }))]);
        await lay(at, lists);
        await fs.mkdir(path.join(at, '.cache'), { recursive: true });
        const env = { npm_config_cache: path.join(at, '.cache'), npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false', npm_config_loglevel: 'error', npm_config_ignore_scripts: 'true', YARN_ENABLE_SCRIPTS: 'false', YARN_NODE_LINKER: 'node-modules', YARN_CACHE_FOLDER: path.join(at, '.cache') };
        for (const p of roots) {
          const has = (f) => files.includes(path.posix.join(p.at, f)), go = p.at === '.' ? '' : `cd ${q(p.at)} && `;
          const line = has('pnpm-lock.yaml') ? `pnpm install --frozen-lockfile --ignore-scripts --store-dir ${q(path.join(at, '.cache'))}` : has('yarn.lock') ? 'yarn install --ignore-scripts --non-interactive' : has('package-lock.json') || has('npm-shrinkwrap.json') ? 'npm ci || npm install' : 'npm install';
          const r = await install(at, `${go}${line}`, env);
          if (r.code || r.stopped) return fail(line, r);
          // Some packages have to be prepared for this computer. This runs their own scripts, never those of the project.
          const scripts = await this.scripts(path.join(at, p.at));
          if (scripts.length) { const b = await install(at, `${go}npm rebuild ${scripts.map(q).join(' ')}`, { ...env, npm_config_ignore_scripts: 'false' }); if (b.code || b.stopped) note = `some packages could not be prepared inside the locked box (${scripts.slice(0, 4).join(', ')})`; }
        }
        const there = [];
        for (const h of homes) if (await fs.stat(path.join(at, h)).catch(() => null)) { await fs.rename(path.join(at, h), path.join(dir, h)); there.push(h); }
        await fs.rm(at, { recursive: true, force: true });
        await fs.writeFile(mark, JSON.stringify({ id, homes: there, note }));
      } else note = old.note || '';
    }

    const py = await texts(PY_LISTS), pytest = todo.some((c) => /\bpytest\b/.test(c));
    if (Object.keys(py).length || (pytest && (await box.run('python3 -c "import pytest"', { dir, signal })).code)) {
      const id = key([py, pytest]), at = path.join(keep, `python-${id}`);
      venv = path.join(at, '.venv');
      if (!await fs.stat(path.join(at, 'done')).catch(() => null)) {
        for (const f of await fs.readdir(keep).catch(() => [])) if (f.startsWith('python-')) await fs.rm(path.join(keep, f), { recursive: true, force: true });
        await lay(at, { ...py, 'names.py': NAMES });
        await fs.mkdir(at, { recursive: true });
        const from = Object.keys(py).filter((f) => f.endsWith('.txt')).map((f) => `-r ${q(f)}`), project = Object.keys(py).filter((f) => f.endsWith('.toml'));
        const line = `python3 -m venv .venv${project.length ? ` && .venv/bin/python names.py ${project.map(q).join(' ')} > .names.txt` : ''} && .venv/bin/python -m pip install --disable-pip-version-check --no-cache-dir -q ${[...from, ...(project.length ? ['-r .names.txt'] : []), ...(pytest ? ['pytest'] : [])].join(' ') || 'pip'}`;
        const r = await install(at, line);
        if (r.code || r.stopped) { await fs.rm(at, { recursive: true, force: true }); return fail('pip install', r); }
        await fs.writeFile(path.join(at, 'done'), '');
      }
    }
    return { note, venv };
  }

  // The names of the installed packages that want to run a script of their own.
  async scripts(at) {
    const out = [], home = path.join(at, 'node_modules');
    for (const e of await fs.readdir(home, { withFileTypes: true }).catch(() => [])) {
      for (const name of e.name.startsWith('@') ? (await fs.readdir(path.join(home, e.name)).catch(() => [])).map((n) => `${e.name}/${n}`) : [e.name]) {
        const s = json(await fs.readFile(path.join(home, name, 'package.json'), 'utf8').catch(() => '')).scripts || {};
        if (s.preinstall || s.install || s.postinstall || await fs.stat(path.join(home, name, 'binding.gyp')).catch(() => null)) out.push(name);
      }
    }
    return out;
  }
}

// Reads the names of the packages out of pyproject.toml, with the ones for tests.
const NAMES = `import sys
try:
    import tomllib
except ImportError:
    from pip._vendor import tomli as tomllib
for f in sys.argv[1:]:
    with open(f, 'rb') as h:
        d = tomllib.load(h)
    p = d.get('project', {})
    out = list(p.get('dependencies', []))
    for k, v in list(p.get('optional-dependencies', {}).items()) + list(d.get('dependency-groups', {}).items()):
        if k in ('test', 'tests', 'testing', 'dev'):
            out += [x for x in v if isinstance(x, str)]
    print('\\n'.join(out))
`;

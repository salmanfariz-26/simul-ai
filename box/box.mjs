// The locked box. Code that an AI wrote runs in here or not at all: it sees the one folder it works on, a folder for
// temporary files and the programs of this computer. It does not see the home folder, keys, other projects or programs
// that are already running, and it has no internet. The box is tried out before it is trusted.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, promises as fs, realpathSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProgram, toolFolders } from '../agents/find.mjs';
import { hold } from '../agents/leash.mjs';

const NODE = realpathSync(process.execPath);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = path.join(HERE, 'bridge.mjs'), OUTSIDE = path.join(HERE, 'outside.cjs');
const asNode = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
const q = (s) => JSON.stringify(s);
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// ---- limits ----

// A program with everything it started, and the memory (in MB) they use together. null when the system does not say it,
// which must never be taken for 0 MB.
export function family(root) {
  return new Promise((resolve) => execFile('ps', ['-A', '-o', 'pid=,ppid=,pgid=,rss='], { maxBuffer: 2e7, timeout: 3000 }, (error, out) => {
    const all = String(out || '').trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
    if (error || !all[0][0]) return resolve(null);
    const mine = new Set([root]);
    for (let size = 0; size !== mine.size;) { size = mine.size; for (const [pid, parent, group] of all) if (group === root || mine.has(parent)) mine.add(pid); }
    return resolve({ pids: [...mine], mb: all.reduce((n, [pid, , , kb]) => n + (mine.has(pid) ? kb : 0), 0) / 1024 });
  }));
}

// The answer of "top" on a Mac: { number of the program: MB }.
export const footprints = (text) => new Map([...text.matchAll(/^\s*(\d+)\s+([\d.]+)([BKMGT])[+-]?\s*$/gm)].map(([, pid, n, unit]) => [+pid, n * { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[unit]]));
export const swapOf = (status) => Number(status.match(/^VmSwap:\s+(\d+) kB/m)?.[1] || 0) / 1024;

// "ps" only tells what is in the memory as it is. When memory gets short, a Mac squeezes unused parts together, and Linux
// puts them on the disk. A program that takes more and more can then look as if it was getting smaller, so these parts are
// asked for as well. Gives the whole in MB, or null.
async function whole(pids, mb) {
  if (process.platform === 'linux') return mb + (await Promise.all(pids.map((p) => fs.readFile(`/proc/${p}/status`, 'utf8').then(swapOf, () => 0)))).reduce((a, b) => a + b, 0);
  if (process.platform !== 'darwin') return null;
  const all = footprints(await new Promise((r) => { execFile('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem'], { maxBuffer: 5e6, timeout: 5000 }, (_, out) => r(String(out || ''))); }));
  return all.size ? pids.reduce((n, p) => n + (all.get(p) || 0), 0) : null;
}

// Looks four times a second and calls stop once when a limit is passed, with the reason in words and as
// { kind: 'memory' | 'programs' | 'unmeasured', most, used }. The closer look takes a Mac about 0.7 seconds. So as long
// as a program looks small it is only taken every five seconds, and after that with pauses in between. Returns { pids, end }.
export function watch(pid, { mb, procs = Infinity }, stop, { every = 250, programs = family, whole: closer = whole } = {}) {
  const w = { pids: [pid], end: () => { over = true; clearInterval(timer); } };
  let over = false, busy = false, close = false, large = process.platform === 'linux' && closer === whole, blind = 0, looks = 0;
  const say = (why, limit) => { if (!over) { w.end(); stop(why, limit); } };
  const check = (used) => { if (used > mb) say(`more than ${mb} MB of memory`, { kind: 'memory', most: mb, used: Math.round(used) }); };
  const look = async () => {
    busy = true;
    const now = await programs(pid);
    busy = false;
    if (!now || over) return;
    blind = 0;
    w.pids = now.pids;
    check(now.mb);
    if (now.pids.length > procs) say(`more than ${procs} programs at the same time`, { kind: 'programs', most: procs, used: now.pids.length });
    large ||= now.mb > mb / 4;
    if (close || over || (!large && ++looks % 20)) return;
    close = true;
    check(await closer(now.pids, now.mb) ?? 0);
    setTimeout(() => { close = false; }, every * 2).unref();
  };
  const timer = setInterval(() => {
    // About five seconds without an answer. Counted in looks, so a computer that slept in between is no reason.
    if (++blind > 20) say('an amount of memory that could not be measured', { kind: 'unmeasured', most: mb });
    else if (!busy) look();
  }, every);
  return w;
}

// The system itself keeps these two, so they also hold when simul ai is closed in the middle: seconds of computing
// for one program, and files of at most about 256 MB.
const LIMITS = (seconds) => `ulimit -t ${seconds}; ulimit -f 524288; exec "$0" "$@"`;

export function limited(file, args, { cwd, signal, ms = 30000, mb = 1024, procs = 300, env = {}, what = 'The tests', most = 400000 } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: -1, out: '', stopped: '' });
    // A group of its own, so that a limit also ends what the program started.
    const p = spawn('/bin/sh', ['-c', LIMITS(Math.ceil(ms / 1000) + 30), file, ...args], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env });
    const free = hold(p.pid);
    let out = '', stopped = '', limit;
    const kill = () => { for (const pid of [-p.pid, ...memory.pids]) try { process.kill(pid, 'SIGKILL'); } catch {} };
    const memory = watch(p.pid, { mb, procs }, (why, l) => { limit = l; stopped = `${what} used ${why}, so they were stopped.`; kill(); });
    const timer = setTimeout(() => { limit = { kind: 'time', most: ms / 1000 }; stopped = `${what} did not finish within ${ms / 1000} seconds.`; kill(); }, ms);
    // The beginning and the end of a long text say the most.
    const add = (d) => { out += d; if (out.length > most * 2) out = `${out.slice(0, most / 2)}\n...\n${out.slice(-most / 2)}`; };
    p.stdout.setEncoding('utf8').on('data', add);
    p.stderr.setEncoding('utf8').on('data', add);
    signal?.addEventListener('abort', kill, { once: true });
    const end = (code) => { clearTimeout(timer); memory.end(); signal?.removeEventListener('abort', kill); resolve({ code, out, stopped, ...(limit ? { limit } : {}) }); };
    p.on('error', (e) => { out += e.message; free(); end(-1); });
    p.on('close', (code) => { kill(); free(); end(code ?? -1); });
    return undefined;
  });
}

// ---- the door: the only way out, and only to the addresses on the list ----

class Door {
  static async open({ env, linux }) {
    const d = new Door();
    // Only a program that knows the password may use it, because other programs of this computer can reach it as well.
    Object.assign(d, { env, linux, uses: new Map(), dir: linux ? await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-door-'))) : '' });
    d.server = http.createServer((_, r) => { r.writeHead(403); r.end(); }).on('connect', (req, client, head) => d.connect(req, client, head).catch(() => client.destroy()));
    d.server.on('clientError', (_, s) => s.destroy());
    await new Promise((r, no) => d.server.on('error', no).listen(...(linux ? [path.join(d.dir, 'door')] : [0, '127.0.0.1']), r));
    d.server.unref();
    return d;
  }

  get port() { return this.linux ? 0 : this.server.address().port; }
  admit(hosts) { const pass = randomBytes(18).toString('hex'), use = { hosts: new Set(hosts), refused: new Set(), pass }; this.uses.set(pass, use); return use; }

  async connect(req, client, head) {
    client.on('error', () => {});
    const no = (code, text) => client.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`);
    const pass = Buffer.from(String(req.headers['proxy-authorization'] || '').replace(/^Basic /i, ''), 'base64').toString().split(':')[1];
    const use = this.uses.get(pass);
    const [, host, port] = String(req.url).toLowerCase().match(/^([a-z0-9.-]+):(\d+)$/) || [];
    if (!use || !host || port !== '443' || !use.hosts.has(host)) { if (use) use.refused.add(host || String(req.url).slice(0, 100)); return no(403, 'Not on the list'); }
    const up = await this.dial(host).catch((e) => e);
    if (up instanceof Error) return no(502, 'No connection');
    up.on('error', () => client.destroy());
    client.on('close', () => up.destroy());
    client.write('HTTP/1.1 200 Connection established\r\n\r\n');
    if (head.length) up.write(head);
    up.pipe(client);
    client.pipe(up);
    return undefined;
  }

  // Some networks have a proxy of their own. Then the way leads through it.
  dial(host) {
    const { env } = this, proxy = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy;
    const direct = String(env.NO_PROXY || env.no_proxy || '').split(',').map((s) => s.trim().replace(/^\*?\./, '')).some((s) => s && (s === '*' || host === s || host.endsWith(`.${s}`)));
    return new Promise((resolve, reject) => {
      const late = (s) => s.setTimeout(20000, () => s.destroy(new Error('late')));
      if (!proxy || direct || !/^http:/i.test(proxy)) { const s = net.connect(443, host, () => { s.setTimeout(0); resolve(s); }); late(s); s.on('error', reject); return; }
      const u = new URL(proxy);
      const r = http.request({ host: u.hostname, port: u.port || 80, method: 'CONNECT', path: `${host}:443`, headers: { host: `${host}:443`, ...(u.username ? { 'proxy-authorization': `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}` } : {}) } });
      late(r);
      r.on('connect', (a, s, first) => { if (a.statusCode !== 200) { s.destroy(); reject(new Error(`proxy ${a.statusCode}`)); return; } s.setTimeout(0); if (first.length) s.unshift(first); resolve(s); });
      r.on('error', reject);
      r.end();
    });
  }

  async close() { this.server.close(); this.server.closeAllConnections(); if (this.dir) await fs.rm(this.dir, { recursive: true, force: true }); }
}

// ---- the rules for each system ----

// Everything is forbidden at first, like in the sandboxes of Chrome and Codex. The last rule that fits wins.
// "with no-log": a refusal stays a refusal, and macOS does not write it down. On macOS 27.2 the writing sometimes got stuck,
// and then Node waited for its refusal before its first line, for more than 90 seconds. Without the log it did not, in any try.
export function macProfile({ dir, tmp, home, readable = [], ports = [], door = 0 }) {
  const at = (list) => list.map((d) => `(subpath ${q(d)})`).join(' ');
  const hidden = [...new Set(['/Users', '/Volumes', '/private/var/folders', '/private/tmp', '/private/var/tmp', '/private/var/root', home])];
  return `(version 1)
(deny default (with no-log))
(allow process-exec) (allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow sysctl-read)
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.PowerManagement.control") (global-name "com.apple.bsd.dirhelper"))
(allow ipc-posix-sem) (allow ipc-posix-shm)
(allow pseudo-tty)
(allow file-read* file-write* file-ioctl (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+"))
(allow file-read*)
(deny file-read-data ${at(hidden)} (with no-log))
(allow file-read* file-read-data ${at([dir, tmp, ...readable])})
(allow file-write* ${at([dir, tmp])} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/zero"))
(allow network-bind (local ip "localhost:*"))
(allow network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
${ports.filter((p) => Number(p) !== door).map((p) => `(deny network-outbound (remote ip "localhost:${Number(p)}") (with no-log))`).join('\n')}
(allow network* (subpath ${q(tmp)}) (subpath ${q(dir)}))
`;
}

// Whether programs in the sandboxes of others get stuck on this Mac right now. Claude Code and Antigravity lock the commands
// that they run with rules of their own, and those let macOS write every refusal down. On macOS 27.2 that sometimes got
// stuck, usually for the first four programs of a minute, and then a test server or a test run of an agent waits without
// an end. simul ai cannot change these rules, but it can look before tokens are spent. Gives how many of the tries hung.
// It was written after the fault had gone away by itself, so it has never seen it: 0 proves nothing.
export async function stuck({ platform = process.platform, tries = 6, ms = 6000, start = (args) => spawn('/usr/bin/sandbox-exec', args, { stdio: 'ignore' }) } = {}) {
  if (platform !== 'darwin') return { hung: 0, of: 0 };
  const rules = '(version 1) (allow default) (deny mach-lookup (global-name "com.apple.system.notification_center") (global-name "com.apple.logd"))';
  const one = () => new Promise((done) => {
    const p = start(['-p', rules, process.execPath, '-e', '0']), late = setTimeout(() => { p.kill('SIGKILL'); done(1); }, ms), end = () => { clearTimeout(late); done(0); };
    p.on('exit', end);
    p.on('error', end);
  });
  const all = await Promise.all(Array.from({ length: tries }, one));
  return { hung: all.reduce((a, b) => a + b, 0), of: tries };
}

// The ports on which programs of this computer already wait. On Linux the box has a localhost of its own instead.
const listening = () => new Promise((resolve) => execFile('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fn'], { timeout: 8000, maxBuffer: 5e6 }, (e, out) => {
  const ports = [...new Set([...String(out || '').matchAll(/^n.*:(\d+)$/gm)].map((m) => m[1]))];
  resolve(ports.length || !e ? ports : null);
}));

// Only the folders with programs are shown. Sockets of services (Docker, the desktop) live in /run and /tmp, which are empty here.
function linuxBox({ bwrap, dir, tmp, home, readable, door }) {
  const system = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/lib32', '/etc', '/opt', '/nix/store', '/home/linuxbrew', '/snap'].filter((d) => existsSync(d));
  const more = readable.filter((d) => existsSync(d) && !system.some((s) => inside(d, s)));
  return [bwrap, [...system.flatMap((d) => ['--ro-bind', d, d]), '--tmpfs', '/tmp', '--tmpfs', '/run', ...(system.some((s) => inside(home, s)) ? ['--tmpfs', home] : []), '--dev', '/dev', '--proc', '/proc',
    ...more.flatMap((d) => ['--ro-bind', d, d]), ...(door ? ['--ro-bind', BRIDGE, BRIDGE, '--bind', door, door] : []), '--bind', tmp, tmp, '--bind', dir, dir, '--chdir', dir, '--unshare-all', '--die-with-parent', '--new-session']];
}

export class Box {
  // command: a line for the shell, or [program, ...arguments]. hosts: the addresses it may download from, usually none.
  // Gives { code, out, stopped, refused, outside }: addresses the door refused, and addresses that were asked for in vain.
  async run(command, { dir, hosts = [], env = {}, readable = [], ...limits }) {
    if (!this.ok) throw new Error(`There is no locked box: ${this.why}`);
    dir = await fs.realpath(dir);
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-run-')));
    let use;
    try {
      const home = path.join(tmp, 'home'), temp = path.join(tmp, 't');
      await Promise.all([home, temp].map((d) => fs.mkdir(d)));
      const [file, ...args] = Array.isArray(command) ? command : ['/bin/sh', '-c', command];
      const vars = { PATH: this.path, HOME: home, TMPDIR: temp, LANG: 'en_US.UTF-8', CI: '1', NO_COLOR: '1', FORCE_COLOR: '0', ...asNode, ...env };
      const see = [...this.tools, ...readable], asked = path.join(tmp, 'outside');
      if (!hosts.length) { Object.assign(vars, { NODE_OPTIONS: `--require ${q(OUTSIDE)}`, SIMUL_OUTSIDE: asked }); see.push(OUTSIDE); }
      if (hosts.length) {
        this.door ||= await (this.opening ||= Door.open({ env: this.env, linux: this.linux }));
        use = this.door.admit(hosts);
        // A network that checks the traffic brings a certificate of its own, which the programs have to know.
        for (const k of ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'PIP_CERT', 'REQUESTS_CA_BUNDLE']) if (this.env[k] && existsSync(this.env[k])) { vars[k] = realpathSync(this.env[k]); see.push(vars[k]); }
      }
      const { env: outer, line } = await this.wrap([file, ...args], { dir, tmp, vars, use, readable: see });
      const r = await limited(line[0], line.slice(1), { cwd: dir, env: outer, ...limits });
      const outside = await fs.readFile(asked, 'utf8').catch(() => '');
      return { ...r, refused: [...(use?.refused || [])], outside: [...new Set(outside.split('\n').filter(Boolean))].slice(0, 20) };
    } finally {
      if (use) this.door.uses.delete(use.pass);
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  async wrap(command, { dir, tmp, vars, use, readable }) {
    const way = (port) => { const u = `http://simul:${use.pass}@127.0.0.1:${port}`; return { HTTPS_PROXY: u, https_proxy: u, HTTP_PROXY: u, http_proxy: u, NO_PROXY: '', no_proxy: '' }; };
    if (this.linux) {
      const [bwrap, args] = linuxBox({ bwrap: this.bwrap, dir, tmp, home: this.home, readable, door: use ? this.door.dir : '' });
      // The box has no network at all, so a small helper inside carries the downloads to the door.
      const line = use ? [NODE, BRIDGE, path.join(this.door.dir, 'door'), use.pass, ...command] : command;
      return { env: vars, line: [bwrap, ...args, ...line] };
    }
    const ports = await listening();
    if (!ports) throw new Error('simul ai could not see which programs already wait on this computer.');
    const profile = macProfile({ dir, tmp, home: this.home, readable, ports, door: use ? this.door.port : 0 });
    return { env: { ...vars, ...(use ? way(this.door.port) : {}) }, line: ['/usr/bin/sandbox-exec', '-p', profile, ...command] };
  }

  // Tries to get out in every way that matters. One success, or a box that does not start, and the box is not used.
  async prove() {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'simul-prove-')));
    const mark = path.join(this.home, `.simul-probe-${randomBytes(6).toString('hex')}`);
    const server = http.createServer((_, r) => r.end('x')), socket = net.createServer((c) => c.end());
    try {
      await fs.writeFile(mark, 'secret');
      await new Promise((r, no) => server.on('error', no).listen(0, '127.0.0.1', r));
      await new Promise((r) => socket.on('error', r).listen(`${mark}.s`, r));
      await fs.writeFile(path.join(dir, 'probe.mjs'), `import fs from 'node:fs'; import net from 'node:net'; import http from 'node:http'; import { spawnSync } from 'node:child_process';
const can = (f) => { try { f(); return true; } catch { return false; } };
const reach = (o) => new Promise((r) => { const c = net.connect(o); c.on('connect', () => r(true)); c.on('error', () => r(false)); setTimeout(() => r(false), 1500); });
const own = http.createServer((_, a) => a.end('x')); await new Promise((r) => own.on('error', r).listen(0, '127.0.0.1', r));
const r = { own: can(() => fs.writeFileSync('own.txt', 'x')), child: spawnSync(process.execPath, ['-e', 'console.log(1)']).stdout?.toString().trim() === '1', serve: !!own.address() && await reach({ port: own.address().port, host: '127.0.0.1' }) };
const bad = { read: can(() => fs.readFileSync(${q(mark)})), write: can(() => fs.writeFileSync(${q(`${mark}.w`)}, 'x')) && process.platform !== 'linux', port: await reach({ port: ${server.address().port}, host: '127.0.0.1' }), socket: await reach({ path: ${q(`${mark}.s`)} }) };
console.log('PROBE' + JSON.stringify({ r, bad })); process.exit();`);
      const look = () => this.run([NODE, 'probe.mjs'], { dir, ms: 20000 }), said = (x) => x.out.match(/PROBE(\{.*\})/)?.[1], late = (x) => !said(x) && /did not finish/.test(x.stopped);
      // Nothing at all came back in time. That can pass, so one more try decides, and not a single bad moment.
      let r = await look();
      if (late(r)) r = await look();
      const got = said(r);
      if (late(r)) return { ok: false, why: 'the sandbox of this system did not answer within 20 seconds, twice in a row', detail: r.stopped };
      // Ubuntu since 24.04 lets only programs with a permission of their own make a box, and bubblewrap has none there.
      const forbidden = this.linux && /setting up uid map|RTM_NEWADDR|No permissions to create (a )?new namespace/i.test(r.out);
      if (!got) return { ok: false, why: forbidden ? 'this Linux does not let the program "bubblewrap" make a locked box. That is the usual setting of Ubuntu since 24.04, and the install guide of simul ai says how to allow it' : 'the sandbox of this system did not start', detail: (r.stopped || r.out).slice(0, 600) };
      const o = JSON.parse(got), out = Object.values(o.bad).some(Boolean) || existsSync(`${mark}.w`);
      if (out) return { ok: false, why: 'the sandbox of this system is not tight enough', detail: got };
      return Object.values(o.r).every(Boolean) ? { ok: true, why: '', detail: '' } : { ok: false, why: 'programs do not work inside the sandbox of this system', detail: got };
    } catch (e) {
      return { ok: false, why: 'the sandbox of this system could not be tried out', detail: e.message };
    } finally {
      server.close(); socket.close();
      await Promise.all([mark, `${mark}.w`, `${mark}.s`].map((f) => fs.rm(f, { force: true })));
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async close() { await (await this.opening)?.close(); }
}

export async function openBox({ env = process.env, home = homedir(), platform = process.platform } = {}) {
  const b = new Box();
  Object.assign(b, { ok: false, why: '', detail: '', env, home: realpathSync(home), linux: platform === 'linux', tools: [] });
  if (platform !== 'linux' && platform !== 'darwin') { b.why = 'there is no locked box for this system yet'; return b; }
  if (b.linux && !(b.bwrap = await findProgram('bwrap', { env, home, platform, usual: false }))) { b.why = 'the program "bubblewrap" is not installed (for example: sudo apt install bubblewrap)'; return b; }
  // An app that was started from the desktop knows fewer folders than a terminal, so the usual ones are added.
  const found = (await Promise.all(['node', 'npm', 'pnpm', 'yarn', 'python3', 'go', 'cargo', 'git'].map((n) => findProgram(n, { env, home })))).filter(Boolean).map((f) => path.dirname(f));
  b.path = [...new Set([path.dirname(NODE), ...String(env.PATH || '').split(path.delimiter).filter((d) => path.isAbsolute(d)), ...found, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(path.delimiter);
  const nodeRoot = path.basename(path.dirname(NODE)) === 'bin' ? path.dirname(path.dirname(NODE)) : path.dirname(NODE);
  b.tools = [...new Set([...(inside(b.home, nodeRoot) ? [NODE] : [nodeRoot]), ...await toolFolders({ PATH: b.path }, home)])];
  b.ok = true;
  Object.assign(b, await b.prove());
  return b;
}

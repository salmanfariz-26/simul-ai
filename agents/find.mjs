// Finds programs on this computer and runs them once. No path is written into simul ai: an app that is started
// from the desktop often gets a much shorter PATH than a terminal, so the usual folders are looked through as well.
import { spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';

async function usualFolders(env, home, platform) {
  if (platform === 'win32') return [env.APPDATA && path.join(env.APPDATA, 'npm'), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, 'scoop', 'shims')].filter(Boolean);
  // Every Node version of nvm has its own folder for programs, the newest is the likeliest.
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  const versions = await fs.readdir(nvm).catch(() => []);
  versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return [
    ...['.local/bin', '.claude/local', '.antigravity/bin', '.npm-global/bin', '.bun/bin', '.volta/bin', '.cargo/bin', 'bin'].map((d) => path.join(home, d)),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/home/linuxbrew/.linuxbrew/bin', '/snap/bin',
    ...versions.map((v) => path.join(nvm, v, 'bin')),
  ];
}

async function canStart(file, platform) {
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) return false;
  return platform === 'win32' || fs.access(file, constants.X_OK).then(() => true, () => false);
}

// usual: false looks on the PATH only.
export async function findProgram(name, { env = process.env, home = homedir(), platform = process.platform, usual = true } = {}) {
  const endings = platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  const onPath = (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter((d) => path.isAbsolute(d));
  for (const dir of [...onPath, ...(usual ? await usualFolders(env, home, platform) : [])]) {
    for (const end of endings) {
      const file = path.join(dir, name + end);
      if (await canStart(file, platform)) return file;
    }
  }
  return null;
}

// The PATH as a Terminal of the user would have it. Only their own shell knows it, because it is put together in files
// like .zshrc. A shell that hangs or fails changes nothing.
export async function shellPath({ env = process.env, shell = userInfo().shell || env.SHELL, ms = 8000 } = {}) {
  const now = env.PATH || '', dirs = (text) => text.split(path.delimiter).filter((d) => path.isAbsolute(d));
  const out = await new Promise((resolve) => {
    let text = '';
    // In a group of its own, so that everything the shell started ends with it. Some set-ups ask questions at the start.
    const p = spawn(shell, ['-ilc', `printf '__simul__%s__simul__' "$PATH"`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], cwd: '/', env: { TERM: 'dumb', ...env, DISABLE_AUTO_UPDATE: 'true', ZSH_TMUX_AUTOSTART: 'false' } });
    const end = () => { clearTimeout(timer); try { process.kill(-p.pid, 'SIGKILL'); } catch { /* it has ended already */ } resolve(text); }, timer = setTimeout(end, ms);
    p.stdout.setEncoding('utf8').on('data', (d) => { text += d; if (text.split('__simul__').length > 2) end(); });
    p.on('error', end);
    p.on('close', end);
  });
  const found = dirs(out.split('__simul__')[1] || '');
  return found.length ? [...new Set([...found, ...dirs(now)])].join(path.delimiter) : now;
}

// The folders in which the usual programs for developing are installed, apart from the ones of the system itself.
const DEVELOPING = ['node', 'npm', 'pnpm', 'yarn', 'bun', 'deno', 'python3', 'pip3', 'uv', 'go', 'cargo', 'rustc', 'java', 'mvn', 'gradle', 'ruby', 'php', 'dotnet', 'make', 'git'];
export async function toolFolders(env, home) {
  const found = new Set();
  const root = (bin) => {
    if (path.basename(bin) !== 'bin' || /^\/(usr\/|s?bin$)/.test(bin)) return;
    const up = path.dirname(bin), inHome = path.relative(home, up);
    // Something like ~/.local holds more than programs, so only its bin folder is opened.
    found.add(!inHome || inHome.startsWith('..') || inHome.includes(path.sep) ? up : bin);
  };
  for (const dir of new Set((env.PATH || '').split(path.delimiter).filter((d) => path.isAbsolute(d)))) {
    const here = new Set(await fs.readdir(dir).catch(() => []));
    for (const name of DEVELOPING) {
      if (!here.has(name)) continue;
      root(dir);
      const real = await fs.realpath(path.join(dir, name)).catch(() => '');
      if (real) root(path.dirname(real));
    }
  }
  if (found.has(path.join(home, '.cargo', 'bin'))) found.add(path.join(home, '.rustup'));
  const all = [...found].filter((d) => d !== home && d !== '/' && !home.startsWith(d + path.sep));
  return all.filter((d) => !all.some((o) => o !== d && d.startsWith(o + path.sep)));
}

// Windows can only start .cmd files through its own shell, and does not know which program a script is for. Everything
// else is started directly, never through a shell.
export function startable(file, args, platform = process.platform) {
  if (platform === 'win32' && /\.[cm]?js$/i.test(file)) return { file: process.execPath, args: [file, ...args], options: {} };
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args, options: {} };
  const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
  return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[file, ...args].map(quote).join(' ')}"`], options: { windowsVerbatimArguments: true } };
}

// raw: gives what the program writes as bytes, and all of it.
export function runProgram(file, args, { env = process.env, cwd = homedir(), ms = 20000, input = '', raw = false } = {}) {
  return new Promise((resolve) => {
    const s = startable(file, args);
    const p = spawn(s.file, s.args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...s.options });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, ms), bytes = [];
    if (raw) p.stdout.on('data', (d) => bytes.push(d)); else p.stdout.setEncoding('utf8').on('data', (d) => { if (out.length < 2e6) out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { if (err.length < 2e5) err += d; });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message, late }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out: raw ? Buffer.concat(bytes) : out, err, late }); });
  });
}

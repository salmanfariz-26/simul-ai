// What an agent may do. Each agent also runs in its own program's sandbox; this is the second opinion that
// answers when a program asks "may I?". Anything that is not clearly allowed is refused.
import { realpathSync } from 'node:fs';
import path from 'node:path';

// Folders with passwords, keys and sign-ins. No command of an agent can read them.
const SECRET = ['.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', '.password-store', '.config/gh', '.config/gcloud', '.config/op', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
  '.codex', '.gemini', '.claude', '.claude.json', '.config/anthropic'];
// Where each system and its browsers keep them.
const KEPT = {
  darwin: ['Keychains', 'Cookies', ...['Google/Chrome', 'Firefox', 'Microsoft Edge', 'BraveSoftware', 'Arc'].map((b) => `Application Support/${b}`)].map((p) => `Library/${p}`),
  win32: ['Roaming/GitHub CLI', 'Roaming/gcloud', 'Roaming/Microsoft/Credentials', 'Roaming/Microsoft/Protect', 'Roaming/Mozilla/Firefox', 'Local/Microsoft/Credentials', 'Local/Google/Chrome/User Data', 'Local/Microsoft/Edge/User Data', 'Local/BraveSoftware'].map((p) => `AppData/${p}`),
  linux: ['.local/share/keyrings', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.mozilla'],
};
export const secrets = (home, simulHome, platform = process.platform) => [
  ...[...SECRET, ...KEPT[platform] || KEPT.linux].map((p) => path.join(home, p)),
  ...(simulHome ? [path.join(simulHome, '.keys.json'), path.join(simulHome, '.agents')] : []),
];

// The addresses the package managers download from.
export const REGISTRIES = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'crates.io', 'static.crates.io', 'index.crates.io', 'proxy.golang.org', 'sum.golang.org', 'rubygems.org'];

// The real place of a path, also when the last parts of it do not exist yet.
function real(p) {
  try { return realpathSync(p); } catch {
    const up = path.dirname(p);
    return up === p ? p : path.join(real(up), path.basename(p));
  }
}
const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const yes = { ok: true, why: '' };
const no = (why) => ({ ok: false, why });

export class Guard {
  constructor({ cwd, readable = [], hosts = [], access = 'write' }) {
    this.cwd = real(cwd);
    this.readable = [this.cwd, ...readable.map(real)];
    this.hosts = hosts;
    this.access = access;
  }

  check(what) {
    if (what.kind === 'edit' || what.kind === 'read') {
      if (!what.path) return no('The request does not say which file it is about.');
      const file = real(path.resolve(this.cwd, what.path));
      if (what.kind === 'read') return this.readable.some((d) => inside(file, d)) ? yes : no(`${what.path} is outside of the project folder. Use the project files, or ask a teammate for what you need.`);
      if (this.access !== 'write') return no('This conversation is only for reading and talking. It cannot change files.');
      if (!inside(file, this.cwd)) return no(`${what.path} is outside of your workspace. You can only change files in ${this.cwd}.`);
      if (inside(file, path.join(this.cwd, '.git'))) return no('simul ai looks after Git itself. Just change the files, your work is saved for you.');
      return yes;
    }
    if (what.kind === 'command') return what.boxed ? yes : no('Commands only run inside the sandbox. Do it without leaving the sandbox.');
    if (what.kind === 'host') return this.hosts.some((h) => (h.startsWith('*.') ? what.host.endsWith(h.slice(1)) : what.host === h)) ? yes : no(`This project does not allow connections to ${what.host}.`);
    if (what.kind === 'tool') return what.server === 'simul' ? yes : no(`Tools of "${what.server}" are not part of this project.`);
    return no('simul ai does not know this kind of request, so it is refused.');
  }
}

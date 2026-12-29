// The copies of a project. simul ai keeps a Git repository of its own beside the project: one working copy for each
// agent, one for reviews, and one ("together") in which the finished parts meet. The folder of the user is only read,
// until the result is delivered into it. The repository has no remote, so nothing can be pushed anywhere.
//
// Agents write into these folders, so nothing in them is trusted: Git is always told exactly which repository to use,
// and hooks, filters and helper programs are switched off.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runProgram } from '../agents/find.mjs';
import { replaceFile } from '../files.mjs';

// Things that can be made again, and never belong into a project's history.
const NOISE = ['node_modules', '.simul', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.next', '.nuxt', '.turbo', '.parcel-cache', '.gradle', '.DS_Store', 'Thumbs.db', '*.swp', '.idea', '.vs', 'coverage/', '.nyc_output', 'target/debug', 'target/release'];
// Files with passwords and keys. Agents send what they read to their makers, so these stay out.
const PRIVATE = ['.env', '.env.*', '!.env.example', '!.env.sample', '!.env.template', '*.pem', '*.key', '*.p12', '*.pfx', '*.keystore', '*.jks', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*', '.netrc', '.npmrc', '.pypirc', '.git-credentials', 'credentials.json', 'service-account*.json', ...['json', 'yml', 'yaml', 'toml', 'ini', 'env', 'properties', 'txt', 'xml'].map((x) => `secrets.${x}`), '.keys.json', '*.kdbx'];
const KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-(?:ant-|proj-)?[\w-]{32,}|\bAIza[\w-]{35}|\bgh[pousr]_\w{36}|\bgithub_pat_\w{60,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[\w-]{20,}|\b[rs]k_live_\w{20,}/;
const BIGGEST = 20e6;
const NEXT = '.simul-new'; // a file on its way into the folder of the user
const inNoise = (p) => /(^|\/)(node_modules|\.simul|\.venv|venv|__pycache__)\//.test(p);

export class Repo {
  static async open({ dir, project, allow = [] }) {
    const r = new Repo();
    Object.assign(r, { dir, project, allow, base: path.join(dir, 'repo.git'), none: path.join(dir, 'none'), together: path.join(dir, 'work', 'together'), turn: Promise.resolve(), known: new Map(), unsaved: new Map() });
    await fs.mkdir(r.none, { recursive: true });
    if (!await fs.stat(path.join(r.base, 'HEAD')).catch(() => null)) {
      await r.git(['init', '-q', '--bare', '--initial-branch=main', r.base], { at: null }).catch((e) => { throw /ENOENT/.test(e.message) ? new Error('simul ai needs Git to give each agent its own copy of the project. Install it from https://git-scm.com/downloads (on a Mac: xcode-select --install).') : e; });
      await r.git(['config', 'core.bare', 'false']);
      await r.git(['symbolic-ref', 'HEAD', 'refs/heads/none']);
      await fs.mkdir(path.join(r.base, 'info'), { recursive: true });
    }
    await r.rules();
    // The computer went off in the middle of writing a result. Half of a result is worse than none.
    const half = await fs.readFile(r.open, 'utf8').then(JSON.parse).catch(() => null);
    if (half) await r.back(half);
    await fs.rm(r.open, { force: true });
    return r;
  }

  get open() { return path.join(this.dir, 'undo', 'open.json'); }

  // What stays out of the copies. In a file called .simulignore the user names more, written like a .gitignore. It can
  // only close, never open: the project may come from somebody else.
  async rules() {
    const own = !this.project ? [] : (await fs.readFile(path.join(this.project, '.simulignore'), 'utf8').catch(() => '')).split('\n').map((l) => l.trim()).filter((l) => l && !/^[#!]/.test(l));
    await fs.writeFile(path.join(this.base, 'info', 'exclude'), [...NOISE, ...PRIVATE, ...own].join('\n'));
    await fs.writeFile(path.join(this.dir, 'private'), PRIVATE.join('\n'));
    await fs.writeFile(path.join(this.dir, 'own'), own.join('\n'));
  }

  // at: { gitdir, work, index }. Always complete, so that a .git which an agent left in its folder is never read.
  // space: is asked first, and answers when there is room on the disk.
  async git(args, { at = { gitdir: this.base, work: this.none }, input = '', ok = [0], raw = false } = {}) {
    await this.space?.();
    const off = ['core.hooksPath', 'core.attributesFile', 'core.excludesFile'].flatMap((k) => ['-c', `${k}=${this.none}/none`]);
    const env = { PATH: process.env.PATH, HOME: this.none, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(this.none, 'none'), GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'simul ai', GIT_AUTHOR_EMAIL: 'simul@localhost', GIT_COMMITTER_NAME: 'simul ai', GIT_COMMITTER_EMAIL: 'simul@localhost',
      ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}), ...(at?.index ? { GIT_INDEX_FILE: at.index } : {}) };
    const where = at ? [`--git-dir=${at.gitdir}`, `--work-tree=${at.work}`] : [];
    const r = await runProgram('git', [...off, '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false', '-c', 'core.quotePath=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'protocol.allow=never', '-c', 'advice.detachedHead=false', ...where, ...args], { cwd: at?.work || this.none, env, input, raw, ms: 180000 });
    if (!ok.includes(r.code)) throw new Error(`git ${args[0]}: ${(r.err || r.out).trim().slice(0, 500)}`);
    return ok.length > 1 ? r : r.out;
  }

  // One change to the common copy at a time.
  alone(f) { const p = this.turn.then(f, f); this.turn = p.catch(() => {}); return p; }

  at(name) { return { gitdir: path.join(this.base, 'worktrees', name), work: path.join(this.dir, 'work', name) }; }
  rev(ref) { return this.git(['rev-parse', '--verify', '-q', `${ref}^{commit}`], { ok: [0, 1] }).then((r) => (r.code ? null : r.out.trim())); }
  lines(text) { return text.split('\0').filter(Boolean); }

  // ---- the folder of the user ----

  // Takes the folder as it is now, with everything the user changed and did not commit yet.
  snapshot(label = 'the project as it is') {
    return this.alone(async () => {
      const at = { gitdir: this.base, work: this.project, index: path.join(this.dir, 'index.project') };
      const last = await this.rev('refs/simul/folder');
      await this.rules();
      await fs.rm(at.index, { force: true });
      if (last) await this.git(['read-tree', last], { at });
      const left = await this.stage(at, last);
      const tree = (await this.git(['write-tree'], { at })).trim();
      if (last && tree === (await this.git(['rev-parse', `${last}^{tree}`])).trim()) return { commit: await this.rev('main'), files: [], left, new: false };
      const commit = (await this.git(['commit-tree', tree, ...(last ? ['-p', last] : []), '-m', label])).trim();
      const files = await this.changed(last || (await this.git(['hash-object', '-t', 'tree', '-w', '--stdin'])).trim(), commit);
      await this.git(['update-ref', 'refs/simul/folder', commit]);
      let conflicts = [];
      if (!await this.rev('main')) await this.git(['update-ref', 'refs/heads/main', commit]);
      else {
        // What the user changed by hand wins over the work of the agents.
        const at = this.at('together');
        await this.clean();
        const r = await this.git(['merge', '-q', '--no-ff', '-X', 'theirs', '-m', label, commit], { at, ok: [0, 1] });
        if (r.code) { conflicts = await this.unsolved(at); await this.git(['checkout', '--theirs', '--', '.'], { at, ok: [0, 1] }); await this.git(['add', '-A'], { at }); await this.git(['commit', '-q', '--no-verify', '-m', label], { at }); }
        await this.git(['update-ref', 'refs/heads/main', await this.head(at)]);
      }
      await this.clean();
      return { commit: await this.rev('main'), files, left, conflicts, new: true };
    });
  }

  // Puts everything into the index that belongs there, and says what was left out and why. give: the user can decide that
  // the agents get this one after all, by putting its name into allow.
  async stage(at, before) {
    const left = [], skip = [];
    for (;;) {
      try { await this.git(['add', '-A', '--', '.', ...skip.map((p) => `:(exclude,literal)${p}`)], { at }); break; } catch (e) {
        const empty = e.message.match(/'(.+?)\/?' does not have a commit checked out/)?.[1];
        if (!empty || skip.includes(empty)) throw e;
        skip.push(empty);
        left.push({ path: empty, why: 'It is a Git repository of its own.' });
      }
    }
    const drop = async (list) => { if (list.length) await this.git(['update-index', '--force-remove', '-z', '--stdin'], { at, input: `${list.join('\0')}\0` }); };
    const nested = this.lines(await this.git(['ls-files', '-s', '-z'], { at })).filter((l) => l.startsWith('160000')).map((l) => l.split('\t')[1]);
    for (const p of nested) left.push({ path: p, why: 'It is a Git repository of its own.' });
    await drop(nested);
    const mine = at.work === this.project, named = async (rules, ...more) => this.lines(await this.git(['ls-files', '-i', '-z', `--exclude-from=${path.join(this.dir, rules)}`, ...more], { at })).filter((p) => !inNoise(p));
    // What the project itself keeps out of Git is no news to an agent.
    const secret = await named('private', '-o'), known = mine || !secret.length ? [] : this.lines(await this.git(['ls-files', '-i', '-o', '-z', '--exclude-per-directory=.gitignore'], { at }));
    for (const p of secret) {
      if (this.allow.includes(p)) await this.git(['add', '-f', '--', p], { at }); else if (!known.includes(p)) left.push({ path: p, why: 'Files like this usually hold passwords or keys.', give: true });
    }
    if (!mine) return left;
    // What came in before it was on the list goes out again.
    const late = await named('own', '-c');
    await drop(late);
    for (const p of new Set([...late, ...await named('own', '-o', '--directory')])) left.push({ path: p, why: 'It is on your list .simulignore.' });
    const out = [];
    const list = before ? this.lines(await this.git(['diff', '--cached', '--name-only', '--diff-filter=d', '-z', before], { at })) : this.lines(await this.git(['ls-files', '-z'], { at }));
    for (const p of list) {
      if (this.allow.includes(p)) continue;
      const file = path.join(at.work, p), st = await fs.lstat(file).catch(() => null);
      if (!st?.isFile()) continue;
      if (st.size > BIGGEST) { out.push(p); left.push({ path: p, why: `It is larger than ${BIGGEST / 1e6} MB.`, give: true }); continue; }
      if (st.size < 2e6 && KEY.test(await fs.readFile(file, 'latin1'))) { out.push(p); left.push({ path: p, why: 'It seems to contain a secret key.', give: true }); }
    }
    await drop(out);
    return left;
  }

  // ---- the working copies ----

  async tree(name, start) {
    const { gitdir, work } = this.at(name);
    if (!await fs.stat(gitdir).catch(() => null)) await this.git(['worktree', 'add', '--lock', '-q', ...start.slice(0, -1), work, start.at(-1)]);
    else if (!await fs.stat(work).catch(() => null)) { await fs.mkdir(work, { recursive: true }); await this.link(name); await this.git(['reset', '-q', '--hard'], { at: this.at(name) }); }
    await this.link(name);
    return work;
  }

  // The small .git file with which the agent's own Git commands find the repository.
  async link(name) {
    const { gitdir, work } = this.at(name), file = path.join(work, '.git'), text = `gitdir: ${gitdir}\n`;
    if (await fs.readFile(file, 'utf8').catch(() => '') === text) return;
    await fs.rm(file, { recursive: true, force: true });
    await fs.writeFile(file, text);
  }

  async workspace(name) {
    const branch = `agent/${name}`;
    return this.alone(async () => this.tree(name, await this.rev(branch) ? [branch] : ['-b', branch, 'main']));
  }

  // A copy for looking, trying and testing at one exact version. Whatever happens there is thrown away.
  async desk(name, commit) {
    const id = `${name}-desk`;
    await this.alone(() => this.tree(id, ['--detach', commit]));
    await this.git(['checkout', '-q', '--detach', '-f', commit], { at: this.at(id) });
    // Also what the project itself ignores, like a data file that a test has written. Installed packages stay.
    await this.git(['clean', '-ffdqx', '-e', 'node_modules', '-e', '.venv', '-e', '.simul'], { at: this.at(id) });
    return this.at(id).work;
  }

  async unsolved(at) { return this.lines(await this.git(['diff', '--name-only', '--diff-filter=U', '--ignore-submodules=all', '-z'], { at })); }

  // Saves what an agent did. Agents do not commit themselves: their sandbox keeps them away from the repository.
  async save(name, message) {
    const at = this.at(name);
    await this.link(name);
    const marked = [];
    for (const p of await this.unsolved(at)) if (/^(<{7}|>{7}) /m.test(await fs.readFile(path.join(at.work, p), 'utf8').catch(() => ''))) marked.push(p);
    if (marked.length) throw Object.assign(new Error(`These files still have open conflicts: ${marked.join(', ')}`), { conflicts: marked });
    const left = await this.stage(at), head = await this.rev(`agent/${name}`);
    this.unsaved.set(name, left);
    const other = await fs.readFile(path.join(at.gitdir, 'MERGE_HEAD'), 'utf8').then((t) => t.trim(), () => '');
    const r = await this.git(['diff', '--cached', '--quiet', '--ignore-submodules=all'], { at, ok: [0, 1] });
    if (!r.code && !other) return null;
    await this.git(['commit', '-q', '--no-verify', '--allow-empty', '-m', message], { at });
    const commit = await this.rev(`agent/${name}`);
    return { commit, files: await this.changed(other || head, commit), left };
  }

  // Saves what is there before something else begins. A conflict that is only half solved cannot be saved: the copy goes
  // back to how it was before the two sides met.
  async settle(name, message) {
    try { return await this.save(name, message); } catch (e) {
      if (!e.conflicts) throw e;
      await this.git(['merge', '--abort'], { at: this.at(name), ok: [0, 1, 128] });
      return null;
    }
  }

  // The state of a copy at this moment as a version of its own, while its owner goes on working. from: the version that
  // it continues, or null for one without a past.
  async peek(name, from = `agent/${name}`) {
    const at = { ...this.at(name), index: path.join(this.dir, `index.${name}.${this.looks = (this.looks || 0) + 1}`) };
    try {
      await fs.copyFile(path.join(at.gitdir, 'index'), at.index);
      await this.stage(at);
      const tree = (await this.git(['write-tree'], { at })).trim(), commit = (await this.git(['commit-tree', tree, ...(from ? ['-p', from] : []), '-m', 'work in progress'])).trim();
      if (!from) await fs.rename(at.index, this.far(name));
      return commit;
    } finally { await fs.rm(at.index, { force: true }); }
  }

  // ---- the copy of an agent that works on another computer ----
  // Git itself carries the files: only what changed travels, and every file is checked by its fingerprint.

  far(name) { return path.join(this.dir, `index.${name}.far`); }
  still(name) { return this.peek(name, null); }

  // Everything of a version that the other computer does not have yet. known: versions that both have. Their files are
  // named too, because these versions have no past in common, and then Git only leaves out what it is told to.
  async pack(commit, known = []) { return this.git(['pack-objects', '--revs', '--thin', '--stdout', '-q'], { input: `${[commit, ...known.flatMap((k) => (k ? [`^${k}`, `^${k}^{tree}`] : []))].join('\n')}\n`, raw: true }); }

  // Takes it in. Strict: broken files, and names that could lead out of the folder, are refused.
  async unpack(data) { await this.git(data.length < 2e6 ? ['unpack-objects', '-q', '--strict'] : ['index-pack', '--stdin', '--fix-thin', '--strict'], { input: data, raw: true }); }
  async has(commit) { return /^[0-9a-f]{40,64}$/.test(commit) && !(await this.git(['cat-file', '-e', `${commit}^{tree}`], { ok: [0, 1, 128] })).code; }

  // On the other computer: the folder of a copy whose files are still on their way. A program can start there already.
  async room(name) {
    const { gitdir, work } = this.at(name), there = await fs.stat(gitdir).catch(() => null);
    const start = there ? 'HEAD' : (await this.git(['commit-tree', (await this.git(['hash-object', '-t', 'tree', '-w', '--stdin'])).trim(), '-m', 'empty'])).trim();
    return this.alone(() => this.tree(name, ['--detach', start])).then(() => work);
  }

  // On the other computer: a folder that shows exactly this version. What the project ignores, like installed packages,
  // stays there, unless everything should be fresh.
  async mirror(name, commit, { fresh = false } = {}) {
    const at = this.at(name);
    await this.alone(() => this.tree(name, ['--detach', commit]));
    await this.git(['checkout', '-q', '--detach', '-f', commit], { at });
    await this.git(['clean', '-ffdq', ...(fresh ? ['-x', '-e', 'node_modules', '-e', '.venv', '-e', '.simul'] : [])], { at });
    return at.work;
  }

  // On the main computer: the files of a copy become those of this version. What Git knows about the copy stays, like a
  // conflict that is still open.
  async follow(name, commit) { await this.git(['read-tree', '--reset', '-u', commit], { at: { ...this.at(name), index: this.far(name) } }); }

  async behind(name) { return (await this.git(['rev-list', '--count', `agent/${name}..main`])).trim() !== '0'; }
  async ahead(name) { return (await this.git(['rev-list', '--count', `main..agent/${name}`])).trim() !== '0'; }

  // Brings the finished work of the others into the copy of an agent. In a conflict both versions stand in the file.
  // saved: the copy was saved just now, so it is not looked through again.
  async update(name, { saved = false } = {}) {
    const at = this.at(name), head = await this.rev(`agent/${name}`);
    if (!saved) await this.save(name, 'work in progress');
    const main = await this.rev('main');
    const r = await this.git(['merge', '-q', '-m', 'with the finished work of the others', main], { at, ok: [0, 1, 2] });
    if (r.code) {
      const conflicts = await this.unsolved(at);
      // Something that still ran in the background wrote a file in between.
      if (!conflicts.length && saved) return this.update(name);
      if (!conflicts.length) throw new Error(`git merge: ${(r.err || r.out).trim().slice(0, 300)}`);
      return { ok: false, conflicts, files: [] };
    }
    return { ok: true, conflicts: [], files: (await this.changed(head, `agent/${name}`)).map((f) => f.path) };
  }

  // Lets a working copy show one line of work and nothing else: a fresh start, or a task that somebody began before.
  // Files that were never saved are kept under a name of their own, so nothing is lost.
  async begin(name, commit = 'main') {
    await this.workspace(name);
    const at = this.at(name), branch = `agent/${name}`, to = await this.rev(commit);
    if (!to) throw new Error(`There is no version ${commit}.`);
    const left = await this.settle(name, 'was never saved');
    if (left) await this.git(['update-ref', `refs/simul/left/${name}-${Date.now()}`, left.commit]);
    if (await this.rev(branch) === to) return;
    await this.git(['reset', '-q', '--hard', to], { at });
    await this.git(['clean', '-ffdq'], { at });
  }

  async contains(ref, commit) { return !(await this.git(['merge-base', '--is-ancestor', commit, ref], { ok: [0, 1] })).code; }
  async common(a, b) { return (await this.git(['merge-base', a, b])).trim(); }
  async content(ref) { return (await this.git(['rev-parse', `${ref}^{tree}`])).trim(); }

  // An agent starts again from the common copy, for example after a step was taken back.
  async reset(name) { const at = this.at(name); await this.link(name); await this.git(['merge', '--abort'], { at, ok: [0, 1, 128] }); await this.git(['reset', '-q', '--hard', 'main'], { at }); await this.git(['clean', '-ffdq'], { at }); }

  // ---- the common copy ----

  // Its folder shows an exact version and is not on "main" itself, so a combination can be made and tested there first.
  async clean() {
    const at = this.at('together');
    await this.tree('together', ['--detach', 'main']);
    await this.git(['merge', '--abort'], { at, ok: [0, 1, 128] });
    await this.git(['checkout', '-q', '--detach', '-f', 'main'], { at });
    await this.git(['clean', '-ffdq'], { at });
  }

  // Puts the saved work of an agent together with the rest. With a conflict nothing changes. test: gets the result
  // before anybody else can see it, and only what it approves of becomes the common version.
  async merge(name, label, commit = `agent/${name}`, test = null) {
    const m = await this.alone(async () => {
      const at = this.at('together');
      await this.clean();
      const before = await this.rev('main');
      const r = await this.git(['merge', '-q', '--no-ff', '-m', label, commit], { at, ok: [0, 1, 2] });
      if (r.code) {
        const conflicts = await this.unsolved(at);
        await this.clean();
        return { ok: false, conflicts, commit: before, files: [] };
      }
      const to = await this.head(at);
      return { ok: true, conflicts: [], commit: to, before, files: await this.changed(before, to) };
    });
    if (!m.ok) return m;
    const good = !test || await test(m);
    return this.alone(async () => {
      if (good) await this.git(['update-ref', 'refs/heads/main', m.commit, m.before]);
      await this.clean();
      return good ? m : { ...m, ok: false };
    });
  }

  // A version that has to stay, although no line of work leads to it.
  async pin(name, commit) { await this.git(['update-ref', `refs/simul/${name}`, commit]); }

  // Puts several versions on top of the common one, in a folder of its own ("trial") and without changing any of them.
  // It is only for trying out, so a file that two of them made in different ways does not stop it: the first one stays
  // in, and both are named. Gives { commit, dir, joined, clashes: [{ id, path, kept }], files }.
  blend(list) {
    return this.alone(async () => {
      const at = this.at('trial'), clashes = [], joined = [], from = new Map();
      await this.tree('trial', ['--detach', 'main']);
      await this.git(['merge', '--abort'], { at, ok: [0, 1, 128] });
      await this.git(['checkout', '-q', '--detach', '-f', 'main'], { at });
      await this.git(['clean', '-ffdq'], { at });
      const main = await this.rev('main');
      for (const { id, commit, label } of list) {
        const r = await this.git(['merge', '-q', '--no-ff', '-m', label, commit], { at, ok: [0, 1, 2] });
        if (r.code) {
          const both = await this.unsolved(at);
          if (!both.length) { await this.git(['merge', '--abort'], { at, ok: [0, 1, 128] }); clashes.push({ id, path: '', kept: '', why: (r.err || r.out).trim().slice(0, 300) }); continue; }
          for (const p of both) {
            clashes.push({ id, path: p, kept: from.get(p) || 'the common version' });
            if ((await this.git(['checkout', '--ours', '--', p], { at, ok: [0, 1] })).code) await this.git(['rm', '-q', '--cached', '--ignore-unmatch', '--', p], { at }); else await this.git(['add', '-f', '--', p], { at });
          }
          await this.git(['commit', '-q', '--no-verify', '--allow-empty', '-m', label], { at });
        }
        joined.push(id);
        for (const f of await this.changed(await this.common('main', commit), commit)) if (!from.has(f.path)) from.set(f.path, id);
      }
      const commit = await this.head(at);
      return { commit, dir: at.work, joined, clashes, files: (await this.changed(main, commit)).map((f) => f.path) };
    });
  }

  async head(at) { return (await this.git(['rev-parse', 'HEAD'], { at })).trim(); }

  async checkpoint(label) {
    const n = (await this.git(['for-each-ref', '--format=%(refname)', 'refs/simul/checkpoint'])).split('\n').filter(Boolean).length + 1;
    const commit = await this.rev('main');
    await this.git(['update-ref', `refs/simul/checkpoint/${n}`, commit]);
    return { id: n, commit, label };
  }

  rollback(id) {
    return this.alone(async () => {
      const commit = await this.rev(/^\d+$/.test(id) ? `refs/simul/checkpoint/${id}` : id);
      if (!commit) throw new Error(`There is no checkpoint ${id}.`);
      const saved = await this.checkpoint('before going back');
      await this.git(['update-ref', 'refs/heads/main', commit]);
      await this.clean();
      return { commit, saved };
    });
  }

  // ---- looking ----

  async files(ref = 'main') { return this.lines(await this.git(['ls-tree', '-r', '-z', '--name-only', ref])); }

  // The exact version of each file, as the fingerprint of its content.
  async versions(ref, paths) {
    const all = Object.fromEntries(this.lines(await this.git(['ls-tree', '-r', '-z', ref])).map((l) => { const [head, p] = l.split('\t'); return [p, head.split(' ')[2].slice(0, 12)]; }));
    return paths ? Object.fromEntries(paths.map((p) => [p, all[p] || 'deleted'])) : all;
  }

  // Files that one agent got from another, to try things with. They lie outside of all workspaces, so they never become a
  // part of the work of somebody else, and only simul ai writes there.
  get copies() { return path.join(this.dir, 'copies'); }
  async lend(from, p, text) {
    const file = path.join(this.copies, from, p);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    return file;
  }

  async read(ref, p) { const r = await this.git(['cat-file', 'blob', `${ref}:${p}`], { ok: [0, 128] }); return r.code ? null : r.out; }
  async diff(a, b, { paths = [], lines = 3 } = {}) { return this.git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', `-U${lines}`, a, b, '--', ...paths]); }

  async changed(a, b) {
    const same = ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '-z'];
    const status = this.lines(await this.git([...same, '--name-status', a, b])), out = [];
    const size = new Map(this.lines(await this.git([...same, '--numstat', a, b])).map((l) => { const [add, del, p] = l.split('\t'); return [p, [add, del]]; }));
    for (let i = 0; i < status.length; i += 2) { const p = status[i + 1], [add, del] = size.get(p) || [0, 0]; out.push({ path: p, status: { A: 'new', D: 'deleted' }[status[i]] || 'changed', add: +add || 0, del: +del || 0 }); }
    return out;
  }

  // ---- giving the result to the user ----

  // No part of the way to a file may be a link, because a link could lead out of the folder. gone: files that are taken
  // away, so that a folder can be in their place.
  async place(p, gone = new Set()) {
    const parts = p.split('/');
    if (parts.some((x) => !x || x === '.' || x === '..' || x.toLowerCase() === '.git')) return null;
    for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'), st = !gone.has(d) && await fs.lstat(path.join(this.project, d)).catch(() => null); if (st && !st.isDirectory()) return null; }
    return path.join(this.project, ...parts);
  }

  // What is in a place of the user's folder right now, with the fingerprint of its content.
  async there(file, keep = false) {
    const st = await fs.lstat(file).catch(() => null), link = !!st?.isSymbolicLink();
    if (!st || (!link && !st.isFile())) return { st };
    const hash = await this.git(['hash-object', ...(keep ? ['-w'] : []), ...(link ? ['--stdin'] : ['--no-filters', file])], link ? { input: await fs.readlink(file) } : {});
    return { st, link, hash: hash.trim(), mode: st.mode & 0o777 };
  }

  // Writes the result into the folder of the user, completely or not at all.
  async deliver() {
    return this.alone(async () => {
      const before = await this.rev('refs/simul/folder'), to = await this.rev('main'), id = Date.now();
      const entry = async (ref) => new Map(this.lines(await this.git(['ls-tree', '-r', '-z', ref])).map((l) => { const [head, p] = l.split('\t'), [mode, , hash] = head.split(' '); return [p, { mode, hash }]; }));
      const old = await entry(before), next = await entry(to), done = [], conflicts = [], left = [], made = new Set();
      const paths = [...new Set([...old.keys(), ...next.keys()])].filter((p) => old.get(p)?.hash !== next.get(p)?.hash || old.get(p)?.mode !== next.get(p)?.mode), gone = new Set();
      // First it is only decided what has to change. Nothing is touched yet.
      for (const p of paths) {
        const file = await this.place(p, gone), was = old.get(p), now = next.get(p);
        if (!file) { left.push({ path: p, why: 'The way to it leads through a link or a hidden place.' }); continue; }
        const { st, link, hash: mine = null, mode } = await this.there(file, true);
        if (st && !st.isFile() && !(link && was?.mode === '120000')) { left.push({ path: p, why: 'Something else is in this place.' }); continue; }
        let hash = now?.hash || null;
        if (mine === hash) { done.push({ path: p, same: true, now }); continue; }
        if (now?.mode === '120000') {
          const to = await this.git(['cat-file', 'blob', hash]), rel = path.relative(this.project, path.resolve(path.dirname(file), to));
          if (path.isAbsolute(to) || rel.startsWith('..')) { left.push({ path: p, why: 'It is a link to a place outside of the project.' }); continue; }
        }
        if (mine !== (was?.hash || null)) {
          // The user changed this file too. Both changes are kept when they are in different lines.
          hash = mine && was && now ? await this.join(mine, was.hash, now.hash) : null;
          if (!hash) { conflicts.push(p); continue; }
        }
        if (!hash) gone.add(p);
        else for (let d = path.dirname(p); d !== '.' && !made.has(d) && (gone.has(d) || !await fs.lstat(path.join(this.project, d)).catch(() => null)); d = path.dirname(d)) made.add(d);
        done.push({ path: p, before: mine && { hash: mine, mode, link }, after: hash, now });
      }
      // Then it is written down how to take it back, and only then the files are written. Whatever goes wrong in the
      // middle, a program without rights or a computer that goes off, the folder becomes what it was.
      const written = done.filter((d) => !d.same), note = { before, files: written, made: [...made] };
      await fs.mkdir(path.dirname(this.open), { recursive: true });
      await replaceFile(this.open, JSON.stringify(note));
      try {
        for (const d of written) {
          const file = path.join(this.project, ...d.path.split('/'));
          if (!d.after) { await fs.rm(file, { force: true }); continue; }
          await fs.mkdir(path.dirname(file), { recursive: true });
          await this.put(file, { hash: d.after, mode: d.now.mode === '100755' ? 0o755 : 0o644, link: d.now.mode === '120000' });
        }
        // From now on, what was delivered counts as the state of the user's folder.
        const at = { gitdir: this.base, work: this.none, index: path.join(this.dir, 'index.deliver') };
        await fs.rm(at.index, { force: true });
        await this.git(['read-tree', before], { at });
        for (const d of done) await this.git(d.now ? ['update-index', '--add', '--cacheinfo', `${d.now.mode},${d.now.hash},${d.path}`] : ['update-index', '--force-remove', '--', d.path], { at });
        const commit = (await this.git(['commit-tree', (await this.git(['write-tree'], { at })).trim(), '-p', before, '-m', 'delivered'])).trim();
        await this.git(['update-ref', 'refs/simul/folder', commit]);
        await fs.rename(this.open, path.join(path.dirname(this.open), `${id}.json`));
      } catch (e) {
        await this.back(note);
        await fs.rm(this.open, { force: true });
        throw e;
      }
      return { id, files: written.map((d) => d.path), conflicts, left };
    });
  }

  // Puts two changes of the same file together. Gives nothing when they touch the same lines.
  async join(mine, base, theirs) {
    const dir = await fs.mkdtemp(path.join(this.dir, 'join-'));
    try {
      const [a, b, c] = ['mine', 'base', 'theirs'].map((n) => path.join(dir, n));
      await Promise.all([this.write(mine, a), this.write(base, b), this.write(theirs, c)]);
      const r = await this.git(['merge-file', '-q', a, b, c], { ok: [0, ...Array.from({ length: 255 }, (_, i) => i + 1)] });
      return r.code ? null : (await this.git(['hash-object', '-w', '--no-filters', a])).trim();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }

  // Lets Git itself write the file, so that pictures and other data stay exactly as they are.
  async write(hash, file, mode = 0o644) {
    const dir = await fs.mkdtemp(path.join(this.dir, 'out-')), at = { gitdir: this.base, work: dir, index: path.join(dir, 'index') };
    try {
      await this.git(['update-index', '--add', '--cacheinfo', `100644,${hash},f`], { at });
      await this.git(['checkout-index', '-f', '--', 'f'], { at });
      await fs.copyFile(path.join(dir, 'f'), file);
      await fs.chmod(file, mode);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }

  // Puts a file into the folder of the user. It is made beside its place and moved there in one step, so nobody ever
  // finds half of it.
  async put(file, { hash, mode, link }) {
    const next = file + NEXT;
    await fs.rm(next, { force: true });
    try {
      if (link) await fs.symlink(await this.git(['cat-file', 'blob', hash]), next); else await this.write(hash, next, mode);
      await fs.rename(next, file);
    } catch (e) { await fs.rm(next, { force: true }).catch(() => {}); throw e; }
  }

  // Takes a result back. Files that the user changed since then stay as they are.
  undo(id) { return this.alone(async () => ({ kept: await this.back(JSON.parse(await fs.readFile(path.join(this.dir, 'undo', `${Number(id)}.json`), 'utf8'))) })); }

  // First what was new goes away, then the folders that came with it, and then everything is there again as before.
  async back({ before, files, made = [] }) {
    const kept = [];
    const each = async (list, f) => {
      for (const d of list) {
        const file = await this.place(d.path);
        if (!file) { kept.push(d.path); continue; }
        await fs.rm(file + NEXT, { force: true });
        const { st, hash = null } = await this.there(file);
        if (hash === (d.before?.hash || null) && (hash || !st)) continue;
        if (hash !== d.after || (st && !hash)) kept.push(d.path); else await f(file, d);
      }
    };
    await each(files.filter((d) => !d.before), (file) => fs.rm(file, { force: true }));
    // rmdir only takes a folder away when nothing is in it.
    for (const d of made.sort((a, b) => b.length - a.length)) if (await this.place(`${d}/x`)) await fs.rmdir(path.join(this.project, d)).catch(() => {});
    await each(files.filter((d) => d.before), async (file, d) => { await fs.mkdir(path.dirname(file), { recursive: true }); await this.put(file, d.before); });
    await this.git(['update-ref', 'refs/simul/folder', before]);
    return kept;
  }
}

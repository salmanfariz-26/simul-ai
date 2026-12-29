// This computer lends its agents to another computer of the same person. Somebody has to bring an invitation from
// there, and can take the permission back at any time. The programs run here as always: locked into a folder of their
// own, with the sign-in of this computer, which never leaves it. When the connection breaks, they stop.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { platform } from 'node:os';
import path from 'node:path';
import { REGISTRIES, secrets } from '../agents/guard.mjs';
import { VERSION } from '../agents/session.mjs';
import { replaceFile } from '../files.mjs';
import { Repo } from '../team/repo.mjs';
import { computerName } from './computers.mjs';
import { Pieces, sendBytes, words } from './far.mjs';
import { readInvitation } from './invite.mjs';
import { dial } from './line.mjs';

const OLD = 7 * 24 * 3600e3; // copies of projects that nobody used for so long are removed
const PROJECT = /^[a-z0-9][a-z0-9-]{0,80}$/, NAME = /^[a-z0-9][a-z0-9-]{0,120}$/;
const later = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });

export class Helper extends EventEmitter {
  // crew: the agents of this computer: { look(), agent(id), models(id), paid(id) }. home, simulHome: what they never read.
  static async open({ state, lent, crew, home, simulHome, name = computerName(), system = platform(), pace, waits = [1e3, 2e3, 5e3, 10e3, 30e3] }) {
    const h = new Helper();
    Object.assign(h, { file: path.join(state, 'helps.json'), lent, crew, home, simulHome, name, system, pace, waits, main: null, line: null, trouble: '', open: new Map(), repos: new Map(), pieces: new Pieces(), stopped: null });
    h.main = await fs.readFile(h.file, 'utf8').then((t) => { const m = JSON.parse(t); return { ...m, key: Buffer.from(m.key, 'hex') }; }).catch(() => null);
    for (const d of await fs.readdir(lent).catch(() => [])) { const st = await fs.stat(path.join(lent, d)).catch(() => null); if (st && Date.now() - st.mtimeMs > OLD) await fs.rm(path.join(lent, d), { recursive: true, force: true }); }
    if (h.main) h.connect();
    return h;
  }

  status() { return { main: this.main?.name || '', connected: !!this.line && !this.line.closed, trouble: this.trouble, working: [...this.open.values()].filter((s) => s.session.busy).map((s) => ({ agent: s.agent, project: s.project })) }; }

  async save() { if (!this.main) return fs.rm(this.file, { force: true }); await replaceFile(this.file, JSON.stringify({ ...this.main, key: this.main.key.toString('hex') }), 0o600); }

  // The invitation opens the line once. What comes back is the lasting key of this computer.
  async join(text) {
    const i = readInvitation(text), line = await dial({ ...i, pace: this.pace }).catch((e) => {
      if (e.kind === 'refused') throw new Error('This invitation is not valid any more. Make a new one on the other computer.');
      // A Mac asks its user first, and the connection fails while that question is still on the screen.
      const mac = this.system === 'darwin' ? ' If your Mac asked whether simul ai may find devices on your local network, allow it and try again. The place for it is System Settings, Privacy & Security, Local Network.' : '';
      throw new Error(`${e.message} simul ai has to run there, and both computers have to be in the same network.${mac}`);
    });
    let r;
    try { r = await line.request('join', { name: this.name }, 20e3); } finally { line.close(); }
    if (!/^computer-[0-9a-f]{10,}$/.test(r.id) || !/^[0-9a-f]{64}$/.test(r.key)) throw new Error('The other computer gave no key.');
    await this.leave();
    this.main = { id: r.id, key: Buffer.from(r.key, 'hex'), name: words(r.name, 40) || 'the other computer', port: i.port, addresses: [line.host, ...i.addresses.filter((a) => a !== line.host)] };
    await this.save();
    this.connect();
  }

  async leave() {
    this.main = null;
    this.stopped?.abort();
    this.line?.close();
    await this.going;
    await this.save();
    await fs.rm(this.lent, { recursive: true, force: true });
    this.trouble = '';
    this.emit('change');
  }

  // Keeps the line open, and opens it again when it breaks.
  connect() {
    const { signal } = this.stopped = new AbortController();
    this.going = (async () => {
      for (let n = 0; this.main && !signal.aborted;) {
        try {
          const line = await dial({ ...this.main, identity: this.main.id, pace: this.pace });
          if (signal.aborted) { line.close(); break; }
          n = 0;
          this.trouble = '';
          await this.serve(line);
        } catch (e) { this.trouble = e.kind === 'refused' ? `${this.main?.name} does not know this computer any more. It needs a new invitation from there.` : e.message.replace('The other computer', this.main?.name); }
        this.emit('change');
        if (!signal.aborted) await later(this.waits[Math.min(n++, this.waits.length - 1)], signal);
      }
    })();
  }

  async serve(line) {
    this.line = line;
    line.answer = (method, p) => (Object.hasOwn(this.can, method) ? this.can[method](p, line) : Promise.reject(new Error(`There is no "${words(method, 30)}".`)));
    line.on('note', (method, p) => { if (method === 'close') this.end(p.s); else if (method === 'forget') this.forget(p.project).catch(() => {}); });
    this.emit('change');
    await new Promise((r) => { if (line.closed) r(); else line.once('end', r); });
    this.line = null;
    await Promise.all([...this.open.keys()].map((s) => this.end(s)));
  }

  // Tells the main computer who can work here now.
  async news(agents) { if (this.line && !this.line.closed) this.line.tell('agents', await this.about(agents)); }
  async about(agents) {
    agents ||= await this.crew.look();
    return { version: VERSION, platform: platform(), agents: agents.filter((a) => a.use !== false && a.state !== 'missing').map(({ id, title, maker, state, hint, version, plan, pays, until, usage }) => ({ id, title, maker, state, hint, version, plan, pays, until, usage, capabilities: this.crew.agent(id)?.getCapabilities() })) };
  }

  agent(id) { const a = this.crew.agent(id); if (!a) throw Object.assign(new Error(`This agent is not ready on ${this.name}.`), { kind: 'gone' }); return a; }
  at(s) { const x = this.open.get(s); if (!x) throw Object.assign(new Error('This conversation is over.'), { kind: 'gone' }); return x; }
  async end(s) { const x = this.open.get(s); this.open.delete(s); await x?.session.closeSession().catch(() => {}); this.emit('change'); }

  repo(project) {
    if (!PROJECT.test(project || '')) throw new Error('This is not the name of a project.');
    if (!this.repos.has(project)) this.repos.set(project, Repo.open({ dir: path.join(this.lent, project) }));
    return this.repos.get(project);
  }

  async forget(project) {
    const repo = await this.repo(project);
    await Promise.all([...this.open].filter(([, x]) => x.project === project).map(([s]) => this.end(s)));
    this.repos.delete(project);
    await fs.rm(repo.dir, { recursive: true, force: true });
  }

  // What the main computer can ask for, and nothing else. Which folder, which sign-in, which addresses and what stays
  // secret is decided here, not there.
  can = {
    hello: async (p) => {
      Object.assign(this.main, { name: words(p.name, 40) || this.main.name, port: p.port > 0 ? Number(p.port) : this.main.port, addresses: [...new Set([this.line.host, ...[].concat(p.addresses || []).slice(0, 6).map((a) => words(a, 100)).filter((a) => /^[\w:][\w.:%-]*$/.test(a))])] });
      await this.save();
      return this.about();
    },
    usage: async ({ agent }) => ({ usage: await this.agent(agent).getUsage() }),
    models: async ({ agent }) => { this.agent(agent); return { models: await this.crew.models(agent) }; },
    test: async ({ agent, talk }) => { this.agent(agent); return this.crew.test(agent, { talk: !!talk }); },

    open: async ({ agent, id, project, name, token, access, brief, web, model, effort }, line) => {
      const a = this.agent(agent), repo = await this.repo(project), s = randomBytes(12).toString('hex');
      if (!NAME.test(name || '')) throw new Error('This is not the name of a copy.');
      if (model && !/^[\w.:/[\]-]{1,100}$/.test(model)) throw new Error('This is not the name of a model.');
      const work = await repo.room(name), has = (await repo.git(['for-each-ref', '--format=%(objectname)', 'refs/simul/both'])).split('\n').filter(Boolean);
      const url = await this.door(), options = { cwd: work, access: access === 'read' ? 'read' : 'write', brief: words(brief, 5e4), tools: token ? { url, token: words(token, 200) } : undefined, hosts: REGISTRIES, secrets: secrets(this.home, this.simulHome), web: !!web, model: words(model, 100), effort: words(effort, 40), paid: this.crew.paid(agent) };
      const session = id ? await a.resumeSession(words(id, 300), options) : await a.createSession(options);
      if (line.closed) { await session.closeSession(); throw new Error('The connection broke.'); }
      session.on('event', (event) => line.tell('event', { s, event }));
      // When the connection broke in the middle of a turn, files may lie here that the main computer never got.
      const file = path.join(this.lent, project, `${name}.task`), last = /-desk$/.test(name) ? '' : await repo.rev(`refs/simul/both/${name}`) || '', left = !!last && await repo.content(await repo.still(name)) !== await repo.content(last);
      this.open.set(s, { session, agent, project, name, repo, token, last, left, file, task: await fs.readFile(file, 'utf8').catch(() => '') });
      this.emit('change');
      return { s, id: session.id, model: session.model, told: session.told, notes: session.notes, has, ...(left ? { left: { commit: last, task: this.open.get(s).task } } : {}) };
    },

    pack: async (p) => { const { repo } = this.at(p.s), all = this.pieces.add(p.s, p); if (all) await repo.unpack(all); },
    put: async ({ s, commit, fresh, task }) => {
      const x = this.at(s);
      if (!await x.repo.has(commit)) throw new Error('The files did not arrive.');
      const kept = x.left ? await this.aside(x, commit) : [];
      await x.repo.mirror(x.name, commit, { fresh: !!fresh });
      await this.both(x, commit);
      const now = words(task, 100);
      if (now !== x.task) { x.task = now; await fs.writeFile(x.file, now, { mode: 0o600 }); }
      return { kept };
    },
    // What changed since the last time. Nothing travels when nothing changed.
    take: async ({ s }, line) => {
      const x = this.at(s), commit = await x.repo.still(x.name);
      if (await x.repo.content(commit) === await x.repo.content(x.last)) return {};
      await sendBytes(line, { s }, await x.repo.pack(commit, [x.last]));
      await this.both(x, commit);
      return { commit };
    },
    turn: async ({ s, text }) => {
      const x = this.at(s), done = x.session.executeTask(words(text, 2e6));
      this.emit('change');
      try { return await done; } finally { this.emit('change'); }
    },
    steer: async ({ s, text }) => ({ heard: await this.at(s).session.sendMessage(words(text, 2e5)) }),
    cancel: async ({ s }) => { await this.at(s).session.cancelTask(); },
  };

  // The main computer went on without what lies here, so it is replaced now. It is kept as a version of its own. Gives
  // the files in which it is different.
  async aside(x, commit) {
    const { repo, name } = x, old = await repo.still(name);
    if (await repo.content(old) === await repo.content(commit)) return [];
    const files = await repo.changed(x.last, old);
    await repo.git(['update-ref', `refs/simul/left/${name}-${Date.now()}`, old]);
    return files.map((f) => f.path).slice(0, 50);
  }

  // Both computers have this version now. Git keeps it under the name of the copy.
  async both(x, commit) { x.left = false; x.last = commit; await x.repo.git(['update-ref', `refs/simul/both/${x.name}`, commit]); }

  // The programs reach the tools of the team at an address of this computer. From here it goes through the line.
  door() {
    this.tools ||= new Promise((ok, no) => {
      const server = this.server = http.createServer(async (req, res) => {
        const send = (status, body) => { res.writeHead(status, body ? { 'content-type': 'application/json' } : {}); res.end(body || undefined); };
        const given = Buffer.from((req.headers.authorization || '').replace(/^Bearer /, ''));
        const s = [...this.open].find(([, x]) => x.token && given.length === x.token.length && timingSafeEqual(given, Buffer.from(x.token)))?.[0];
        if (!s) return send(401, '{"error":"unknown conversation"}');
        if (req.method !== 'POST') return send(req.method === 'DELETE' ? 200 : 405, '{}');
        let body = '';
        for await (const c of req) { body += c; if (body.length > 4e6) return send(413, '{"error":"too long"}'); }
        try { const r = await this.line.request('tool', { s, body }); send(Number(r.status) || 500, r.body === undefined ? '' : JSON.stringify(r.body)); } catch { send(503, '{"error":"The main computer is not connected."}'); }
      });
      server.once('error', no);
      server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}/mcp`));
    });
    return this.tools;
  }

  async close() {
    this.stopped?.abort();
    this.line?.close();
    await this.going;
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

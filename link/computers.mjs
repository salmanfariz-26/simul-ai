// The other computers of the user that help this one. Nothing here looks for computers: a computer only comes in with an
// invitation that somebody carried over, and it stays out again when it is removed. The door is only open while there
// is an invitation, or a computer that was let in.
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import path from 'node:path';
import { AgentError, VERSION } from '../agents/session.mjs';
import { replaceFile } from '../files.mjs';
import { FarAgent, Pieces, usageOf, words } from './far.mjs';
import { invitation } from './invite.mjs';
import { listen, near } from './line.mjs';

export const PORT = 4872;
const OPEN = 10 * 60e3; // how long an invitation can be used
const STATES = ['ready', 'key', 'broken', 'old', 'signin', 'unknown', 'paid', 'limit', 'nobox'];
const slugOf = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'computer';
// The name goes into the texts for the agents. A Mac is usually called after its owner, and that is nobody's business.
export function computerName(host = hostname()) {
  const name = host.replace(/\.(local|lan|home|fritz\.box)$/i, '').replace(/[-_]+/g, ' ').trim();
  return name.match(/\b(MacBook( (Pro|Air))?|Mac (mini|Studio|Pro)|iMac( Pro)?)\b/i)?.[0] || name || 'My computer';
}

// How others in the own network reach this computer: its addresses, and the name that Macs and many others announce.
export function addresses() {
  const own = Object.values(networkInterfaces()).flat().filter((x) => x && !x.internal && x.family === 'IPv4' && near(x.address)).map((x) => x.address), name = hostname();
  return [...own.sort((a, b) => /^192\.168\./.test(b) - /^192\.168\./.test(a)).slice(0, 4), ...(/^[\w-]+(\.local)?$/.test(name) ? [`${name.replace(/\.local$/, '')}.local`] : [])];
}

class Computer {
  constructor({ id, name, slug, key, since, seen = 0, agents = [] }) { Object.assign(this, { id, name, slug, key, since, line: null, seen, agents, sessions: new Map(), pieces: new Pieces(), shared: new Map() }); }

  get connected() { return !!this.line && !this.line.closed; }
  away() { return new AgentError('offline', `${this.name} is not connected.`); }
  async ask(method, params, ms) { if (!this.connected) throw this.away(); return this.line.request(method, params, ms); }
  // The versions of a project that both computers have, so that they do not travel again.
  both(project) { if (!this.shared.has(project)) this.shared.set(project, new Set()); return this.shared.get(project); }
}

export class Computers extends EventEmitter {
  // tools: where the agents reach each other. The programs of the other computer get there through the line.
  static async open({ state, tools, name = computerName(), port = PORT, pace, where = addresses }) {
    const c = new Computers();
    Object.assign(c, { file: path.join(state, 'computers.json'), tools, name, port, pace, where, all: new Map(), invited: null, door: null });
    const saved = await fs.readFile(c.file, 'utf8').then(JSON.parse).catch(() => ({}));
    if (saved.port) c.port = saved.port;
    for (const x of saved.computers || []) c.all.set(x.id, new Computer({ ...x, key: Buffer.from(x.key, 'hex') }));
    return c;
  }

  // Who works there is kept too, so that a project knows its agents before that computer is connected again.
  save() { return this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(() => replaceFile(this.file, JSON.stringify({ port: this.port, computers: [...this.all.values()].map(({ id, name, slug, key, since, seen, agents }) => ({ id, name, slug, key: key.toString('hex'), since, seen, agents: agents.map((a) => ({ id: a.id, title: a.title, maker: a.maker })) })) }), 0o600)); }

  // Opens the door when somebody may come in, and closes it when nobody may.
  async start() {
    if (!this.all.size && !this.invited) return this.shut();
    this.door ||= (async () => {
      const how = { keyFor: (id) => this.keyFor(id), onLine: (line, id) => this.come(line, id), pace: this.pace };
      // Another program may use this port already. The new one is kept, because the others remember it.
      const door = await listen({ port: this.port, ...how }).catch((e) => { if (e.code !== 'EADDRINUSE') throw e; return listen({ port: 0, ...how }); });
      if (door.port !== this.port) { this.port = door.port; await this.save(); }
      return door;
    })();
    this.door.catch(() => { this.door = null; });
    await this.door;
  }

  async shut() { const door = await this.door?.catch(() => null); this.door = null; door?.close(); }

  keyFor(identity) {
    if (this.invited && identity === this.invited.identity && Date.now() < this.invited.until) return this.invited.key;
    return this.all.get(identity)?.key || null;
  }

  // One invitation at a time. A new one makes the old one useless.
  async invite() {
    this.invited = { identity: '', until: 0 };
    await this.start();
    this.invited = { ...invitation({ port: this.port, addresses: this.where() }), until: Date.now() + OPEN };
    clearTimeout(this.expire);
    this.expire = setTimeout(() => this.uninvite(), OPEN);
    this.expire.unref?.();
    this.emit('change');
    return this.invitation;
  }

  async uninvite() { this.invited = null; clearTimeout(this.expire); await this.start(); this.emit('change'); }

  async come(line, identity) {
    if (identity === this.invited?.identity) {
      let { until } = this.invited;
      this.invited = null; // it works once, also when something goes wrong now
      clearTimeout(this.expire);
      line.answer = async (method, p) => {
        if (method !== 'join' || Date.now() > until) throw new Error('This invitation is not valid any more.');
        until = 0;
        const name = words(p.name, 40).replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim() || 'Computer', slugs = [...this.all.values()].map((x) => x.slug), slug = slugOf(name);
        let mine = slug;
        for (let n = 2; slugs.includes(mine); n++) mine = `${slug}-${n}`;
        const x = new Computer({ id: `computer-${randomBytes(9).toString('hex')}`, name: mine === slug ? name : `${name} ${mine.slice(slug.length + 1)}`, slug: mine, key: randomBytes(32), since: Date.now() });
        this.all.set(x.id, x);
        await this.save();
        this.emit('change');
        return { id: x.id, key: x.key.toString('hex'), name: this.name };
      };
      return;
    }
    const x = this.all.get(identity);
    if (!x) return line.close();
    x.line?.close();
    x.line = line;
    x.shared.clear();
    line.answer = (method, p) => this.serve(x, line, method, p);
    line.on('note', (method, p) => {
      if (method === 'event') x.sessions.get(p.s)?.hear(p.event);
      else if (method === 'agents') { this.crew(x, p); this.emit('change', x.id); }
    });
    line.once('end', () => {
      if (x.line !== line) return;
      x.line = null;
      x.seen = Date.now();
      for (const s of [...x.sessions.values()]) s.closeSession(x.away());
      if (this.all.has(x.id)) this.save().catch(() => {});
      this.emit('change', x.id);
    });
    await this.greet(x).catch(() => line.close());
  }

  // Says where this computer is, and asks who can work there now.
  async greet(x) {
    this.crew(x, await x.ask('hello', { name: this.name, port: this.port, addresses: this.where() }, 60e3));
    await this.save();
    this.emit('change', x.id);
  }
  async look(id) { await Promise.all([...this.all.values()].filter((x) => x.connected && (!id || x.id === id)).map((x) => this.greet(x).catch(() => {}))); }

  // Who works there, as that computer says it.
  crew(x, { agents = [], version = '' }) {
    x.version = words(version, 40);
    x.agents = [].concat(agents).slice(0, 10).filter((a) => /^[a-z][a-z-]{1,30}$/.test(words(a?.id))).map((a) => ({
      id: a.id, title: words(a.title, 40) || a.id, maker: words(a.maker, 40), state: STATES.includes(a.state) ? a.state : 'broken', until: a.until > 0 ? Number(a.until) : undefined, hint: words(a.hint, 400), version: words(a.version, 40), plan: words(a.plan, 40), pays: words(a.pays, 20), usage: usageOf(a.usage), capabilities: Object.fromEntries(Object.entries(a.capabilities || {}).filter(([, v]) => typeof v === 'boolean')),
    }));
  }

  // What the other computer may ask for: to hand over files, and to use the tools for a conversation it was given.
  async serve(x, line, method, p) {
    const s = x.sessions.get(p.s);
    if (!s) throw new Error('This conversation is over.');
    if (method === 'pack') { const all = x.pieces.add(p.s, p); if (all) await s.take(all); return {}; }
    if (method === 'tool') return this.tools.handle(s.options.tools.token, words(p.body, 4e6));
    throw new Error(`There is no "${words(method, 30)}".`);
  }

  // ---- what the rest of simul ai needs ----

  get invitation() { const i = this.invited; return i?.line && Date.now() < i.until ? { line: i.line, until: i.until } : null; }

  list() { return [...this.all.values()].map((x) => ({ id: x.id, name: x.name, since: x.since, connected: x.connected, seen: x.seen, version: x.version || '', old: !!x.version && x.version !== VERSION, agents: x.agents.map((a) => a.id) })); }

  // The agents of all computers that are connected, as the list of the team shows them.
  agents() { return [...this.all.values()].filter((x) => x.connected).flatMap((x) => x.agents.map((a) => { const { id, title } = new FarAgent(x, a); return { ...a, id, title, family: a.id, computer: x.name, program: '', path: '', account: '', command: '' }; })); }

  agent(id) {
    for (const x of this.all.values()) for (const a of x.agents) { const far = new FarAgent(x, a); if (far.id === id) return far; }
    return null;
  }

  // The project is not needed there any more.
  forget(project) { for (const x of this.all.values()) { x.shared.delete(project); if (x.connected) x.line.tell('forget', { project }); } }

  async remove(id) {
    const x = this.all.get(id);
    if (!x) return;
    this.all.delete(id);
    x.line?.close();
    await this.save();
    await this.start();
    this.emit('change', id);
  }

  async close() { clearTimeout(this.expire); this.invited = null; for (const x of this.all.values()) x.line?.close(); await this.shut(); await this.saving?.catch(() => {}); }
}

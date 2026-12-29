// An agent that works on another computer. For the team it is an agent like the others: the same tasks, the same
// messages, a copy of its own. Only here is known that its program runs somewhere else, with the sign-in of that
// computer, and that the files of its copy travel there before a turn, and back while it works.
import { AgentError, Session } from '../agents/session.mjs';

// What comes from another computer is looked at before it is used, like everything that comes from outside.
export const words = (x, most = 2e5) => (typeof x === 'string' ? x.slice(0, most) : '');
const number = (x) => (Number.isFinite(x) ? x : 0);
const list = (x, f, most = 200) => (Array.isArray(x) ? x.slice(0, most).map(f) : []);
const some = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const counted = (u) => ({ input: number(u?.input), cached: number(u?.cached), output: number(u?.output), total: number(u?.total), ...Object.fromEntries(['written', 'thought', 'differs'].filter((k) => Number.isFinite(u?.[k])).map((k) => [k, u[k]])), ...(u?.cost > 0 ? { cost: number(u.cost) } : {}) });
// The numbers as the program itself told them: names and numbers, and nothing else.
const numbers = (o, deep = 0) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).slice(0, 40).map(([k, v]) => [words(k, 80), Number.isFinite(v) ? v : deep < 3 ? numbers(v, deep + 1) : null]).filter(([, v]) => v !== null)) : null);
export const windowsOf = (x) => list(x, (w) => some({ name: words(w?.name, 80), used: w?.used == null ? null : number(w.used), until: number(w?.until) || undefined, only: words(w?.only, 120) || undefined }), 20);
export const usageOf = (u) => (u ? { plan: words(u.plan, 80), reached: !!u.reached, windows: windowsOf(u.windows) } : null);
const FROM = ['answer', 'program', 'call', 'setting'], names = (l) => (Array.isArray(l) && l.length ? list(l, (x) => words(x, 200), 20).filter(Boolean) : undefined);
const modelOf = (m) => (words(m?.id, 200) && FROM.includes(m.from) ? some({ id: words(m.id, 200), from: m.from, set: words(m.set, 200) || undefined, ids: names(m.ids), helpers: names(m.helpers) }) : null);
const EVENTS = {
  text: (e) => ({ text: words(e.text) }), say: (e) => ({ text: words(e.text) }), note: (e) => ({ text: words(e.text, 2000) }), heard: () => ({}), model: (e) => ({ model: words(e.model, 200) }), compact: () => ({}),
  refused: (e) => ({ what: words(e.what, 2000), why: words(e.why, 2000) }), retry: (e) => ({ kind: words(e.kind, 20) || 'other', text: words(e.text, 2000) }),
  action: (e) => some({ id: words(e.id, 200), kind: words(e.kind, 20), title: words(e.title, 4000), status: words(e.status, 20), files: Array.isArray(e.files) ? list(e.files, (f) => words(f, 1000)) : undefined, output: typeof e.output === 'string' ? words(e.output, 8000) : undefined, code: Number.isInteger(e.code) ? e.code : undefined }),
  steps: (e) => ({ steps: list(e.steps, (s) => ({ text: words(s?.text, 1000), status: words(s?.status, 20) })) }),
  usage: (e) => some({ turn: counted(e.turn), context: e.context ? { used: number(e.context.used), size: number(e.context.size) } : undefined }),
  limits: usageOf,
};

export class FarAgent {
  constructor(computer, { id, title, maker }) { Object.assign(this, { computer, far: true, id: `${id}-on-${computer.slug}`, family: id, title: `${title} on ${computer.name}`, maker }); }

  // What its computer said last about it: how it is, its version, what it can do.
  get info() { return this.computer.agents.find((a) => a.id === this.family) || {}; }
  getCapabilities() { return this.info.capabilities || {}; }
  async getVersion() { return this.info.version; }
  async getUsage() { return usageOf((await this.computer.ask('usage', { agent: this.family }, 30e3)).usage); }
  async listModels() { return list((await this.computer.ask('models', { agent: this.family }, 60e3)).models, (m) => some({ id: words(m?.id, 100), name: words(m?.name, 100), full: words(m?.full, 100) || undefined, about: words(m?.about, 500), efforts: list(m?.efforts, (x) => words(x, 40), 20), main: !!m?.main })); }
  async test({ talk = false } = {}) {
    const r = await this.computer.ask('test', { agent: this.family, talk }, 150e3), about = (s) => some({ name: words(s?.name, 40), ok: s?.ok === true, why: words(s?.why, 2000) || undefined });
    return { ok: r.ok === true, steps: list(r.steps, about, 10), answer: words(r.answer, 4000), model: modelOf(r.model), notes: list(r.notes, (x) => words(x, 2000), 20) };
  }
  createSession(options) { return new FarSession(this, options).open(); }
  resumeSession(id, options) { return new FarSession(this, options).open(id); }
}

class FarSession extends Session {
  // copy: { repo, name, project }, which copy of which project it works in.
  async open(id) {
    const { copy, tools, access, brief, web, model, effort } = this.options, { computer, family } = this.agent;
    const r = await computer.ask('open', some({ agent: family, id, project: copy.project, name: copy.name, token: tools?.token, access, brief, web: !!web, model, effort }));
    this.line = computer.line;
    this.no = r.s;
    this.both = computer.both(copy.project);
    for (const c of list(r.has, (x) => words(x, 64))) if (await copy.repo.has(c)) this.both.add(c);
    this.left = r.left ? { commit: words(r.left.commit, 64), task: words(r.left.task, 100) } : null;
    this.id = words(r.id, 300) || null;
    this.model = words(r.model, 200) || undefined;
    this.told = r.told === true && !!this.model;
    this.notes = list(r.notes, (x) => words(x, 2000), 20);
    if (this.line.closed) throw computer.away();
    computer.sessions.set(this.no, this);
    return this;
  }

  ask(method, params, ms) { return this.line.request(method, { s: this.no, ...params }, ms); }

  async begin(text) {
    const { turn } = this;
    await this.bring();
    if (this.turn !== turn) return;
    if (turn.stopping) return this.finish({ status: 'stopped' });
    // While it works, its files are newer there than here.
    let r;
    this.ahead = true;
    try { r = await this.ask('turn', { text }); } finally { this.ahead = false; clearTimeout(this.later); this.later = null; }
    // What is on its way now may have left before the last change. So it is not enough.
    await this.fetching?.catch(() => {});
    await this.fetch();
    if (this.turn !== turn) return;
    Object.assign(turn, { usage: counted(r.usage), reported: list(r.reported, (x) => numbers(x), 50).filter(Boolean), actions: number(r.actions), refused: list(r.refused, (x) => ({ what: words(x?.what, 2000), why: words(x?.why, 2000) })), model: modelOf(r.model) });
    const e = r.error;
    this.finish({ status: /^(done|stopped)$/.test(r.status) ? r.status : 'failed', text: words(r.text, 1e6), ...(e ? { error: new AgentError(words(e.kind, 20) || 'other', words(e.message, 4000), e.until > 0 ? { until: number(e.until) } : {}) } : {}) });
  }

  // The files as they are here go there. Only what is new there really travels.
  async bring() {
    const { repo, name } = this.options.copy, { left } = this, { task } = this.turn;
    let commit = await repo.still(name);
    this.left = null;
    // Files lie there that could not come here before the connection broke. They only count when it is still the same
    // part, and when nothing has happened here since then. Otherwise they are older than what is here.
    if (task && left?.task === task && await repo.has(left.commit) && await repo.content(left.commit) === await repo.content(commit)) { await this.fetch(); commit = await repo.still(name); }
    await sendBytes(this.line, { s: this.no }, await repo.pack(commit, this.known()));
    const { kept } = await this.ask('put', { commit, task, fresh: /-desk$/.test(name) }), files = list(kept, (f) => words(f, 1000), 50).filter(Boolean), { title, computer } = this.agent;
    if (files.length) this.tell({ type: 'note', text: `${title} had changed ${files.slice(0, 8).join(', ')}${files.length > 8 ? ` and ${files.length - 8} more` : ''} when the connection broke. The work went on here in the meantime, so these old files are not used. They are kept on ${computer.name}.` });
    this.remember(commit);
  }

  // What it changed there comes here, in the middle of the work too, so that the others can see it. A desk is only for
  // looking and trying, so nothing comes back from there.
  async fetch() {
    if (/-desk$/.test(this.options.copy.name)) return undefined;
    this.fetching ||= (async () => {
      const { repo, name } = this.options.copy, { commit } = await this.ask('take');
      if (!commit) return;
      if (!await repo.has(commit)) throw new Error('The files of the other computer did not arrive.');
      await repo.follow(name, commit);
      this.remember(commit);
    })().finally(() => { this.fetching = null; });
    return this.fetching;
  }

  async refresh() { if (this.ahead && !this.closed) await this.fetch().catch(() => {}); }
  soon() { this.later ||= setTimeout(() => { this.later = null; this.refresh(); }, 400); }

  known() { return [...this.both].slice(-12); }
  remember(commit) { this.both.delete(commit); this.both.add(commit); }
  take(bytes) { return this.options.copy.repo.unpack(bytes); }

  hear(e) {
    const shape = Object.hasOwn(EVENTS, e?.type || '') && EVENTS[e.type](e);
    if (!shape) return;
    if (e.type === 'model') { this.model = shape.model; this.told = !!shape.model; }
    if (e.type === 'say' && this.turn) this.turn.last = shape.text;
    this.tell({ type: e.type, ...shape });
    if (e.type === 'action' && /^(done|failed)$/.test(shape.status) && /^(edit|command)$/.test(shape.kind)) this.soon();
  }

  async getUsage() { return this.agent.getUsage(); }
  async steer(text) { return (await this.ask('steer', { text }, 20e3).catch(() => ({}))).heard === true; }
  async cancel() { await this.ask('cancel', {}, 8000); }

  // why: the connection broke, so there is nobody to tell.
  async closeSession(why) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.later);
    this.agent.computer.sessions.delete(this.no);
    if (!why) this.line.tell('close', { s: this.no });
    this.fail(why || new AgentError('gone', 'This conversation was closed.'));
  }
}

// ---- bytes over the line ----

// In pieces, and each one waits for the other end, so that nothing piles up and other messages come through.
const PIECE = 6e5, MOST = 1e9;
export async function sendBytes(line, params, bytes) {
  for (let at = 0; at === 0 || at < bytes.length; at += PIECE) await line.request('pack', { ...params, at, last: at + PIECE >= bytes.length, data: bytes.subarray(at, at + PIECE).toString('base64') });
}

// Puts the pieces together again. add() gives the whole when the last one is there.
export class Pieces {
  constructor() { this.open = new Map(); }
  add(key, { at, last, data }) {
    if (at === 0) this.open.set(key, { size: 0, parts: [] });
    const x = this.open.get(key), bytes = Buffer.from(words(data, 1e6), 'base64');
    if (!x || at !== x.size || x.size + bytes.length > MOST) { this.open.delete(key); throw new Error('The pieces of the files do not fit together.'); }
    x.parts.push(bytes);
    x.size += bytes.length;
    if (!last) return null;
    this.open.delete(key);
    return Buffer.concat(x.parts);
  }
}

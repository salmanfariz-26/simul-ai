// A team of coding agents on one project. This file keeps the agents, their conversations, the project and the wishes
// of the user together. What the team does with them is in modes.mjs and build.mjs, and what the agents can do for
// each other is in handlers.mjs. None of this asks an AI to decide what plain code can decide.
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { REGISTRIES } from '../agents/guard.mjs';
import { counting } from '../agents/limits.mjs';
import { fresh } from '../agents/usage.mjs';
import { Budget } from './budget.mjs';
import { adapt } from './build.mjs';
import { handlers } from './handlers.mjs';
import { summary } from './history.mjs';
import { Memory } from './memory.mjs';
import { Post } from './messages.mjs';
import { MODES } from './modes.mjs';
import * as prompts from './prompts.mjs';
import { Repo } from './repo.mjs';
import { failures } from './review.mjs';
import { Seat } from './seat.mjs';
import { save } from './saved.mjs';
import { empty, pair, reduce } from './state.mjs';
import { Store } from './store.mjs';
import { Board } from './tasks.mjs';

export const SETTINGS = {
  turns: 150, // how many turns all agents together may use for one instruction
  tokens: 0, // and how many tokens, without the text that is only read again from the cache. 0: no limit
  budget: {}, // how these are divided, what happens from which percent on, and what a turn is likely to need, see budget.mjs
  reserve: 0, // how many percent of each plan stay with the user
  turnMs: 60 * 60e3, deskMs: 20 * 60e3, // the longest time for one piece of building, and for one answer or review
  quietMs: 15 * 60e3, // how long a program may show no sign of life
  askMs: 150e3, liveMs: 60e3, // how long a question waits, and how long of that for the workplace of the other one
  graceMs: 120e3, // how long the others wait for the last proposal
  usageMs: 120e3, backMs: 5e3, // how often the programs are asked what is left, and how long after a limit it goes on
  waitMs: 15 * 60e3, // how long a review waits for somebody else than the author to come back
  retryMs: [5e3, 20e3, 60e3], rounds: 3,
  room: 300e6, roomMs: 2e3, // how much of the disk has to be free, and how often that is looked at
  depth: 'auto', // fast, auto or deep: how much is discussed and checked
  reviewers: [], // who has to approve everything that is not their own work
  strict: false, // whether work waits for the user when reviews are missing that were asked for. Otherwise it goes on and says so
  hosts: REGISTRIES, web: false, roles: {}, models: {}, efforts: {}, paid: {}, deliver: true,
  instead: {}, // agents that go on with their usual model when the chosen one cannot be used. The others stay out then
  corrections: 0, // how often a part may be corrected at all, whoever does it. 0: as long as it helps
  needs: {}, // what the model of an agent has to be, see agents/models.mjs: { maker }, { families }, { model } or {} for any
  strictModels: false, // whether an agent stays out when its model is another one than was asked for, or is not known
  levels: {}, // for each agent: { small: { model, effort }, hard: { model, effort } }, for small and for hard parts
};
const NICK = { claude: 'claude-code', 'claude code': 'claude-code', anthropic: 'claude-code', gemini: 'antigravity', agy: 'antigravity', google: 'antigravity', openai: 'codex', chatgpt: 'codex', gpt: 'codex' };
const WORKING = /^(running|paused)$/;
const size = (n) => (n < 1e9 ? `${Math.floor(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`);

export class Team extends EventEmitter {
  // dir: the folder of simul ai for this project. project: the folder of the user. record: what each agent was good at.
  static async open({ dir, project, agents, tools, checks = null, record = null, history = null, settings = {}, home = homedir(), simulHome = '', title = '' }) {
    const t = new Team();
    t.setMaxListeners(500);
    Object.assign(t, { dir, project, agents, tools, checks, record, history, home, simulHome, settings: { ...SETTINGS, ...settings }, abort: new AbortController(), stopping: false, finished: Promise.resolve(), locks: {}, timers: new Set(), side: new Set(), asking: new Set(), fitting: 0, testing: 0, flat: new Set(), measured: {}, roomy: 0 });
    t.store = await Store.open(dir, { empty, reduce });
    try {
      t.repo = await Repo.open({ dir, project, allow: [...t.state.given] });
      t.repo.space = () => t.space();
      t.store.on('unsaved', () => t.space());
      t.board = new Board({ store: t.store });
      t.budget = new Budget(t);
      t.memory = new Memory({ store: t.store });
      t.post = new Post({ store: t.store, reach: (id, text) => t.reach(id, text) });
      t.seats = Object.fromEntries(agents.map((a) => [a.id, { work: new Seat(t, a, 'work'), desk: new Seat(t, a, 'desk') }]));
      t.tools.connect(t, { handlers: handlers(t), waiting: (who) => (who.seat === 'work' ? t.post.take(who.agent, 'tool', who.task) : []), format: (m, id) => t.post.format(m, id) });
      t.store.on('event', () => t.emit('change'));
      if (title && t.state.project.title !== title) t.store.add('project', { title, folder: project });
      if (agents.length) t.store.add('team', { agents: agents.map((a) => ({ id: a.id, title: a.title, state: 'ready', hint: '', until: 0, doing: {}, ...(a.practice ? { practice: true } : {}), ...(a.far ? { family: a.family, computer: a.computer.name } : {}) })) });
      if (t.working) t.store.add('run-state', { state: 'stopped', text: 'simul ai was closed in the middle of the work. You can continue it.' });
    } catch (e) { await t.store.close(); throw e; }
    return t;
  }

  get state() { return this.store.state; }
  get run() { return this.state.run; }
  get working() { return WORKING.test(this.run?.state); }
  // Whether an agent can do something. Only a clear no counts, because older parts do not say everything.
  can(id, what) { return this.agents.find((a) => a.id === id)?.getCapabilities?.()[what] !== false; }
  title(id) { return this.state.agents[id]?.title || id; }
  // An agent can be called by its id, by its title, or by what people call it when only one of this kind is there.
  agentId(name) {
    const n = String(name || '').trim().toLowerCase(), k = NICK[n] || n, same = this.agents.filter((a) => a.family === k || a.title.toLowerCase() === n);
    return this.seats[n] ? n : this.seats[k] ? k : same.length === 1 ? same[0].id : k;
  }
  family(id) { return this.agents.find((a) => a.id === id)?.family || id; }
  available(not = []) { return this.agents.filter((a) => this.state.agents[a.id].state === 'ready' && !not.includes(a.id)).map((a) => this.state.agents[a.id]); }

  // Those who take part in this run. When none of them can work, everybody else may help.
  members(not = []) { const c = this.run?.way?.crew, all = this.available(not), own = c ? all.filter((a) => c.builders.includes(a.id) || c.reviewers.includes(a.id)) : all; return own.length ? own : all; }
  // Those of them who build. When none of these can work, one who only had to review does it.
  builders(not = []) { const c = this.run?.way?.crew, own = c ? this.available(not).filter((a) => c.builders.includes(a.id)) : []; return own.length ? own : this.members(not); }

  // ---- which model does what ----

  // The name of a model as the user chose it. '' is the one that the program uses by itself.
  modelOf(id, level = '') { const { models, efforts, levels } = this.settings, m = level ? levels[id][level] : { model: models[id], effort: efforts[id] }; return [m.model, m.effort && `effort ${m.effort}`].filter(Boolean).join(', '); }

  // Small parts can go to a lighter model and hard ones to a stronger one, when the user chose one for that. A lighter
  // one has to earn it: with clearly worse results it gets no more parts of this kind. lift: what was decided for this
  // part later, because its first model was not enough.
  level(id, t) {
    const level = t.lift ?? ({ low: 'small', high: 'hard' }[t.risk] || ''), m = level && this.settings.levels[id]?.[level];
    if (!m || !(m.model || m.effort) || this.flat.has(`${id} ${level}`)) return '';
    const light = level === 'small' ? this.record?.rate(this.family(id), t.kind, this.modelOf(id, level)) ?? null : null;
    return light !== null && light < (this.rate(id, t.kind) ?? 0.5) - 0.15 ? '' : level;
  }

  // How often their work was right at the first try: with the model that would do it now, if that is known already.
  rate(id, kind, t = null) {
    const { record } = this, who = this.family(id), by = (level) => record.rate(who, kind, this.modelOf(id, level) || 'usual'), level = t ? this.level(id, t) : '';
    return record ? (level ? by(level) : null) ?? by('') ?? record.rate(who, kind) : null;
  }

  // What chooseAgent has to know about everybody.
  evidence(t) { return { roles: this.settings.roles, rate: (id, kind) => this.rate(id, kind, t), time: (id, kind) => this.record?.time?.(this.family(id), kind) ?? null, reserve: this.reserve }; }

  // ---- the agents ----

  // kept: it is not at the end of its plan, but at the share that the user keeps back.
  away(id, state, hint, until = 0, kept = false) {
    if (this.state.agents[id].state === state) return;
    this.store.add('agent', { id, state, hint: String(hint).slice(0, 400), until, kept });
    const rest = this.available().length && this.board.all.some((t) => t.owner === id && !t.merged) ? ' The others go on with its work.' : '';
    this.tell(kept ? `${this.title(id)} stops here, because you keep ${this.reserve}% of its plan for yourself.${rest}` : state === 'limit' ? `${this.title(id)} has reached the limit of its plan.${rest}` : state === 'offline' ? `${this.title(id)} is not connected any more.${rest}` : state === 'signin' ? `${this.title(id)} has to be signed in again.${rest && ' Until then the others do its work.'}` : `${this.title(id)} cannot work now: ${hint}`, { agent: id, level: 'warn' });
    if (until > Date.now()) this.later(Math.min(until - Date.now() + this.settings.backMs, 2 ** 31 - 1), () => this.back(id));
  }

  back(id) {
    if (this.state.agents[id].state === 'ready') return;
    this.store.add('agent', { id, state: 'ready', hint: '', until: 0, kept: false });
    this.tell(`${this.title(id)} is back.`, { agent: id });
  }

  // The next one who will be back at a known time. Between the end of a limit and the return lies backMs, and a timer of a
  // busy computer can be late.
  soon(not = []) { return Object.values(this.state.agents).filter((a) => a.state === 'limit' && a.until && a.until + this.settings.backMs + 5000 > Date.now() && !not.includes(a.id)).sort((a, b) => a.until - b.until)[0]; }

  // When nobody can work, everything waits here until somebody is back at a known time, until another computer is
  // connected again, or until the user gives the share free that was kept back. False when none of this can happen.
  async someone() {
    if (this.stopping || this.available().length) return !this.stopping;
    const all = Object.values(this.state.agents), far = all.find((a) => a.state === 'offline'), soon = this.soon() || far, kept = all.some((a) => a.kept);
    if (!soon && !kept) return false;
    const why = all.every((a) => a.state !== 'limit') ? 'Nobody else can work now.' : kept ? `Everybody has used what they may use of their plan, because you keep back ${this.reserve}% for yourself.` : 'Everybody has reached the limit of their plan.';
    if (this.run.state === 'running') this.store.add('run-state', { state: 'paused', why: 'limit', until: soon?.until || 0, text: `${why} ${soon ? `The work goes on by itself when ${soon.title} is ${soon === far ? 'connected again' : 'back'}.` : 'It goes on when you allow more.'}` });
    while (!this.stopping && this.run.state === 'paused' && !this.available().length) await this.change();
    if (!this.stopping && this.run.state === 'paused' && this.run.why === 'limit') this.store.add('run-state', { state: 'running', text: '' });
    if (!this.stopping && !this.available().length) for (const a of this.agents) this.back(a.id);
    return !this.stopping;
  }

  // How many percent of each plan simul ai leaves alone in this run.
  get reserve() { return this.run?.reserve ?? this.settings.reserve; }

  // An agent that has used up what it may use of its plan stops like at a real limit: what it does right now is
  // finished, and then the others go on. It comes back when newer numbers say that there is more.
  hold(id) {
    const a = this.state.agents[id], { reserve } = this;
    if ((a.state !== 'ready' && !a.kept) || this.settings.paid[id]) return;
    const full = counting(a.limits?.windows, a.model).filter((w) => w.used >= 100 - reserve).sort((x, y) => (y.until || Infinity) - (x.until || Infinity))[0];
    if (!full) this.back(id); else this.away(id, 'limit', full.used >= 100 ? `Its plan is used up (${full.name}).` : `You keep ${reserve}% of its plan for yourself, and ${Math.round(full.used)}% is used (${full.name}).`, full.until, full.used < 100);
  }

  // Not every program tells by itself what is left of its plan. Asking it costs nothing, because no model is asked.
  async measure(id) {
    if (Date.now() - (this.measured[id] || 0) < this.settings.usageMs) return;
    this.measured[id] = Date.now();
    const { session, agent } = this.seats[id].work, from = session && !session.closed && session.getUsage ? session : agent;
    const u = await from.getUsage().catch(() => null);
    if (u?.windows?.length && !this.closed) { this.store.add('limits', { agent: id, ...u }); this.hold(id); }
  }

  later(ms, f) { const t = setTimeout(() => { this.timers.delete(t); f(); }, ms); this.timers.add(t); t.unref?.(); return t; }

  // Something the user should know.
  tell(text, { agent = null, level = 'info', once = false } = {}) { if (!once || !this.state.log.some((l) => l.text === text)) this.store.add('note', { agent, level, text }); }

  hear(seat, { type, at, ...e }) {
    const who = { agent: seat.agent.id, seat: seat.name, task: seat.task };
    if (type === 'usage' && e.turn && seat.session?.busy) { seat.used = fresh(e.turn); this.within(); }
    if (type === 'text' || type === 'usage') this.store.show(type, { ...who, ...e });
    else if (type === 'note') this.tell(e.text, { agent: seat.agent.id });
    else if (/^(say|action|refused|steps|limits)$/.test(type)) this.store.add(type, { ...who, ...e });
    if (type !== 'limits') return;
    this.hold(seat.agent.id);
  }

  // The work of an agent as it is at this moment. When it works on another computer, the newest files are fetched first.
  async peek(id) { await this.seats[id]?.work.session?.refresh?.(); return this.repo.peek(id); }

  reach(id, text) { const s = this.seats[id]?.work.session; return s?.busy ? s.sendMessage(text) : Promise.resolve(false); }
  work(id, f, options) { return this.seats[id].work.use(f, options); }

  // Starts the program at the workplace of an agent before there is something to do. A trouble shows again, with all that
  // belongs to it, when the first turn begins.
  warm(id) { this.aside(() => this.seats[id].work.use((_, seat) => seat.open(), { warm: true }).catch(() => {})); }

  // An answer, a discussion or a review, while the agent builds at its workplace. commit: what its folder shows, a
  // version or a function that gives one. skip: says at the last moment that it is not needed any more. begin: is told
  // when it really starts.
  desk(id, prompt, { commit = 'main', priority = 0, skip, begin, ...options } = {}) {
    return this.seats[id].desk.use(async (turn) => {
      if (this.stopping || skip?.()) return { status: 'stopped', text: '' };
      await this.repo.desk(id, typeof commit === 'function' ? await commit() : commit);
      begin?.();
      return turn(prompt, options);
    }, { priority });
  }

  // How much room is left on the disks that simul ai writes to. One that does not say it counts as empty.
  async free() { return Math.min(...await Promise.all([this.dir, this.project].map((d) => fs.statfs(d).then((s) => (s.blocks ? s.bavail * s.bsize : Infinity), () => Infinity)))); }
  // Why nothing can be saved right now, or ''.
  async full() {
    const free = await this.free(), { room } = this.settings, { trouble } = this.store;
    return free < room ? `There is almost no room left on the disk: ${size(free)}. simul ai needs ${size(room)}.` : trouble ? `What happens here cannot be saved: ${trouble}.` : '';
  }

  // During a run nothing new is written while there is almost no room, because half of a file or of a version is worse
  // than none. Everybody waits here until there is room again. Then the work goes on by itself, and nobody is blamed.
  space() {
    const { settings } = this;
    if (!this.working || (Date.now() - this.roomy < settings.roomMs && !this.store.trouble)) return Promise.resolve();
    return (this.looking ||= (async () => {
      for (let why; (why = await this.full()) && !this.stopping;) {
        if (this.run.state === 'running') this.store.add('run-state', { state: 'paused', why: 'disk', text: `${why} The work waits, and goes on by itself when that is solved.` });
        const { signal } = this.abort;
        await new Promise((r) => { const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); r(); }, t = setTimeout(done, settings.roomMs); signal.addEventListener('abort', done); });
      }
      this.roomy = Date.now();
      if (!this.stopping && this.run?.state === 'paused' && this.run.why === 'disk') this.store.add('run-state', { state: 'running', text: '' });
    })().finally(() => { this.looking = null; }));
  }

  // Waits here while the work is paused, and pauses it when the budget is used up.
  async gate() {
    await this.space();
    this.within();
    while (this.run?.state === 'paused' && !this.stopping) await this.change();
  }

  // Tokens of this run, with what the turns that still run have used so far, when their programs tell it.
  spent() { return (this.run?.fresh || 0) + Object.values(this.seats || {}).flatMap((s) => Object.values(s)).reduce((n, s) => n + (s.used || 0), 0); }

  // Whether the budget still allows more. When it does not, the work pauses here.
  within() {
    const { run } = this, over = run?.state === 'running' && ['turns', 'tokens'].find((k) => run.budget?.[k] && (k === 'tokens' ? this.spent() : run.turns) >= run.budget[k]);
    if (over) this.store.add('run-state', { state: 'paused', why: 'budget', over, text: `The budget of ${run.budget[over].toLocaleString('en-US')} ${over} is used up. Allow more to go on.` });
    if (over) this.tidy();
    this.budget.look();
    return this.run?.state !== 'paused';
  }

  // The work waits for the word of the user. When nobody works any more, everything so far is saved and put together, so
  // that it can be looked at and tried out before that.
  tidy() {
    if (this.tidying) return;
    this.tidying = this.aside(async () => {
      const waits = () => this.run?.state === 'paused' && this.run.why === 'budget' && !this.stopping;
      while (waits() && (this.budget.running.length || this.testing)) await this.change();
      if (waits()) await save(this, this.run.text);
    }).finally(() => { this.tidying = null; });
  }

  // Almost everything is used. What is there is kept as it is now, and those who build hear that they should come to an end.
  ending() {
    this.aside(() => save(this, 'Almost the whole budget is used.', { light: true }));
    const who = this.agents.map((a) => a.id).filter((id) => this.seats[id].work.plans?.phase === 'building');
    if (who.length) this.aside(() => this.post.send({ from: 'simul', to: who, type: 'STATUS_UPDATE', priority: 'high', text: 'The budget of this run is almost used up. Bring your part to a state that works, without anything extra, say what is still missing, and end your turn.' }));
  }

  // Resolves when anything happened.
  change() {
    return new Promise((r) => {
      const { signal } = this.abort, done = () => { this.off('change', done); signal.removeEventListener('abort', done); r(); };
      this.once('change', done);
      signal.addEventListener('abort', done, { once: true });
      if (this.stopping) done();
    });
  }

  lock(name, f) { const p = (this.locks[name] || Promise.resolve()).then(f, f); this.locks[name] = p.catch(() => {}); return p; }

  // Something that goes on beside the main work. It is waited for before the project is closed, and never breaks anything.
  aside(f) { const p = Promise.resolve().then(f).catch((e) => { if (!this.stopping) this.tell(`Something beside the main work did not work: ${e.message}`, { level: 'warn' }); }).finally(() => this.side.delete(p)); this.side.add(p); return p; }

  // ---- the user ----

  async start({ request, mode = 'auto', to = null, budget }) {
    if (this.working) throw new Error('The team is still working. Stop it first, or say what you want to add.');
    if (!String(request || '').trim()) throw new Error('Say what the team should do.');
    if (!MODES[mode]) throw new Error(`There is no way of working called "${mode}".`);
    const full = await this.full();
    if (full) throw new Error(full);
    const snap = await this.repo.snapshot();
    this.store.add('run', { id: this.state.runs + 1, request: String(request).trim(), mode, to: to && this.agentId(to), budget: { turns: this.settings.turns, tokens: this.settings.tokens, ...budget, shares: this.budget.own.shares }, reserve: this.settings.reserve, files: (await this.repo.files('main')).length });
    this.keepOut(snap.left);
    this.go();
  }

  // Files of the user that the agents do not get. A long list is cut, because nobody reads it.
  keepOut(left = []) {
    const files = left.slice(0, 200), { kept } = this.state;
    if (JSON.stringify(files) !== JSON.stringify(kept)) this.store.add('kept', { files });
  }

  // The user gives one of them to the team after all.
  async share(file) {
    const f = this.state.kept.find((k) => k.path === file);
    if (!f) throw new Error('This file is not one of those that stay with you.');
    if (!f.give) throw new Error(`${file} cannot be given to the team. ${f.why}`);
    this.repo.allow.push(file);
    this.store.add('given', { path: file });
    this.keepOut((await this.repo.snapshot()).left);
    if (this.working) await this.post.send({ from: 'simul', to: 'all', type: 'STATUS_UPDATE', text: `The user gave the team ${file}, which was kept back before. It is part of the project now. It comes into your folder with your next task, or at once with get_finished_work.` });
  }

  // Whether two agents may write to each other by themselves. What keeps the result right always goes through: the
  // review of a finished part, a reported mistake, an interface, a decision of the team.
  link({ a, b, on }) {
    const two = [a, b].map((x) => this.agentId(x)), wrong = two.find((id) => !Object.hasOwn(this.state.agents, id));
    if (wrong !== undefined) throw new Error(`There is no agent "${wrong}" in this team.`);
    if (two[0] === two[1]) throw new Error('Name two different agents.');
    if (typeof on !== 'boolean') throw new Error('Say whether it is on or off.');
    if (this.apart(...two) === on) this.store.add('link', { a: two[0], b: two[1], on });
  }
  apart(a, b) { return this.state.cut.includes(pair(a, b)); }

  // Goes on with a run that was paused, stopped or interrupted, or that did not reach its goal.
  async resume() {
    const { state } = this.run || {}, full = await this.full();
    if (!state || /^(running|done)$/.test(state)) throw new Error('There is nothing to continue.');
    if (full) throw new Error(full);
    if (this.run.state === 'paused') this.store.add('run-state', { state: 'running', text: '' });
    if (this.working) return;
    for (const a of this.agents) this.back(a.id);
    this.keepOut((await this.repo.snapshot()).left);
    this.store.add('run-state', { state: 'running', text: '' });
    this.board.reopen();
    this.go();
  }

  go() {
    this.stopping = false;
    this.trying = true;
    this.abort = new AbortController();
    this.finished = (async () => {
      const before = this.run.id;
      for (const a of this.agents) this.measure(a.id);
      try {
        for (const id of Object.keys(this.state.tasks)) await this.keep(id);
        for (const a of this.agents) this.hold(a.id);
        await this.someone();
        if (!this.stopping) await MODES[this.run.mode](this);
      } catch (e) { if (!this.stopping) this.store.add('run-state', { state: 'failed', text: e.message, ...(process.env.SIMUL_DEBUG ? { stack: e.stack } : {}) }); }
      if (this.stopping && this.working && this.run.id === before) this.store.add('run-state', { state: 'stopped', text: `${this.ended} Everything so far is saved.` });
      // A run that did not come to its end leaves everything in one place. When simul ai is being closed there is no time for that,
      // and nothing is lost either: the files stay where they are, and the next start goes on from them.
      if (!this.closing && this.run.id === before && /^(stopped|incomplete|failed)$/.test(this.run.state)) await save(this, this.run.text, { test: this.trying !== false }).catch((e) => this.tell(`What is there so far could not be put together: ${e.message}`, { level: 'warn' }));
      const needed = this.history && this.run.id === before && this.run.state === 'done' && summary(this.store.events());
      if (needed) this.history.add(needed);
    })();
  }

  // Work that was cut off by a crash still lies in the folder of its author. It becomes a saved version.
  async keep(id) {
    const t = this.state.tasks[id];
    if (t.merged || !t.holder || !this.seats[t.holder]) return;
    const { repo } = this;
    await repo.workspace(t.holder);
    const saved = await repo.settle(t.holder, `${id} so far`), head = await repo.rev(`agent/${t.holder}`);
    if (saved && (!t.wip || await repo.contains(head, t.wip))) this.store.add('task', { id, wip: head });
  }

  pause() { if (this.run?.state === 'running') this.store.add('run-state', { state: 'paused', why: 'user', text: 'You paused the work. Turns that are running are finished first.' }); }

  // test: whether the tests of the project run on what is there so far.
  async stop(why = 'You stopped the work.', { test = false } = {}) {
    if (!this.working) return;
    this.trying = test;
    this.ended = why;
    this.stopping = true;
    this.abort.abort();
    this.emit('change');
    await this.finished;
  }

  // More turns or tokens than the user first gave, or the share of the plans that was kept back.
  async allow({ turns = 0, tokens = 0, reserve }) {
    this.store.add('budget', { ...(turns ? { turns: this.run.turns + turns } : {}), ...(tokens ? { tokens: this.spent() + tokens } : {}), ...(reserve === undefined ? {} : { reserve }) });
    for (const a of this.agents) if (this.state.agents[a.id].kept) this.back(a.id);
    if (this.run.state === 'paused') await this.resume();
  }

  // The user talks to one agent or to everyone, also in the middle of the work. It counts for the whole project.
  async say({ to = 'all', text }) {
    text = String(text || '').trim();
    if (!text) throw new Error('The message has no text.');
    const id = to === 'all' ? 'all' : this.agentId(to);
    if (id !== 'all' && !this.seats[id]) throw new Error(`There is no agent called "${to}" here.`);
    if (!this.working) return this.start({ request: text, mode: id === 'all' ? 'auto' : 'direct', to: id === 'all' ? null : id });
    this.memory.save({ kind: 'requirement', text, by: 'user' });
    const m = await this.post.send({ from: 'user', to: id, text, priority: 'high', needs: id === 'all' ? '' : 'answer' });
    if (id === 'all') { this.fitting++; this.aside(() => adapt(this, m)).finally(() => { this.fitting--; this.emit('change'); }); }
    else if (!this.seats[id].work.busy) this.answerAtDesk(id, m, prompts.told({ text }));
    return m;
  }

  // The desk answers what was asked there. An answer that was only written and not sent counts too.
  answerAtDesk(id, m, prompt, options = {}) {
    this.asking.add(m.id);
    return this.aside(async () => {
      try {
        const r = await this.desk(id, prompt, { what: `answering ${this.post.name(m.from)}`, task: m.task, priority: 10, skip: () => !!m.answered, ...options });
        this.post.delivered(m, id, 'turn');
        if (m.answered || this.stopping) return;
        if (r.status === 'done' && r.text) await this.post.answer(id, m.id, r.text);
        else await this.post.send({ from: 'simul', to: m.from, type: 'ANSWER', reply_to: m.id, text: `${this.title(id)} could not answer${r.error ? `: ${r.error.message}` : '.'} Decide it yourself from what is there.` });
      } finally { this.asking.delete(m.id); }
    });
  }

  get wishes() { return this.memory.active.filter((n) => n.kind === 'requirement' && n.at >= (this.run?.started || 0)).map((n) => n.text); }

  async overview() {
    const files = await this.repo.files('main');
    return `${files.length ? `${files.length} files: ${files.slice(0, 120).join(', ')}${files.length > 120 ? ` and ${files.length - 120} more. Look into the folder for the rest.` : ''}` : 'It is empty.'}${this.absent ? `\n${this.absent}` : ''}`;
  }

  // Somebody who does not know about these files would think that they are missing, and make them new.
  get absent() {
    const names = this.state.kept.map((f) => f.path);
    return names.length ? `These exist too, but they stay with the user, so they are in none of your folders: ${names.slice(0, 20).join(', ')}${names.length > 20 ? ` and ${names.length - 20} more` : ''}. Do not make them new. Build so that the project works when they are there.` : '';
  }

  // ---- checks, and the way into the folder of the user ----

  // Runs the project's own tests on one exact version, in a copy that nobody works in. Gives null when there are none.
  // The same content is never tested twice. early: is asked when they fail, whether they need parts that are not
  // finished yet. first: this is how the project was before the team began.
  check(commit, { task = null, early = () => false, first = false } = {}) {
    return this.lock('check', async () => {
      if (this.stopping || !this.checks) return null;
      const failed = (c) => { if (first) this.before = !c.ok && !c.skipped ? failures(c.output) : []; };
      const content = await this.repo.content(commit), old = this.state.checks.findLast((c) => c.content === content && !c.skipped);
      if (old) {
        failed(old);
        const { at, ms, reused, ...same } = old, c = { ...same, task, commit, reused: true, early: !old.ok && !!await early(old) };
        if (old.commit !== commit || old.task !== task || !!old.early !== c.early) this.store.add('check', c);
        return c;
      }
      const dir = await this.repo.desk('check', commit), before = Date.now();
      let c;
      this.testing++;
      try { c = await this.checks.run(dir, { commands: this.run?.plan?.commands || {}, signal: this.abort.signal, keep: path.join(this.dir, 'packages') }); } catch (e) { c = { skipped: true, why: e.message }; } finally { this.testing--; }
      if (!c || this.stopping) return null;
      c = { ok: false, command: '', output: '', summary: '', ...c, task, commit, content, ms: Date.now() - before };
      // Tests that already failed before the team began are not the fault of this task.
      failed(c);
      if (!c.ok && !c.skipped && !first) { const now = failures(c.output); c.known = now.length > 0 && now.every((f) => this.before.includes(f)); }
      if (!c.ok && !c.skipped) c.early = !!await early(c);
      this.store.add('check', c);
      return c;
    });
  }

  async deliver() { const r = await this.repo.deliver(); this.store.add('delivered', r); return r; }
  async undo(id = this.state.delivered?.id) {
    if (!id || (this.state.delivered.id === id && this.state.delivered.undone)) throw new Error('There is nothing to take back.');
    const r = await this.repo.undo(id);
    this.store.add('undone', { id, ...r });
    return r;
  }

  async close() {
    this.closing = true;
    await this.stop();
    this.stopping = this.closed = true;
    this.abort.abort();
    for (const t of this.timers) clearTimeout(t);
    this.post.end();
    await Promise.all(Object.values(this.seats).flatMap((s) => [s.work.close(), s.desk.close()]));
    await Promise.allSettled([...this.side]);
    this.tools.disconnect(this);
    await this.store.close();
  }
}

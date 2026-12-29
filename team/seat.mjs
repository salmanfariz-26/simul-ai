// One ongoing conversation of an agent. Every agent has two: its workplace, where it builds, and its desk, where it
// answers, discusses and reviews at the same time. At one place only one thing happens at a time. When the user chose a
// lighter or a stronger model for some parts, that model has a conversation of its own at the same place.
import path from 'node:path';
import { secrets } from '../agents/guard.mjs';
import { MAKERS, needText, sameModel } from '../agents/models.mjs';
import { identities, needOf, turnModel, unsure } from './identity.mjs';
import { as, Lines, open as unmark } from './ledger.mjs';
import * as prompts from './prompts.mjs';

const sleep = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
const blank = (status, error) => ({ status, text: '', ...(error ? { error } : {}), usage: {}, ms: 0, actions: 0, refused: [] });
export const failed = (e) => blank('failed', { kind: e.kind || 'other', message: e.message, ...(e.until ? { until: e.until } : {}) });
// These troubles pass by themselves, or a new start of the program helps.
const PASSES = /^(busy|network|gone|late|lost|context|disk)$/;
const FAR_BACK = 12;
const AGAIN = {
  gone: 'The program stopped in the middle of your work and was started again.',
  late: 'Nothing happened for a long time, so the last step was stopped.',
  disk: 'The disk was full in the middle of your work. There is room again. Look first whether your last files were written completely.',
  other: 'The connection broke in the middle of your work.',
  new: 'Your earlier conversation cannot be continued, so this is a new one.',
  level: 'Another model began this and cannot go on. What it did so far is in your folder.',
};

export class Seat {
  constructor(team, agent, name) { Object.assign(this, { team, agent, name, level: '', used: 0, plans: null, jobs: [], session: null, running: false, task: null, fresh: null, back: {}, count: 0, when: new Map() }); }

  // A program that is only being started for later has nothing to do yet.
  get busy() { return (this.running && !this.warming) || this.jobs.some((j) => !j.warm); }
  get slot() { return this.level ? `${this.name}-${this.level}` : this.name; }
  get saved() { return this.team.state.agents[this.agent.id]?.sessions[this.slot]; }
  knows(what) { return !!this.saved?.knows.includes(what); }
  learn(...list) { const what = list.filter((w) => !this.knows(w)); if (what.length) this.team.store.add('knows', { agent: this.agent.id, seat: this.slot, what: what.length > 1 ? what : what[0] }); for (const w of list) this.when.set(w, this.count); }
  forgets(what) { this.team.store.add('forgot', { agent: this.agent.id, seat: this.slot, ...(what ? { what } : {}) }); if (!what) this.lines = new Lines(); }

  // Whether this conversation still has something that was told to it, so that naming it is enough. A program that
  // shortens a long conversation says so, and then everything is told again. Not every one does, so after many turns
  // it is told again too.
  has(what) { return this.knows(what) && this.count - (this.when.get(what) ?? 0) <= FAR_BACK; }

  // f has the conversation and its folder for itself until it ends. It gets turn(prompt, options). Urgent things go first.
  use(f, { priority = 0, warm = false } = {}) {
    return new Promise((resolve, reject) => {
      this.jobs.push({ f, priority, warm, resolve, reject });
      this.jobs.sort((a, b) => b.priority - a.priority);
      this.next();
    });
  }

  async next() {
    if (this.running || !this.jobs.length) return;
    this.running = true;
    const { f, warm, resolve, reject } = this.jobs.shift();
    this.warming = warm;
    try { resolve(await f((prompt, options) => this.turn(prompt, options), this)); } catch (e) { reject(e); }
    this.running = false;
    this.next();
  }

  async open() {
    const { team, agent, name, slot, level } = this, { settings: s } = team, own = s.levels[agent.id]?.[level] || {};
    if (this.session && !this.session.closed && this.opened === slot) return this.session;
    // The conversation of the other model is saved, and goes on when that model is needed again.
    await this.session?.closeSession().catch(() => {});
    if (this.token) team.tools.revoke(this.token);
    const seat = this;
    this.token = team.tools.grant({ team, agent: agent.id, seat: name, get task() { return seat.task; }, count: (kind, n) => { seat.back[kind] = (seat.back[kind] || 0) + n; } });
    const intro = unmark(prompts.brief({ me: agent, team: team.agents })), options = {
      cwd: name === 'work' ? await team.repo.workspace(agent.id) : team.repo.at(`${agent.id}-desk`).work, access: 'write',
      copy: { repo: team.repo, name: name === 'work' ? agent.id : `${agent.id}-desk`, project: path.basename(team.dir) },
      brief: intro.text, tools: { url: team.tools.url, token: this.token },
      ...(agent.far ? {} : { readable: [team.repo.copies] }), hosts: s.hosts, secrets: secrets(team.home, team.simulHome), web: s.web, model: own.model || s.models[agent.id], effort: own.effort || (own.model ? '' : s.efforts[agent.id]), paid: !!s.paid[agent.id],
    };
    const { saved } = this;
    let session = null;
    if (saved?.id) session = await agent.resumeSession(saved.id, options).catch((e) => { if (e.kind === 'lost') return null; throw e; });
    // The introduction is only sent to a new conversation, together with its first turn.
    if (!session) { session = await agent.createSession(options); this.fresh = intro.parts; this.lines = new Lines(); }
    this.lines ||= new Lines();
    const show = () => { const now = this.saved; if (now?.id !== session.id || now.model !== session.model || (name === 'work' && (team.state.agents[agent.id].model || '') !== (session.model || ''))) team.store.add('session', { agent: agent.id, seat: slot, id: session.id, model: session.model }); };
    session.on('event', (e) => { this.heard = Date.now(); if (e.type === 'model') { show(); this.strict(session); } else if (e.type === 'compact') this.forgets(); else team.hear(this, e); });
    Object.assign(this, { session, opened: slot, chosen: own.model ? '' : options.model || '' });
    show();
    for (const text of session.notes || []) team.tell(text, { agent: agent.id, once: true });
    return session;
  }

  // What is known about the model of this conversation right now. wanted: the one that the user chose, or ''.
  model(session = this.session) { const { settings: s } = this.team, { id, family } = this.agent; return { title: this.agent.title, program: family || id, need: s.needs[family || id] || s.needs[id] || null, wanted: s.levels[id]?.[this.level]?.model || s.models[id] || '', configured: session?.model || '', told: !!session?.told }; }

  // When only the right model may work, a program that names another one is stopped before that one has done anything.
  strict(session) {
    const no = this.team.settings.strictModels && unsure({ ...this.model(session), before: true });
    if (no) { this.no = no; session.stop('stopped'); }
    return no;
  }

  // Tells the user what the models of the last turn show: another one than was asked for, one that is not what is needed
  // or that nobody knows, or two agents with models of the same maker, who see less than two different ones.
  look(r) {
    const { team, agent: { id, title } } = this, x = this.model(), t = turnModel({ ...x, model: r.model }), { run } = team.state;
    const to = t.ids.find((i) => sameModel(t.wanted, i) === false) || t.id, names = [...t.ids, ...t.helpers].join(' and ');
    if (t.state === 'fallback' && !run.fallbacks.some((f) => f.agent === id && f.to === to && f.from === t.wanted)) {
      team.store.add('fallback', { agent: id, from: t.wanted, to, by: 'service', why: 'The service or its program decided that.' });
      team.tell(`${title} was set to the model ${t.wanted}, but ${to} answered. That was decided by the service, not by simul ai.`, { agent: id, level: 'warn', once: true });
    }
    if (t.met === false) team.tell(`${title} should use ${needText(t.need)}, but ${names} worked. It goes on, and the report says so.`, { agent: id, level: 'warn', once: true });
    else if (t.open && t.id) team.tell(`${title} should use ${t.need.model ? needText(t.need) : `"${t.wanted}"`}, but ${t.open} It counts as not checked.`, { agent: id, level: 'warn', once: true });
    else if (t.met === null && t.id) team.tell(`${title} works with ${names}. simul ai does not know this name, so it cannot tell whether that is ${needText(t.need)}. It counts as not checked.`, { agent: id, level: 'warn', once: true });
    const before = run.history.filter((h) => h.agent === id && h.wanted === x.wanted && /answer|program|call/.test(h.model?.from)).at(-2)?.model.id;
    if (t.state !== 'fallback' && /answer|program|call/.test(r.model?.from) && before && sameModel(before, t.id) === false) {
      team.store.add('fallback', { agent: id, from: before, to: t.id, by: 'service', why: 'It changed between two turns.' });
      team.tell(`${title} worked with ${before} before, and with ${t.id} now. simul ai did not change that.`, { agent: id, level: 'warn', once: true });
    }
    for (const { maker, agents } of identities(team.state).same) team.tell(`${agents.map((a) => team.title(a)).join(' and ')} both work with models of ${MAKERS[maker]} now. They are likely to make the same mistakes, so a review between them is worth less.`, { level: 'warn', once: true });
  }

  // Ends this conversation. The next turn starts a new one.
  async forget() { await this.session?.closeSession().catch(() => {}); this.session = null; this.team.store.add('session', { agent: this.agent.id, seat: this.slot, id: null }); }

  // One turn, with everything that can go wrong around it. prompt: a text, or a function that makes one from
  // { first: this conversation does not know the instruction of the user yet, known: it has worked on this task before,
  // news: messages that waited, knows(what), told: what it still has, see Memory.brief }.
  // level: '' for the usual model, or small or hard. once: an answer that comes too late is not waited for a second time.
  // asked: it was asked for this before and has to give it once more, because the first answer could not be used.
  // Gives the result with the level that was really used, and never throws.
  async turn(prompt, { task = null, what = '', ms, signal, level = '', once = false, asked = false } = {}) {
    const { team, agent, name } = this, { id } = agent, { settings: s, store } = team, news = [];
    let again = '', heard = false, r;
    this.level = level;
    for (let tries = 0; ;) {
      // Others may begin at the same moment, so the budget is looked at once more right before this turn counts.
      for (let may = ''; may !== 'go' && !team.stopping && !signal?.aborted;) {
        await team.gate();
        if (team.stopping || signal?.aborted || !team.within()) continue;
        this.task = task;
        may = team.budget.admit(this, what);
        if (may === 'skip') return { ...blank('stopped'), skipped: true };
        if (may === 'wait') await team.change();
      }
      if (team.stopping || signal?.aborted) { this.plans = null; return blank('stopped'); }
      team.hold(id);
      const me = team.state.agents[id], run = `run:${team.run?.id}`, part = `task:${team.run?.id}:${task}`;
      if (me.state !== 'ready') { this.plans = null; return failed(Object.assign(new Error(me.hint || `${agent.title} is not available.`), { kind: 'away' })); }
      this.task = task;
      store.add('turn', { agent: id, seat: name, task, what, ...(this.plans && team.budget.limit ? { expects: this.plans.tokens, known: this.plans.from } : {}), ...(asked ? { again: true } : {}), ...(this.level ? { model: team.modelOf(id, this.level) } : {}) });
      let sent = 0, parts = {}, repeated = 0;
      try {
        this.no = '';
        const session = await this.open(), first = !this.knows(run);
        if (this.strict(session)) throw Object.assign(new Error(this.no), { kind: 'strict' });
        const fresh = name === 'work' ? team.post.take(id, 'turn', task) : [];
        news.push(...fresh);
        // What this turn tells for the first time. It counts as known when the turn was really heard.
        const now = new Set(), told = { has: (k) => now.has(k) || this.has(k), add: (k) => now.add(k) };
        const say = (list) => as('messages', list.map((m) => team.post.format(m, id)).join('\n\n'));
        const whole = () => (typeof prompt === 'function' ? prompt({ first, known: this.knows(part), news: say(news), knows: (what) => this.knows(what), told }) : `${prompt}${news.length ? `\n\nNew messages for you:\n${say(news)}` : ''}`);
        const text = !again ? whole() : heard && !first ? `${again}${fresh.length ? `\n\nNew messages for you:\n${say(fresh)}` : ''}` : `${again}\n\n${whole()}`;
        // The first line always says what kind of work it is. Right after it comes once where this is.
        const place = this.has('place') ? '' : `\n\n${prompts.place({ team: team.agents, seat: name })}`;
        now.add('place');
        const plain = unmark(text.replace(/^[^\n]*/, (line) => line + place));
        this.count++;
        // The introduction goes with the first turn of a conversation, so it is counted there.
        parts = { ...this.fresh, ...plain.parts };
        sent = Object.values(parts).reduce((n, x) => n + x, 0);
        repeated = this.lines.again(plain.text);
        this.fresh = null;
        r = await this.watch(session, plain.text, { signal: signal ? AbortSignal.any([signal, team.abort.signal]) : team.abort.signal, ms: ms || (name === 'work' ? s.turnMs : s.deskMs), task: task ? `${team.run.id}:${task}` : '' });
        // What another model said is not used, also when it was only seen afterwards.
        const no = this.no || (s.strictModels && r.status !== 'stopped' && !r.error && unsure({ ...this.model(session), model: r.model }));
        if (no) r = { ...r, status: 'failed', text: '', error: { kind: 'strict', message: no } };
        if (r.status === 'done' || r.actions) { heard = true; this.learn(run, ...(task ? [part] : []), ...now); }
      } catch (e) { r = failed(e); }
      this.used = 0;
      this.plans = null;
      store.add('turn-end', { agent: id, seat: name, task, status: r.status, usage: r.usage, ...(r.reported ? { reported: r.reported } : {}), ...(r.untold ? { untold: true } : {}), ms: r.ms, sent, repeated, parts: { ...parts, ...this.back }, ...(r.model ? { model: r.model } : {}), wanted: this.model().wanted, configured: this.model().configured, told: this.model().told, need: needOf(this.model()), ...(r.error ? { error: r.error } : {}) });
      this.back = {};
      if (r.model) this.look(r);
      this.task = null;
      team.measure(id);
      r.level = this.level;
      if (r.status !== 'failed') return r;
      const { kind, message, until } = r.error;
      // The lighter or stronger model cannot be used. That is no reason to stop, because the usual one can do it too.
      if (this.level && /^(model|limit|other)$/.test(kind) && !s.strictModels) {
        team.flat.add(`${id} ${this.level}`);
        store.add('fallback', { agent: id, from: team.modelOf(id, this.level), to: team.modelOf(id) || 'its usual model', by: 'simul', why: message });
        team.tell(`${agent.title} cannot use ${team.modelOf(id, this.level)} now, so its usual model does these parts too. ${message}`, { agent: id, level: 'warn' });
        again = heard ? prompts.goOn(AGAIN.level) : '';
        this.level = '';
        heard = false;
        continue;
      }
      // The same with the model that the user chose for everything, but only when the user agreed to that before. Who pays
      // does not change by it.
      if (kind === 'model' && this.chosen) {
        const own = this.chosen, go = !!s.instead[id] && !s.strictModels, others = await agent.listModels().catch(() => []), has = others.map((m) => m.name || m.id).filter((n) => n !== own).slice(0, 8).join(', ');
        this.chosen = '';
        const why = `${agent.title} cannot use the model "${own}" that you chose. ${message}`, more = has ? ` It has: ${has}.` : '';
        if (go) {
          store.add('fallback', { agent: id, from: own, to: 'its usual model', by: 'simul', why: `You allowed that. ${message}` });
          if (s.models[id] === own) { delete s.models[id]; delete s.efforts[id]; }
          team.tell(`${why} It goes on with its usual model, as you decided.${more}`, { agent: id, level: 'warn', once: true });
          await this.session?.closeSession().catch(() => {});
          this.session = null;
          again = '';
          continue;
        }
        team.away(id, 'broken', `${why}${more}`);
        return r;
      }
      if (kind === 'limit') team.away(id, 'limit', message, until);
      else if (kind === 'signin') team.away(id, 'signin', message);
      else if (kind === 'model' || kind === 'strict') team.away(id, 'broken', message);
      else if (kind === 'offline') team.away(id, 'offline', message);
      else if (kind === 'disk' && agent.far) team.away(id, 'broken', `The disk of ${agent.computer.name} is full.`);
      if (kind === 'lost' || kind === 'context') await this.forget();
      if (!PASSES.test(kind) || tries >= s.retryMs.length || (once && kind === 'late')) return r;
      again = /lost|context/.test(kind) ? prompts.goOn(AGAIN.new) : /gone|late|disk/.test(kind) ? prompts.goOn(AGAIN[kind]) : heard ? prompts.goOn(AGAIN.other) : '';
      store.add('retry', { agent: id, seat: name, task, kind, text: message, try: tries + 1 });
      await sleep(s.retryMs[tries++], team.abort.signal);
    }
  }

  // A program that shows no sign of life for a long time is stopped, and asked to go on.
  async watch(session, text, options) {
    this.heard = Date.now();
    const { quietMs } = this.team.settings;
    const dog = setInterval(() => { if (Date.now() - this.heard > quietMs) session.stop('late'); }, Math.min(quietMs / 4, 15e3));
    dog.unref?.();
    try { return await session.executeTask(text, options); } finally { clearInterval(dog); }
  }

  async close() { if (this.token) this.team.tools.revoke(this.token); await this.session?.closeSession().catch(() => {}); this.session = null; }
}

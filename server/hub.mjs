// What stands between the page and the teams: the coding agents on this computer, the projects, and which team is at
// work. Nothing starts here by itself, and no AI is asked anything until the user starts a project or a test.
import { existsSync, promises as fs } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { REGISTRIES } from '../agents/guard.mjs';
import { AGENTS, Roster } from '../agents/index.mjs';
import { cleanNeed } from '../agents/models.mjs';
import { Practice } from '../agents/practice.mjs';
import { openBox } from '../box/box.mjs';
import { play, REQUEST } from '../example/team.mjs';
import { replaceFile } from '../files.mjs';
import { Computers } from '../link/computers.mjs';
import { Helper } from '../link/helper.mjs';
import { readInvitation } from '../link/invite.mjs';
import { Record } from '../team/record.mjs';
import { Checks } from '../team/checks.mjs';
import { recommend } from '../team/advice.mjs';
import { History } from '../team/history.mjs';
import { MODES } from '../team/modes.mjs';
import { Repo } from '../team/repo.mjs';
import { report } from '../team/report.mjs';
import { empty, reduce } from '../team/state.mjs';
import { Team } from '../team/team.mjs';
import { asked } from '../team/budget.mjs';
import { Tools } from '../team/tools.mjs';
import { firstLine } from '../team/words.mjs';
import { projectFolder } from './folder.mjs';
import { inTerminal } from './terminal.mjs';

// Events that only simul ai itself needs, or that are shown somewhere else than in the story of the project.
const QUIET = /^(knows|session|action|say|refused|turn|turn-end|limits|settled|interface-read|steps|took)$/;
const DEPTHS = ['auto', 'fast', 'deep'];
const number = (x, low, high, usual) => Math.min(high, Math.max(low, Math.round(Number(x)) || usual));
// Tokens for one instruction. Less than ten thousand would stop the work before it begins, and 0 means no limit.
const tokensOf = (x) => (Number(x) > 0 ? number(x, 1e4, 1e10, 0) : 0);
// The name of a model or of an effort. It becomes an argument of a program, so nothing else is let through.
const nameOf = (what, x = '') => { if (typeof (x ?? '') !== 'string' || !/^[\w.:/[\]-]{0,100}$/.test(x || '')) throw new Error(`This is not the name of a ${what}.`); return x || ''; };
const read = (file) => fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);

// home: the folder of simul ai. keys: the API keys the user saved, for those who want to pay that way.
// pace: how slowly the practice team works, so that people can follow it. link: how computers find each other.
// told: hears how a project stands, whenever that changes. lookMs: how often it looks whether a sign-in is done.
export class Hub {
  static async open({ home, userHome = homedir(), env = process.env, keys = {}, kinds = AGENTS, folders = true, checks, pace = 3 / (Number(env.SIMUL_PRACTICE_SPEED) || 1), idleMs = 5 * 60e3, link = {}, told = () => {}, platform = process.platform, lookMs = 4000 }) {
    const h = new Hub();
    Object.assign(h, { home, userHome, env, platform, keys, kinds, pace, idleMs, lookMs, told, work: path.join(home, '_teams'), teams: new Map(), last: new Map(), opening: new Map(), watchers: new Map(), asked: new Map(), peeks: new Map(), pages: new Set(), own: null });
    const state = path.join(home, '.agents');
    await fs.mkdir(state, { recursive: true, mode: 0o700 });
    h.file = path.join(state, 'choices.json');
    h.choices = await read(h.file) || {};
    h.roster = new Roster({ home: userHome, state, env, keys, choices: h.choices, folders, kinds, platform });
    h.record = await new Record(path.join(home, '.team-record.json')).load();
    h.history = await new History(path.join(home, '.team-runs.json')).load();
    h.tools = new Tools({ handlers: {} });
    h.server = http.createServer((q, r) => h.tools.serve(q, r));
    await new Promise((ok, no) => { h.server.once('error', no); h.server.listen(0, '127.0.0.1', ok); });
    h.tools.url = `http://127.0.0.1:${h.server.address().port}/mcp`;
    // Other computers that help this one, and the one that this one helps. It lends its own agents only.
    const crew = {
      look: async () => { await h.inspect(); return h.own.map((a) => h.show(a)); }, agent: (id) => (h.choices[id]?.use === false ? null : h.mine(id)), models: (id) => h.models(id), test: (id, o) => h.test(id, o), paid: (id) => h.paid(id),
    };
    h.computers = await Computers.open({ ...link, state, tools: h.tools });
    h.computers.on('change', (id) => { h.moved(id); h.news(); });
    h.helper = await Helper.open({ ...link, state, lent: path.join(home, '_lent'), crew, home: userHome, simulHome: home });
    h.helper.on('change', () => h.news());
    await h.computers.start().catch((e) => { h.shut = e.message; });
    // The locked box for the tests of the projects is proven once, at the start. Nobody has to wait for it here.
    h.checks = checks || null;
    h.testing = null;
    h.box = checks ? Promise.resolve(null) : openBox({ home: userHome }).then((box) => { h.checks = new Checks({ box, hosts: REGISTRIES }); h.testing = { ok: box.ok, why: box.why || '', detail: box.detail || '' }; return box; });
    return h;
  }

  // ---- the agents ----

  // The agents of this computer, and those of the other computers that are connected now. Nothing before the first look.
  get seen() { return this.own && [...this.own, ...this.computers.agents()].map((a) => this.show(a)); }

  // Looks at the programs again. That asks them about themselves and never a model, so it costs nothing.
  async look(only) {
    const far = only && this.computers.agent(only);
    await Promise.all([!far && this.inspect(only), (far || !only) && this.computers.look(far?.computer.id)]);
    return only ? this.seen.filter((a) => a.id === only) : this.seen;
  }

  // The programs of this computer. Several who ask at the same time get the same answer.
  async inspect(only) {
    // Before the first look nobody is known, and one alone would look like the whole team.
    if (!this.own) only = undefined;
    const key = only || 'all';
    if (!this.asked.has(key)) this.asked.set(key, this.roster.look(only, () => { if (!this.own) this.news(); }).finally(() => this.asked.delete(key)));
    await this.asked.get(key);
    this.changed();
  }

  // Something is different about the agents here. The page hears it, and the computer that this one helps.
  changed() {
    this.own = this.kinds.map((K) => this.roster.seen.get(K.id)?.info).filter(Boolean);
    this.helper.news(this.own.map((a) => this.show(a))).catch(() => {});
    this.news();
  }

  mine(id) { return this.roster.usable().find((a) => a.id === id) || null; }
  // Paying for every use was agreed to for a sign-in that is paid like that. It is no word about paid extras of a plan.
  paid(id) { return !!this.choices[id]?.paid && this.roster.seen.get(id)?.info.pays === 'key'; }

  // What is known about an agent since simul ai was opened. answered: the last model that really answered, and how that
  // is known. health: whether the last contact went well.
  remember(id, what) { this.last.set(id, { ...this.last.get(id), ...what }); this.news(); }

  // need: what its model has to be, when the user wants something else than usual. small and hard: another model for small and for hard parts, when the user wants that. instead: whether the agent goes
  // on with its usual model when the chosen one cannot be used.
  show(info) { const none = { model: '', effort: '' }, { use = true, model = '', effort = '', paid = false, instead = false, small = none, hard = none, need = null } = this.choices[info.id] || {}; const { answered = null, health = null } = this.last.get(info.id) || {}; return { ...info, capabilities: info.capabilities || this.kinds.find((K) => K.id === info.id)?.prototype.getCapabilities() || {}, use, model, effort, paid, instead, small, hard, need, answered, health }; }

  known(id) { if (!this.kinds.some((K) => K.id === id) && !this.computers.agent(id)) throw new Error(`There is no agent called "${id}".`); return id; }

  async choose(id, changes) {
    this.known(id);
    if (!this.own && this.asked.size) await this.inspect();
    const old = this.choices[id] || {}, now = { ...old }, far = this.computers.agent(id);
    if (far && ['pay', 'paid', 'path'].some((k) => k in changes)) throw new Error(`Which program is used and who pays for it is decided on ${far.computer.name} itself.`);
    if ('use' in changes) now.use = !!changes.use;
    for (const k of ['model', 'effort']) if (k in changes) now[k] = nameOf(k, changes[k]);
    for (const k of ['small', 'hard']) if (k in changes) { if (typeof changes[k] !== 'object') throw new Error('This is not the name of a model.'); now[k] = { model: nameOf('model', changes[k]?.model), effort: nameOf('effort', changes[k]?.effort) }; }
    for (const k of ['paid', 'instead']) if (k in changes) now[k] = !!changes[k];
    if ('need' in changes) now.need = cleanNeed(changes.need);
    if ('path' in changes) now.path = String(changes.path || '').trim();
    if ('pay' in changes) {
      if (!/^(plan|key)$/.test(changes.pay)) throw new Error('An agent is paid with your plan or with a key.');
      if (changes.pay === 'key' && !this.keys[this.roster.keyName(id)]) throw new Error('There is no key saved for this agent yet.');
      now.pay = changes.pay;
    }
    this.choices[id] = now;
    this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(() => replaceFile(this.file, JSON.stringify(this.choices), 0o600));
    try { await this.saving; } catch (e) { if (this.choices[id] === now) this.choices[id] = old; throw e; }
    if (!far && (['pay', 'paid', 'path'].some((k) => old[k] !== now[k]) || !this.roster.seen.has(id))) await this.inspect(id); else this.changed();
    return this.seen.find((a) => a.id === id);
  }

  async models(id) { return (this.computers.agent(this.known(id)) || this.roster.agent(id))?.listModels() || []; }
  // The programs take the name of any model and only fail when it is used, so one that is not on their list is pointed out.
  async test(id, { talk = false } = {}) {
    const r = await (this.computers.agent(this.known(id)) || { test: (o) => this.roster.test(id, { ...o, model: this.choices[id]?.model, effort: this.choices[id]?.effort }) }).test({ talk: !!talk }), own = this.choices[id]?.model, bad = r.steps?.find((s) => !s.ok);
    this.remember(id, { health: { ok: !!r.ok, at: Date.now(), why: bad ? bad.why || '' : '' }, ...(r.ok && talk && r.model ? { answered: { ...r.model, at: Date.now() } } : {}) });
    const list = own ? await this.models(id).catch(() => []) : [];
    if (list.length && !list.some((m) => m.id === own || m.full === own)) r.notes = [...(r.notes || []), `"${own}" is not on the list of models that this program gives. On it are: ${list.map((m) => m.name || m.id).join(', ')}.`];
    return r;
  }

  // Opens the sign-in of the agent's own program in a window, or its update. After that it looks by itself whether the
  // agent is ready, for as long as somebody needs for that.
  async signin(id) {
    if (!this.kinds.some((K) => K.id === id)) throw new Error(this.computers.agent(id) ? `Sign in on ${this.computers.agent(id).computer.name} itself.` : `There is no agent called "${id}".`);
    const [a] = this.own?.filter((x) => x.id === id) || await this.look(id);
    if (!a?.path) throw new Error(a?.hint || 'This agent is not installed on this computer.');
    if (!a.command) throw new Error(a.state === 'ready' ? `${a.title} is ready already.` : a.hint);
    const [, ...args] = a.command.split(' '), dir = path.join(this.home, '.agents');
    await inTerminal({ file: a.path, args, about: a.state === 'old' ? `This updates ${a.title}.` : `This is the sign-in of ${a.title}. It opens a page in your browser.`, dir, env: this.env, platform: this.platform });
    clearInterval(this.signing?.get(id));
    const end = Date.now() + 15 * 60e3, timer = setInterval(async () => {
      await this.inspect(id).catch(() => {});
      if (this.closed || Date.now() > end || !this.own.find((x) => x.id === id)?.command) clearInterval(timer);
    }, this.lookMs);
    timer.unref();
    (this.signing ||= new Map()).set(id, timer);
  }

  // ---- other computers ----

  // Computers are only connected by somebody who carries an invitation from one to the other.
  link() { return { name: this.computers.name, computers: this.computers.list(), invitation: this.computers.invitation, helps: this.helper.status(), trouble: this.shut || '' }; }
  async invite() { return this.computers.invite(); }
  async uninvite() { await this.computers.uninvite(); }
  async remove(id) { await this.computers.remove(id); }
  async leave() { await this.helper.leave(); }
  async join(line) {
    if (readInvitation(line).identity === this.computers.invited?.identity) throw new Error('This invitation is from this computer. Paste it into simul ai on the other one.');
    await this.helper.join(line);
  }

  // Tells the first page how everything is, now and whenever an agent or a computer comes, goes or changes.
  follow(push) { this.pages.add(push); push(this.how()); return () => { this.pages.delete(push); }; }
  // found: those that the first look has found so far. The others are still being looked for.
  how() { return { type: 'agents', agents: this.seen, ...(this.own ? {} : { found: this.kinds.map((K) => this.roster.seen.get(K.id)?.info).filter(Boolean).map((a) => this.show(a)) }), link: this.link() }; }
  news() { if (this.pages.size && !this.closed) { const now = this.how(); for (const push of this.pages) push(now); } }

  // A computer came or went, or its agents changed. The teams that are at work go on with those who are there.
  moved(id) {
    for (const team of this.teams.values()) for (const a of team.agents) if (a.far && a.computer.id === id) this.place(team, a);
  }
  place(team, a) {
    const { state } = team.state.agents[a.id], { connected } = a.computer, now = connected ? a.info.state : 'offline';
    if (now === 'ready') { if (state === 'offline') team.back(a.id); } else if (now && /^(ready|offline)$/.test(state)) team.away(a.id, now, connected ? a.info.hint : `${a.computer.name} is not connected.`, a.info.until);
  }

  // ---- the projects ----

  dir(id) { return /^[a-z0-9][a-z0-9-]{0,80}$/.test(id || '') ? path.join(this.work, id) : null; }
  async about(id) { const dir = this.dir(id), p = dir && await read(path.join(dir, 'project.json')); if (!p) throw Object.assign(new Error('There is no project with this name.'), { status: 404 }); return p; }
  async keep(p) { await replaceFile(path.join(this.dir(p.id), 'project.json'), JSON.stringify(p, null, 1)); return p; }

  async projects() {
    const list = await Promise.all((await fs.readdir(this.work).catch(() => [])).map((id) => this.about(id).catch(() => null)));
    return list.filter(Boolean).map(({ id, title, folder, practice, agents, last }) => {
      const run = this.teams.get(id)?.run, state = run?.state || last?.state || '';
      return { id, kind: 'team', title, folder, practice: !!practice, agents, at: last?.at || 0, text: last?.text || '', state: !run && /running|paused/.test(state) ? 'stopped' : state };
    }).sort((a, b) => b.at - a.at);
  }

  async start({ request, folder, mode = 'auto', to = null, agents, practice = false, turns, tokens, reserve, depth, roles, reviewers, strict = false, strictModels = false, budget, title }) {
    request = practice ? REQUEST : String(request || '').trim();
    if (!request) throw new Error('Say what the team should do.');
    // The practice project shows everything that a team can do, also what a small job does not need.
    if (practice) { mode = 'team'; depth = 'deep'; }
    if (!Object.hasOwn(MODES, mode)) throw new Error(`There is no way of working called "${mode}".`);
    const real = practice ? null : await projectFolder(folder, this), team = practice ? Object.keys(this.practice()) : await this.choice(agents);
    const settings = { turns: number(turns, 5, 1000, 150), tokens: tokensOf(tokens), reserve: number(reserve, 0, 90, 0), depth: DEPTHS.includes(depth) ? depth : 'auto', reviewers: [...new Set([].concat(reviewers || []))].filter((id) => team.includes(id)), strict: strict === true, strictModels: !practice && strictModels === true, budget: practice ? {} : asked(budget || {}), roles: Object.fromEntries(Object.entries(roles || {}).filter(([kind, id]) => /^\w{1,20}$/.test(kind) && team.includes(id))) };
    let p = real && (await Promise.all((await this.projects()).map((x) => this.about(x.id)))).find((x) => x.folder === real);
    if (p) await this.close(p.id, true);
    else {
      const short = title || (practice ? 'Task manager' : firstLine(request));
      const slug = (real ? path.basename(real) : short).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';
      await fs.mkdir(this.work, { recursive: true });
      // Who makes the folder has the name. So two projects that begin at the same moment never get the same one.
      const free = (id) => !existsSync(path.join(this.home, id)) && fs.mkdir(path.join(this.work, id)).then(() => true, (e) => { if (e.code !== 'EEXIST') throw e; });
      let id = slug;
      for (let n = 2; !await free(id); n++) id = `${slug}-${n}`;
      p = { id, title: real ? path.basename(real) : short, folder: real || path.join(this.home, id), created: Date.now(), practice };
      if (!real) await fs.mkdir(p.folder);
    }
    await this.keep({ ...p, agents: team, settings });
    try { await (await this.team(p.id)).start({ request, mode, to }); } catch (e) {
      // Nothing has begun, so nothing of a new project stays behind. A folder with something in it is never removed.
      if (!p.last) { await this.close(p.id); await fs.rm(this.dir(p.id), { recursive: true, force: true }); if (!real) await fs.rmdir(p.folder).catch(() => {}); }
      throw e;
    }
    return p.id;
  }

  // Which way of working fits this task, and why. It only reads what is known already, so it costs nothing.
  async advice({ request, folder, agents, roles, reserve, depth }) {
    request = String(request || '').trim();
    if (!request) throw new Error('Say what the team should do.');
    const real = await projectFolder(folder, this).catch(() => null), files = real ? (await fs.readdir(real).catch(() => [])).filter((f) => !/^(\.git|node_modules|\.DS_Store)$/.test(f)).length : 0;
    const all = (this.seen || []).filter((a) => (agents?.length ? agents.includes(a.id) : a.use)), family = (id) => all.find((a) => a.id === id)?.family || id;
    return recommend({ request, files, agents: all, history: this.history.list, rate: (id, kind) => this.record.rate(family(id), kind), time: (id, kind) => this.record.time(family(id), kind), roles: roles || {}, reserve: number(reserve, 0, 90, 0), depth: DEPTHS.includes(depth) ? depth : 'auto' });
  }

  // Who works in a new project: those that the user picked, all of them ready to work.
  async choice(agents) {
    const all = this.seen || await this.look(), lost = (agents || []).filter((id) => !all.some((a) => a.id === id));
    if (lost.length) throw new Error(`${lost.map((id) => this.computers.agent(id)?.title || id).join(' and ')} is not there right now.`);
    const picked = agents?.length ? all.filter((a) => agents.includes(a.id)) : all.filter((a) => a.use), not = picked.filter((a) => a.state !== 'ready');
    if (agents?.length ? not.length : picked.length === not.length) throw new Error(`${agents?.length ? '' : 'No agent is ready to work. '}${(not.length ? not : all).map((a) => a.hint).filter(Boolean).join(' ')}`.trim() || 'Choose at least one agent.');
    return picked.filter((a) => a.state === 'ready').map((a) => a.id);
  }

  practice() { return Object.fromEntries(this.kinds.map((K) => [K.id, new Practice({ id: K.id, title: K.title, play, speed: this.pace })])); }

  // The team of a project, ready for the next instruction. It is only opened when it has something to do.
  async team(id) {
    const p = await this.about(id);
    if (this.teams.has(id)) return this.teams.get(id);
    if (!this.opening.has(id)) this.opening.set(id, this.gather(p).finally(() => this.opening.delete(id)));
    // Somebody may just be taking the result back. Then the team comes together right after that.
    return await this.opening.get(id) || this.team(id);
  }

  async gather(p) {
    let agents;
    if (p.practice) { const all = this.practice(); agents = p.agents.map((a) => all[a]); }
    else {
      if (!this.own) await this.look();
      // One on another computer belongs to the team also while that computer is not connected. It can come back any time.
      agents = p.agents.map((a) => this.mine(a) || this.computers.agent(a)).filter((a) => a && !(a.far && a.computer.connected && a.info.state !== 'ready'));
      if (!agents.length) throw new Error(`None of the agents of this project is ready to work. ${this.seen.filter((a) => p.agents.includes(a.id)).map((a) => a.hint).join(' ')}`);
    }
    await this.box;
    const pick = (k) => Object.fromEntries(agents.map((a) => [a.id, this.choices[a.id]?.[k]]).filter(([, v]) => v));
    const levels = Object.fromEntries(agents.map((a) => [a.id, Object.fromEntries(['small', 'hard'].map((k) => [k, this.choices[a.id]?.[k]]).filter(([, m]) => m?.model || m?.effort))]));
    const paid = Object.fromEntries(agents.filter((a) => !a.far && this.paid(a.id)).map((a) => [a.id, true]));
    const team = await Team.open({
      dir: this.dir(p.id), project: p.folder, title: p.title, agents, tools: this.tools, checks: this.checks, record: p.practice ? null : this.record, history: p.practice ? null : this.history, home: this.userHome, simulHome: this.home,
      settings: { ...p.settings, ...(p.practice ? {} : { models: pick('model'), efforts: pick('effort'), levels, paid, instead: pick('instead'), needs: pick('need') }) },
    });
    // What each plan has left is known before anybody works. During the work the programs tell it themselves.
    for (const { id } of agents) { const u = this.seen?.find((a) => a.id === id)?.usage; if (!p.practice && u?.windows?.length) team.store.add('limits', { agent: id, plan: u.plan || '', reached: !!u.reached, windows: u.windows }); }
    this.teams.set(p.id, team);
    for (const a of agents) if (a.far) this.place(team, a);
    team.store.on('event', (e) => {
      for (const w of this.watchers.get(p.id) || []) w(e);
      if (e.type === 'run' || e.type === 'run-state') this.note(p.id, team);
      if (e.type === 'turn-end' && !p.practice && e.status !== 'stopped') this.remember(e.agent, { health: { ok: e.status === 'done', at: e.at, why: e.error?.message || '' }, ...(e.status === 'done' && e.model ? { answered: { ...e.model, at: e.at } } : {}) });
    });
    for (const w of this.watchers.get(p.id) || []) w(this.hello(p, team.store));
    return team;
  }

  // ---- what the user does with a project ----

  // The team that is at work now. When it is not, "why" says what that means.
  at(id) { const team = this.teams.get(id); if (!team?.working) throw new Error('The team is not working right now.'); return team; }
  async pause(id) { this.at(id).pause(); }
  async stop(id) { await this.teams.get(id)?.stop(); }
  async resume(id) { await (await this.team(id)).resume(); }
  async allow(id, { turns, tokens, reserve }) {
    const more = { ...(tokens ? { tokens: tokensOf(tokens) } : {}), ...(reserve === undefined ? {} : { reserve: number(reserve, 0, 90, 0) }) };
    await (await this.team(id)).allow(turns || !Object.keys(more).length ? { ...more, turns: number(turns, 5, 1000, 50) } : more);
  }

  // To a team that works, it is a wish for the work. To one that has finished, it is the next instruction.
  async say(id, { to = 'all', text, mode }) {
    const team = await this.team(id);
    if (!team.working && mode && Object.hasOwn(MODES, mode)) return team.start({ request: text, mode, to: to === 'all' ? null : to });
    return team.say({ to, text });
  }

  // A file that was kept from the agents. It can be given to them at any time, also in the middle of the work.
  async share(id, { path: file }) { const team = this.teams.get(id); await (team ? team.share(String(file)) : this.alone(id, (t) => t.share(String(file)))); }

  // Whether two agents of a project may write to each other.
  async connect(id, { a, b, on }) { const team = this.teams.get(id), f = (t) => t.link({ a, b, on }); await (team ? f(team) : this.alone(id, f)); }

  async undo(id) { await this.alone(id, (team) => team.undo()); }
  async deliver(id) { await this.alone(id, (team) => team.deliver()); }

  // Something that needs the project and nobody of the team.
  async alone(id, f) {
    const p = await this.about(id), now = this.teams.get(id) || await this.opening.get(id);
    if (now?.working) throw new Error('The team is still working on this project. Stop it first.');
    if (now) return f(now);
    const job = (async () => {
      const team = await Team.open({ dir: this.dir(id), project: p.folder, agents: [], tools: this.tools, home: this.userHome, simulHome: this.home });
      try { await f(team); for (const w of this.watchers.get(id) || []) w(this.hello(p, team.store)); } finally { await team.close(); }
    })();
    this.opening.set(id, job.then(() => null, () => null).finally(() => this.opening.delete(id)));
    return job;
  }

  // Keeps in a small file how the project stands, and sends the programs home when there is nothing to do.
  note(id, team) {
    const { run } = team, { state, why, text, mode } = run;
    this.noting = (this.noting || Promise.resolve()).then(async () => {
      const p = await this.keep({ ...await this.about(id), last: { state, text, request: run.request, at: run.ended || run.started } });
      this.told({ id, way: `team/${id}`, title: p.title, state, why, text, mode });
    }).catch(() => {});
    clearTimeout(team.leave);
    if (!team.working) { team.leave = setTimeout(() => this.idle(id), this.idleMs); team.leave.unref?.(); }
  }

  // What is finished leaves no copies on other computers. They get new ones when the user wants more.
  async idle(id) {
    const team = this.teams.get(id);
    if (!team || team.working) return;
    await this.close(id);
    if (team.run?.state === 'done') this.computers.forget(id);
  }

  // Without an id everything is closed, because simul ai ends.
  async close(id, wait = false) {
    if (id) {
      const team = this.teams.get(id);
      if (!team) return;
      if (wait && team.working) throw new Error('The team is still working on this project. Stop it first, or say there what you want to add.');
      this.teams.delete(id);
      for (const key of this.peeks.keys()) if (key.startsWith(`${id} `)) this.peeks.delete(key);
      clearTimeout(team.leave);
      await team.close();
      await this.noting;
      return;
    }
    if (this.closed) return;
    this.closed = true;
    for (const timer of this.signing?.values() || []) clearInterval(timer);
    await Promise.all([...this.teams.keys()].map((x) => this.close(x)));
    await Promise.all([this.helper.close(), this.computers.close()]);
    await Promise.all([this.saving, this.record.saving, this.history.saving].map((p) => p?.catch(() => {})));
    await this.box;
    await this.checks?.close?.();
    this.server.close();
    this.server.closeAllConnections();
  }

  // ---- watching ----

  hello(p, { state, n, all }) {
    const feed = all.filter((e) => !QUIET.test(e.type)), doings = all.filter((e) => /^(say|action|refused|turn|turn-end|retry)$/.test(e.type)).slice(-900);
    return { type: 'hello', id: p.id, title: p.title, folder: p.folder, practice: !!p.practice, settings: p.settings, n, state, feed, doings };
  }

  // Tells everything that happens in a project from now on, beginning with how it is. A project without a team at
  // work is only read. Gives a function that ends the watching.
  async watch(id, push) {
    const p = await this.about(id), list = this.watchers.get(id) || new Set();
    this.watchers.set(id, list.add(push));
    const team = this.teams.get(id);
    push(this.hello(p, team ? team.store : await this.past(id)));
    return () => { list.delete(push); if (!list.size && this.watchers.get(id) === list) this.watchers.delete(id); };
  }

  // ---- looking into the work ----

  async repo(id) { const p = await this.about(id); return this.teams.get(id)?.repo || Repo.open({ dir: this.dir(id), project: p.folder }); }
  async state(id) { return (this.teams.get(id) || await this.past(id)).state; }

  // The copy of an agent as it is at this moment. When several parts of the page ask at once, it is only made once.
  peek(id, repo, agent) {
    const key = `${id} ${agent}`, old = this.peeks.get(key);
    if (old && Date.now() - old.at < 1500) return old.commit;
    const commit = repo.peek(agent);
    this.peeks.set(key, { at: Date.now(), commit });
    return commit;
  }

  // What the last run came to, or null when there was none. See team/report.mjs.
  async report(id) { await this.about(id); const team = this.teams.get(id); return report(team ? team.store.events() : (await this.past(id)).all); }

  // Which of these files are in the folder of the user.
  async delivered(p, files) { const there = await Promise.all(files.map((f) => fs.stat(path.join(p.folder, f)).then((s) => s.isFile(), () => false))); return files.filter((_, i) => there[i]); }

  // What each agent was good at so far, by the results in real projects.
  results() { return { ...this.record.rows }; }

  async past(id) {
    const state = empty(), all = [];
    for (const line of (await fs.readFile(path.join(this.dir(id), 'events.jsonl'), 'utf8').catch(() => '')).split('\n')) {
      let e;
      try { e = JSON.parse(line); } catch { break; }
      all.push(e);
      reduce(state, e);
    }
    if (/running|paused/.test(state.run?.state)) reduce(state, { type: 'run-state', at: all.at(-1).at, state: 'stopped', text: 'simul ai was closed in the middle of the work. You can continue it.' });
    return { state, all, n: all.at(-1)?.n || 0 };
  }
}

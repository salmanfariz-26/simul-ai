// From a board of tasks to one project. Every task goes its own way: build, bring together, test, review, fix, merge.
// All of them go at the same time. An agent builds one task at a time, and while others check that task, it already
// builds the next one. Plain code moves the tasks; the agents only do what needs thinking.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { clip, kindOf } from '../agents/session.mjs';
import { parseJSON } from '../files.mjs';
import * as prompts from './prompts.mjs';
import { fingerprint, judge, quorum, readReview, says, writers } from './review.mjs';
import { failed } from './seat.mjs';
import { checkPlan, chooseAgent, covers, failing, OVER, same } from './tasks.mjs';
import { short } from './words.mjs';

// Lists that a package manager writes by itself. Thousands of lines, of which nobody reads more than what package.json says.
const WRITTEN = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/;
const DIFF = 60000; // how many characters of changes a prompt shows; the rest is read in the folder

// ---- who does what next ----

export async function build(team) {
  const going = new Map(), { board } = team;
  while (!team.stopping) {
    board.refresh();
    for (let next; (next = pick(team, going));) {
      const { t, who, why } = next, way = new Way(team, t.id);
      const p = way.run(who, why).catch((e) => { if (!team.stopping) way.broke(e); }).finally(() => { going.delete(t.id); team.emit('change'); });
      going.set(t.id, p);
    }
    if (!active(team, going)) {
      // What is left is not enough to build a part and to check it too, so nothing new begins.
      const held = team.stopping ? [] : board.ready().filter((t) => { const who = team.builders(t.not); return who.length && !who.some((a) => team.budget.may(t, a.id, true)); });
      if (held.length) { await team.budget.short(held); continue; }
      if (going.size) { await team.change(); continue; }
      if (board.over || team.available().length || !await team.someone()) break;
      continue;
    }
    await team.change();
  }
  await Promise.all(going.values());
}

// Whether somebody still does something. A part that only waits for another one keeps nobody from beginning that one.
const active = (team, going) => [...going.keys()].some((id) => !team.state.tasks[id].held);

function pick(team, going) {
  const { board, state } = team, { roles } = team.settings;
  const mine = (id) => [...going.keys()].map((t) => state.tasks[t]).filter((t) => t.owner === id);
  const builds = (id) => team.seats[id].work.busy || mine(id).some((t) => /^(RUNNING|RETRYING|CHANGES_REQUIRED)$/.test(t.state));
  const ready = board.ready().filter((t) => !going.has(t.id));
  const free = (t) => team.builders(t.not).filter((a) => !builds(a.id) && mine(a.id).length < 3 && team.budget.may(t, a.id, !active(team, going)));
  const own = ready.find((t) => free(t).some((a) => a.id === t.owner));
  if (own) return { t: own, who: own.owner, why: '' };
  // Nobody who is free has a task of their own left, so they help with the tasks of the others.
  for (const t of ready) {
    const wish = roles[t.kind];
    // Its own developer could begin, and only the budget says not yet. Somebody else would have to read into it first.
    if (active(team, going) && team.builders(t.not).some((a) => a.id === t.owner) && !builds(t.owner) && !team.budget.may(t, t.owner)) continue;
    if (wish && !t.not?.includes(wish) && team.available().some((a) => a.id === wish)) continue;
    const built = t.kind === 'tests' ? board.all.filter((o) => o.provides?.some((n) => t.uses.includes(n))).map((o) => o.owner) : [];
    const c = choose(team, t, free(t).filter((a) => !built.includes(a.id))) || (team.builders(built).length ? null : choose(team, t, free(t)));
    // Someone who is clearly better at this, by real results, is worth waiting for.
    const better = c && team.available(t.not).some((a) => a.id === t.owner) && (team.rate(t.owner, t.kind, t) ?? 0.5) - (team.rate(c.id, t.kind, t) ?? 0.5) > 0.25;
    if (c && !better) return { t, who: c.id, why: c.why };
  }
  return null;
}

function choose(team, t, agents) {
  const queued = {};
  for (const o of team.board.all) if (!OVER.test(o.state) && o.id !== t.id) queued[o.owner] = (queued[o.owner] || 0) + 1;
  return chooseAgent(t, agents, { ...team.evidence(t), queued });
}

// The files in which the mistake behind failing tests may be, the most likely ones first: what the developer named, what
// the failure itself names, and then what the failing tests use, step by step. The tests themselves come last.
async function suspects(repo, commit, failure, said = '') {
  const files = await repo.files(commit), test = (f) => /(^|\/)(tests?|specs?|__tests__)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]*$/i.test(f);
  const base = (f) => f.split('/').at(-1), plain = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = (words) => files.filter((f) => new RegExp(`(^|[^\\w.-])${plain(base(f))}(?![\\w-])`, 'm').test(words));
  // "from ./store.js", and in Python "from shop.store import add"
  const uses = (code) => { const lines = code.split('\n').filter((l) => /import|require|from|spawn|exec|open|read|fetch/i.test(l)).join('\n'); return files.filter((f) => lines.includes(base(f)) || (/\.(py|js|mjs|cjs|jsx|ts|tsx)$/.test(f) && new RegExp(`['"/.\\s]${plain(base(f).replace(/\.\w+$/, ''))}(['",;]|\\s+import\\b|\\s*$)`, 'm').test(lines))); };
  const found = new Set([...named(said), ...named(failure)]), first = [...found];
  for (const f of found) { if (found.size > 60) break; if (/\.\w{1,5}$/.test(f)) for (const x of uses(clip(await repo.read(commit, f), 60000))) found.add(x); }
  const told = named(said);
  return [...told, ...[...new Set([...first, ...found])].filter((f) => !told.includes(f)).sort((a, b) => test(a) - test(b))];
}

// ---- the way of one task ----

// A page whose author cannot reach a running server, because its sandbox does not allow that. Somebody else has to try it
// in the running program.
export const blind = (team, t) => writers(t).some((id) => !team.can(id, 'servers')) && (/^(frontend|design)$/.test(t.kind) || (t.changed || []).some((f) => /\.(html?|jsx|tsx|vue|svelte)$/.test(f.path)));

class Way {
  constructor(team, id) { Object.assign(this, { team, id, round: 0, joins: 0, marks: [], tried: [], blamed: new Set(), heard: new Set(), fresh: false, empty: false }); }

  get t() { return this.team.state.tasks[this.id]; }
  get who() { return this.t.owner; }
  set(data) { this.team.store.add('task', { id: this.id, ...data }); }
  move(state, why, more) { this.team.board.move(this.id, state, why, more); }

  // Gives the task to an agent, and to the model of it that fits. began: from then on its time counts.
  give(who, more = {}) { const { team } = this, level = team.level(who, { ...this.t, ...more }); this.set({ owner: who, level, model: team.modelOf(who, level), began: Date.now(), ...more }); }

  // What came of it, for the record of this agent and of the model that it used.
  result(first) {
    const { team, t } = this, ms = team.run.history.filter((h) => h.task === t.id && h.agent === t.owner && h.seat === 'work' && h.from >= t.began).reduce((n, h) => n + (h.to || Date.now()) - h.from, 0);
    team.record?.part(team.family(t.owner), t.kind, first, { by: t.model || 'usual', ms });
  }

  async run(who, why) {
    // Work that was only interrupted goes on in the same conversation.
    if (this.t.holder !== who || !this.t.began) this.give(who);
    this.set({ owner: who, ...(why ? { chosen: why } : {}) });
    this.move('RUNNING', why);
    for (let next = this.t.stage === 'check' && this.t.commit ? 'join' : 'build'; next && !this.team.stopping;) next = await this[next]();
  }

  // Everything the author has to know. first: this conversation does not know the instruction of the user yet.
  task({ first, news, start = '', told }) {
    const { team, t, who } = this, { run, memory } = team, now = (o) => ({ ...o, ownerTitle: team.title(o.owner), now: o.merged ? 'finished' : o.state === 'RUNNING' ? 'being built now' : o.state === 'BLOCKED' ? 'later' : 'on its way' });
    return prompts.task({ t, request: first && !t.whole ? run.request : '', summary: first ? run.plan?.summary : '', tasks: team.board.all.filter((o) => o.id !== t.id && o.owner !== who).map(now), memory: memory.brief({ uses: t.uses, files: t.files, text: `${t.title} ${t.goal}` }, 6000, who, told, team.budget.at('save')), news, start, tight: team.budget.at('needed'), absent: first ? team.absent : '' });
  }

  async build() {
    const { team, t, who } = this, from = t.holder, { repo, memory } = team;
    let start = '';
    if (t.wip && from !== who) {
      const files = await repo.changed(await repo.common('main', t.wip), t.wip);
      start = prompts.takeOver({ from: team.title(from), why: t.lost || 'it is not available now', files: files.map((f) => f.path), last: t.said });
    }
    if (t.todo) start = `${start ? `${start}\n\n` : ''}This was found in it and is not solved yet:\n${t.todo}`;
    if (t.improve) return this.author(() => prompts.improve(t.improve), 'taking over good ideas');
    if (t.chat) return this.author(({ news, knows }) => { const first = !knows('project'); return `${prompts.chat({ text: t.goal, first, files: t.chat, memory: first ? memory.brief({ text: t.goal }, 4000, who) : '' })}${news ? `\n\nNew messages for you:\n${news}` : ''}`; }, 'talking with you');
    const mine = t.wip && from === who;
    return this.author(({ first, known, news, told }) => (mine && known ? `${prompts.goOn('The work was stopped for a while and goes on now.', t)}${news ? `\n\nNew messages for you:\n${news}` : ''}` : this.task({ first, news, start, told })), 'building');
  }

  // Without a turn of the author: the finished work of the others comes in, and conflicts are solved.
  join() { return this.author(null, 'bringing it together'); }

  // The author at its workplace: build or fix, deal with what others still wait for, save it, and bring it together
  // with the finished work of the others. Whatever happens, what is there so far is kept.
  async author(prompt, what) {
    const { team, id, who } = this, { repo, post } = team;
    const r = await team.work(who, async (turn) => {
      let kept = false; // whether everything in the folder is saved already
      const say = async (p, w = what) => {
        kept = false;
        const r = await turn(p, { task: id, what: w, level: this.t.level });
        // Its model could not be used, so the usual one has done it.
        if (r.level !== undefined && r.level !== this.t.level) this.set({ level: r.level, model: team.modelOf(who, r.level) });
        return r;
      };
      if (team.stopping) return failed(new Error('stopped'));
      await repo.begin(who, this.t.wip || 'main');
      team.seats[who].work.holds = id;
      this.set({ holder: who, ...(prompt ? { stage: 'build' } : {}) });
      let r = prompt ? await say(prompt) : { status: 'done', text: '' }, { text: said } = r;
      for (let i = 0; r.status === 'done' && !team.stopping; i++) {
        const open = post.open(who).filter((m) => !team.asking.has(m.id));
        if (open.length) {
          r = await say(prompts.open(open.map((m) => post.format(m, who)).join('\n\n')), 'answering');
          if (r.status === 'done') for (const m of open) if (!m.answered) await post.answer(who, m.id, open.length === 1 && r.text ? r.text : `${team.title(who)} did not answer this. Decide it yourself.`);
          continue;
        }
        const clash = await this.together(who);
        kept = !clash.length;
        if (clash.length) {
          if (i > 6) { r = failed(new Error(`The same lines of ${clash.join(', ')} were changed by others, and it could not be brought together.`)); break; }
          r = await say(prompts.conflict({ files: clash, from: this.others(clash) }), 'solving a conflict');
          continue;
        }
        const secret = (repo.unsaved.get(who) || []).filter((f) => f.give && !this.heard.has(f.path));
        if (secret.length) {
          for (const f of secret) { this.heard.add(f.path); team.tell(`${team.title(who)} made ${f.path}. It is not saved and does not become part of the project. ${f.why}`, { agent: who, once: true }); }
          r = await say(prompts.unsaved(secret));
          said = r.text || said;
          continue;
        }
        const unmade = prompt ? await this.unmade() : [];
        if (unmade.length && !this.asked) {
          this.asked = this.empty = true;
          r = await say(prompts.unmade(this.t, unmade));
          said = r.text || said;
          continue;
        }
        if (this.t.changed.length || !prompt || this.empty || this.t.chat) break;
        this.empty = true;
        r = await say(prompts.nothing(this.t));
        said = r.text || said;
      }
      if (!kept) await repo.settle(who, `${id} so far`);
      this.set({ wip: await repo.rev(`agent/${who}`), ...(said ? { said: clip(said, 3000) } : {}) });
      if (r.status === 'done') {
        const unmade = await this.unmade();
        if (unmade.join() !== (this.t.unmade || []).join()) this.set({ unmade });
        if (unmade.length) team.tell(`${team.title(who)} finished ${id} without ${unmade.join(', ')}, although the plan names ${unmade.length > 1 ? 'them' : 'it'}. The work only counts when the review agrees.`, { agent: who, once: true });
      }
      return r;
    }, { priority: prompt && what === 'building' ? 0 : 5 });
    if (r.status === 'done') team.seats[who].work.learn('project');
    if (r.status === 'stopped' || team.stopping) return null;
    if (r.status === 'failed') return this.pass(r.error);
    this.set({ stage: 'check', todo: '', improve: null });
    return 'check';
  }

  // Saves the work and brings in what is finished. Gives the files in which both sides changed the same lines.
  async together(who) {
    const { repo, store } = this.team;
    try { await repo.save(who, `${this.id} ${this.t.title}`); } catch (e) { if (e.conflicts) return e.conflicts; throw e; }
    const u = await repo.update(who, { saved: true });
    if (!u.ok) return u.conflicts;
    const commit = await repo.rev(`agent/${who}`), base = await repo.common('main', commit);
    store.add('commit', { task: this.id, by: who, commit, base, files: await repo.changed(base, commit) });
    return [];
  }

  // What the plan names for this task and what is not there. Not meant are files that it took away, patterns, and files
  // that are only on this computer, such as data that Git leaves out.
  async unmade() {
    const { team, t, who } = this, { repo } = team, there = [...await repo.files(t.commit), ...t.changed.map((f) => f.path), ...(repo.unsaved.get(who) || []).map((f) => f.path)], out = [];
    for (const f of t.files) {
      if (/\*./.test(f) || there.some((x) => covers(f, x)) || await fs.stat(path.join(repo.at(who).work, f)).catch(() => null)) continue;
      out.push(f);
    }
    return out;
  }

  others(files) {
    const { team } = this, list = team.state.merges.filter((m) => m.ok && m.files.some((f) => files.includes(f.path))).map((m) => `${m.task} ${team.state.tasks[m.task]?.title} (${team.title(m.by)})`);
    return [...new Set(list)].join(', ') || 'the common version of the project';
  }

  // The agent cannot go on. Another one takes the task over, with everything that is there so far.
  pass({ kind, message }) {
    const { team, t, who } = this, not = /^(limit|signin|away|offline|model)$/.test(kind) ? t.not || [] : [...(t.not || []), who];
    this.set({ lost: message, not });
    const can = team.agents.filter((a) => !not.includes(a.id) && !/^(signin|broken)$/.test(team.state.agents[a.id].state));
    if (!can.length) return this.lost(`Nobody could finish it. ${message}`);
    this.move('READY', `${team.title(who)} had to stop: ${short(message)}`);
    return null;
  }

  // A step ended with an error of simul ai itself. A full disk is nobody's fault: the same agent goes on with what is
  // there, and the next step waits until there is room.
  broke(e) {
    const full = (this.t.full || 0) + 1;
    if (kindOf(e.message) !== 'disk' || full > 2) return this.lost(e.message);
    this.set({ full });
    this.team.roomy = 0;
    this.move('READY', 'The disk was full.');
    return null;
  }

  lost(why) {
    if (OVER.test(this.t.state) && this.t.state !== 'VERIFIED') return null;
    if (/^(VERIFIED|PENDING)$/.test(this.t.state)) { if (this.t.state === 'PENDING') this.move('VERIFYING'); this.move('CHANGES_REQUIRED', why); }
    this.move('FAILED', why);
    this.team.tell(`${this.id} ${this.t.title} could not be finished: ${why}`, { agent: this.who, level: 'warn' });
    return null;
  }

  // ---- tests and reviews ----

  async check() {
    const { team } = this;
    this.move('VERIFYING');
    if (this.t.chat && !this.t.changed.length) return 'merge'; // it was only a question
    const c = await team.check(this.t.commit, { task: this.id, early: (c) => this.early(c) });
    if (team.stopping) return null;
    if (!failing(c)) return 'review';
    // Another part was finished while these tests ran. They run again together with it before anybody has to fix
    // something, and no agent is asked anything for that.
    const { repo } = team;
    return await repo.contains(this.t.commit, await repo.rev('main')) ? this.wrong({ check: c }) : 'join';
  }

  // Do these tests fail because a part that they need is not finished yet? Either it is known that this task is built
  // against that part, or the failure names a file that is not there yet and belongs to a task which is still open.
  async early(c, commit = this.t.commit) {
    const { team, t } = this, { board, repo, store } = team, out = String(c.output || '');
    const named = [...out.matchAll(/(?:^|[\s'"`(/])(?:\.{1,2}\/)*([\w@-][\w./@-]*\.[a-z]\w{0,5})\b/gim)].map((m) => m[1]).concat([...out.matchAll(/No module named '([\w.]+)'/g)].map((m) => `${m[1].replaceAll('.', '/')}.py`));
    const there = new Set(await repo.files(commit)), missing = [...new Set(named)].filter((f) => !there.has(f));
    const open = board.all.filter((o) => o.id !== t.id && !o.merged && !OVER.test(o.state) && o.files.some((x) => missing.some((f) => covers(x, f) || x.endsWith(`/${f}`)))).map((o) => o.id).filter((id) => !t.after?.includes(id));
    if (open.length) store.add('task', { id: t.id, after: [...(t.after || []), ...open] });
    return board.waits(this.t).length > 0;
  }

  async review() {
    const { team, id } = this, { t } = this, { store, repo, settings } = team, { commit } = t;
    if (t.review === false) return 'merge';
    const now = await repo.versions(commit, t.changed.map((f) => f.path)), files = [...t.changed.map((f) => ({ ...f, version: now[f.path] })), ...(t.unmade || []).map((f) => ({ path: f, version: 'missing', status: 'missing', add: 0, del: 0 }))];
    const rule = { ...quorum(t, settings), strict: settings.strict }, verdict = () => judge(team.board.reviews(t), rule);
    // What was said about exactly these files still counts, also when the finished work of the others came in since then.
    const same = team.state.reviews.filter((r) => r.task === id && says(r) && r.files.length === files.length && files.every((f) => r.files.some((x) => x.path === f.path && x.version === f.version)));
    for (const r of same.filter((r, i) => !same.slice(i + 1).some((x) => x.by === r.by))) if (r.commit !== commit) { const { at, ...said } = r; store.add('review', { ...said, commit, carried: true }); }
    const v = verdict();
    // Nobody is asked twice for reviews that did not come the first time.
    if (v.full || (v.ok && t.verdict?.ok && same.some((r) => r.commit === t.verdict.commit))) { this.decide(commit, v, t.verdict?.missed); return 'merge'; }
    this.move('AWAITING_REVIEW');
    // Somebody who wrote nothing of it has to look at it. When the others are only away for a short time, it waits.
    const wrote = writers(t), others = team.agents.map((a) => a.id).filter((a) => !wrote.includes(a)), here = (ids) => team.available().some((a) => ids.includes(a.id));
    const back = async (ids) => { for (let a; !team.stopping && !here(ids) && (a = team.soon(team.agents.map((x) => x.id).filter((x) => !ids.includes(x)))) && a.until - Date.now() < settings.waitMs;) await team.change(); };
    await back(others);
    if (!await team.someone()) return team.stopping ? null : this.lost('Nobody could review it.');

    const newest = new Map(team.board.reviews(t).filter(says).map((r) => [r.by, r])), no = [...newest.values()].filter((r) => r.status === 'CHANGES_REQUIRED').map((r) => r.by);
    const asked = [...newest.keys()].filter((x) => !no.includes(x)), missed = [];
    // first: this one has to be asked, because the user wants it, because it wanted a change in exactly these files, or
    // because it settles a disagreement. When it cannot say anything, somebody else does.
    const one = async (first, more = {}) => {
      for (let who = first || this.reviewer(asked); who && !team.stopping; who = this.reviewer(asked)) {
        asked.push(who);
        if (who === first) await back([who]);
        const named = rule.must.includes(who), r = here([who]) ? await this.look(who, files, { commit, others: !named && !!this.reviewer(asked), ...more }) : { why: team.state.agents[who].hint || 'It is not available.' };
        if (team.stopping || this.t.commit !== commit) return;
        if (/^(APPROVED|CHANGES_REQUIRED)$/.test(r.status)) return;
        missed.push({ by: who, why: r.status === 'PARTIALLY_VERIFIED' ? `It could not check everything${r.why ? `: ${short(r.why)}` : '.'}` : short(r.why) });
        if (this.arbiter || (named && settings.strict)) return;
        // Who steps in for somebody who wanted a change decides whether it is still needed.
        if (no.includes(who)) more = { settles: true };
      }
    };
    const settling = !!this.arbiter;
    if (settling) await one(this.arbiter, { settles: true });
    else {
      const first = [...new Set([...no, ...rule.must.filter((x) => !asked.includes(x))])], open = Math.max(first.length ? 0 : 1, rule.need - v.by.length - first.length);
      asked.push(...first);
      await Promise.all([...first.map((x) => one(x)), ...Array.from({ length: open }, () => one())]);
    }
    this.arbiter = null;
    if (team.stopping) return null;
    if (this.t.commit !== commit) return 'check'; // something changed while they looked, so there is a newer version now
    // Nobody else said anything that counts. Who wrote it looks once more from the desk, best the one who did not have it
    // last, and the user is told that nobody else did. When the user wants complete reviews, that would not help.
    if (verdict().state === 'VERIFICATION_FAILED' && !settings.strict) await this.look(wrote.findLast((x) => x !== t.owner && here([x])) || t.owner, files, { commit, self: true });
    if (team.stopping) return null;
    const end = this.decide(commit, verdict(), missed);
    if (end.ok) return 'merge';
    // When those who want a change could not look again, one more round would only repeat the same.
    if (end.state === 'CHANGES_REQUIRED' && !settling && !end.no.every((x) => missed.some((m) => m.by === x))) return this.wrong({ reviews: end.no.map((x) => team.board.reviews(t).findLast((r) => r.by === x && says(r))) });
    if (end.state === 'CHANGES_REQUIRED' && settling && !missed.length) return this.wrong({ reviews: [team.board.reviews(t).findLast((r) => r.settles)] });
    return this.lost(end.text);
  }

  // Writes down what the reviews say together, and tells the user when something is lacking.
  decide(commit, v, missed = []) {
    const { team, id, t } = this, name = (x) => team.title(x), why = missed.map((m) => `${name(m.by)}: ${m.why.replace(/\.?$/, '.')}`).join(' ');
    const text = {
      APPROVED: '', CHANGES_REQUIRED: `A change is wanted, and nobody could look at it again. ${why}`, VERIFICATION_FAILED: `Nobody gave a review that counts. ${why}`,
      APPROVED_WITH_EXCEPTIONS: `It has ${v.by.length} of ${Math.max(v.need, v.by.length + v.lacks.length)} approvals, from ${v.by.map(name).join(' and ')}.${v.lacks.length ? ` The approval of ${v.lacks.map(name).join(' and ')} is required.` : ''} ${why}`,
      PARTIALLY_VERIFIED: `Its reviewers found nothing wrong, but they could not check everything. ${why}`, SELF_REVIEWED: `It was only checked by its own author, because nobody else gave a review. ${why}`,
    }[v.state].trim();
    team.store.add('verdict', { task: id, commit, ...v, missed, text });
    if (v.ok && !v.full) team.tell(`${id} ${t.title} goes on without all the reviews that it should have. ${text}`, { agent: t.owner, level: 'warn', once: true });
    return { ...v, text };
  }

  // Someone else than the author, best the one who knows this task already, then the one with the least to do.
  reviewer(asked) {
    const { team, t } = this, seen = (id) => team.state.reviews.some((r) => r.task === t.id && r.by === id && says(r)), load = (id) => team.seats[id].desk.jobs.length + (team.seats[id].desk.running ? 1 : 0);
    const named = team.run.way?.crew?.reviewers || [];
    return team.members([...writers(t), ...asked]).map((a, i) => ({ id: a.id, s: (named.includes(a.id) ? 3 : 0) + (blind(team, t) && team.can(a.id, 'servers') ? 5 : 0) + (seen(a.id) ? 4 : 0) - load(a.id) * 2 - i / 10 })).sort((a, b) => b.s - a.s)[0]?.id;
  }

  // others: somebody else could do it too, so nobody waits long for this one.
  async look(who, files, { commit, self = false, others = false, settles = false }) {
    const { team, id, t } = this, { repo, post, store, memory } = team;
    const before = team.state.reviews.findLast((r) => r.task === id && r.by === who && says(r) && team.seats[who].desk.knows(`review:${id}:${r.commit}`));
    const check = team.state.checks.findLast((c) => c.task === id && c.commit === commit), waits = team.board.waits(t);
    const said = [t.said, ...this.tried.map((m) => m.answered && team.state.messages[m.answered]?.text).filter(Boolean).map((x) => `About the last review: ${x}`)].filter(Boolean).join('\n\n');
    const diff = await this.diff(before?.commit || t.base, commit, files, !!before), seen = files.filter((f) => f.version !== 'missing').map((f) => `${f.status === 'new' ? 'file' : 'seen'}:${f.path}@${f.version}`);
    const live = !self && blind(team, t) && team.can(who, 'servers');
    const prompt = ({ told }) => prompts.review({ t, live, author: team.title(t.owner), commit, files, diff, check, since: before?.commit, said, waits: waits.map((w) => `${w.id} ${w.title}`), settles, memory: memory.brief({ uses: t.uses, files: t.files, text: `${t.title} ${t.goal}` }, 5000, null, told), again: told.has('how to review') });
    await post.send({ from: t.owner, to: self ? 'user' : who, type: 'REVIEW_REQUEST', text: `Please review ${id} ${t.title}: ${files.map((f) => f.path).join(', ') || 'no file was changed'}.`, task: id, thread: id, given: 'turn' });
    const options = { commit, task: id, what: `reviewing ${id}`, priority: 5, once: others };
    // No answer is no opinion. That it did not come is written down, so that everybody can see it.
    const none = ({ error }) => {
      if (error?.kind === 'late') store.add('review', { task: id, commit, by: who, status: 'REVIEW_TIMEOUT', why: error.message, files: files.map((f) => ({ ...f, seen: false })), issues: [], checked: [], notChecked: [], missing: files.map((f) => f.path) });
      return { why: error?.message || 'It was stopped.' };
    };
    let r = await team.desk(who, prompt, { ...options, begin: () => this.move('REVIEWING') });
    if (r.status !== 'done') return none(r);
    // Which version of each file it has seen.
    team.seats[who].desk.learn(`review:${id}:${commit}`, 'how to review', ...seen);
    let v = readReview(r.text, files);
    if (v.status === 'VERIFICATION_FAILED' || v.missing.length) {
      r = await team.desk(who, prompts.reviewAgain(v.why, v.status === 'VERIFICATION_FAILED' ? [] : v.missing), { ...options, priority: 9, asked: true });
      if (r.status !== 'done') return none(r);
      v = readReview(r.text, files);
    }
    const review = { task: id, commit, by: who, ...v, ...(self ? { self } : {}), ...(settles ? { settles } : {}) };
    store.add('review', { ...review, ...(live ? { live } : {}) });
    return review;
  }

  // The changes that a reviewer has to look at: first what was changed, then what is new, as far as there is room.
  async diff(from, commit, files, before = false) {
    const { repo } = this.team, out = [], rest = [];
    let left = DIFF;
    for (const f of [...files].sort((a, b) => (a.status === 'new') - (b.status === 'new') || a.add - b.add)) {
      if (WRITTEN.test(f.path) && f.status !== 'deleted') { out.push(`${f.path}: a list that the package manager wrote, not shown here. It is in the folder. See that it belongs to the packages that were asked for.`); continue; }
      const d = await repo.diff(from, commit, { paths: [f.path] });
      if (d.length > left) { rest.push(f.path); continue; }
      left -= d.length;
      // A new file is shown as it is. The marks of a comparison would only make it longer.
      const whole = f.status === 'new' && !before && /^@@ -0,0 .*@@.*\n/m.exec(d), text = whole && d.slice(whole.index + whole[0].length);
      if (d) out.push(whole && !/^[^+\\]/m.test(text) ? `New file ${f.path}:\n${text.replace(/^\+/gm, '').replace(/^\\ .*$/gm, '').trimEnd()}` : d.trimEnd());
    }
    return `${out.join('\n') || '(nothing)'}${rest.length ? `\n\nToo long to show here, read them in the folder: ${rest.join(', ')}` : ''}`;
  }

  // Something has to change: failing tests, or what a review found.
  async wrong({ check, reviews = [] }) {
    const { team, id, t, who } = this, { post, settings } = team, max = settings.rounds;
    const issues = reviews.flatMap((r) => r.issues.filter((i) => i.severity !== 'minor' || r.issues.length < 4).map((i) => ({ ...i, by: r.by })));
    const mark = fingerprint({ checks: check ? [check.output || check.summary] : [], issues: issues.filter((i) => i.severity !== 'minor') });
    if (!mayCorrect(team, t)) return this.lost(`${enough(team)} ${check ? `Its tests still fail. ${short(check.summary)}` : `${[...new Set(reviews.map((r) => team.title(r.by)))].join(' and ')} still found: ${short(issues[0].description)}`}`);
    const again = this.marks.includes(mark), names = [...new Set(reviews.map((r) => team.title(r.by)))].join(' and ');
    this.marks.push(mark);
    // The author disagrees and the reviewer insists: somebody who was not part of it decides.
    const third = again && reviews.length && !this.settled && this.tried.some((m) => m.answered) && team.available([...writers(t), ...reviews.map((r) => r.by)])[0];
    if (third) { this.settled = true; this.arbiter = third.id; return 'review'; }
    if (check && again && this.failed === t.commit && await this.elsewhere(check)) return 'check';
    this.failed = check ? t.commit : '';
    this.move('CHANGES_REQUIRED', check ? `Its tests fail${check.summary ? `: ${short(check.summary)}` : '.'}` : `${names} found: ${short(issues[0].description)}`);
    const text = check ? `simul ai ran "${check.command}" with this version, and it failed.\n${clip(check.output || check.summary, 3000)}` : issues.map((i, n) => `${n + 1}. [${i.severity}] ${i.file}${i.line ? `:${i.line}` : ''} ${i.description}`).join('\n');
    // What was too much for a lighter model is done by the usual one, with what is there so far.
    const light = t.level === 'small';
    let next = null, lift = light ? '' : null;
    if (light) { this.result(false); this.marks = []; this.round = 0; } else if (++this.round > max || again) {
      // The same trouble again, or too many tries. Fresh eyes help more than one more try of the same agent. When there
      // are none, the strongest model of this one is the last thing to try.
      const c = this.fresh ? null : choose(team, t, team.builders([...(t.not || []), who]));
      if (c) next = c.id; else if (t.level !== 'hard' && team.level(who, { ...t, lift: 'hard' })) lift = 'hard';
      else return this.lost(check ? `Its tests still fail after ${this.marks.length} tries. ${short(check.summary)}` : `A problem stayed after ${this.marks.length} tries: ${short(issues[0].description)}`);
      this.round = 1;
      if (next) this.fresh = true;
    }
    const other = next || lift !== null, to = next || who;
    const m = await post.send({ from: reviews[0]?.by && reviews[0].by !== to ? reviews[0].by : 'simul', to, type: check ? 'FIX_REQUEST' : 'REVIEW_RESULT', text, task: id, thread: id, given: 'turn' });
    this.tried.push(m);
    const fix = prompts.fix({ t, tight: team.budget.at('needed'), round: this.round, rounds: max, check, review: issues.length ? { issues } : null, reviewer: names, id: reviews.length ? m.id : '' });
    const from = next ? team.title(who) : light ? 'A lighter model of yours' : 'Your usual model';
    const start = other ? `${prompts.takeOver({ from, why: light ? 'its result was not right yet.' : 'the same problem came back after it was fixed.', files: t.changed.map((f) => f.path), last: t.said })}\n\n${fix.split('\n').slice(1).join('\n').trim()}` : '';
    if (other) this.give(to, { ...(next ? { chosen: 'fresh eyes for a problem that stayed', not: [...(t.not || []), who] } : { lift }) });
    this.set({ todo: clip(text, 3000) });
    this.move('RETRYING', next ? `${team.title(next)} tries it with fresh eyes.` : other ? `${team.title(who)} goes on with its ${light ? 'usual' : 'stronger'} model.` : `Try ${this.round} of ${max}`);
    this.move('RUNNING');
    return this.author(({ first, known, news, told }) => (other ? this.task({ first, news, start, told }) : `${fix}${known ? '' : `\n\nThe task again, because this is a new conversation:\n\n${this.task({ first, news: '', told })}`}${news ? `\n\nNew messages for you:\n${news}` : ''}`), 'fixing');
  }

  // The tests still fail and the one who has the task left everything as it was. Then the mistake may be in a finished
  // part of somebody else, and the one who made the most suspicious one gets the failure.
  async elsewhere(check) {
    const { team, t, who } = this, { repo, board } = team, text = clip(check.output || '', 20000);
    const others = board.all.filter((o) => o.id !== t.id && o.merged && o.owner !== who && !this.blamed.has(o.id));
    const o = (await suspects(repo, t.commit, text, t.said)).map((f) => others.findLast((o) => o.changed.some((x) => x.path === f))).find(Boolean);
    if (!o) return false;
    if (!mayCorrect(team, o)) return false;
    this.blamed.add(o.id);
    await repair(team, { task: o, from: who, problem: `The tests of ${t.id} fail when they use it.${t.said ? ` ${team.title(who)} says: ${clip(t.said, 800)}` : ''}\n${clip(text, 2500)}`, waiting: t });
    return true;
  }

  // ---- into the common version ----

  async merge() {
    const { team, id } = this, { repo, store, board } = team, { t } = this;
    // Somebody reported a problem or asked for something while this was being checked. That comes first.
    if (team.post.open(t.owner).some((m) => m.task === id && !team.asking.has(m.id))) {
      this.move('CHANGES_REQUIRED', 'Others wait for an answer about it.');
      this.move('RETRYING');
      this.move('RUNNING');
      return 'join';
    }
    if (team.state.checks.findLast((c) => c.task === id && c.commit === t.commit)?.early && this.waits) return this.hold();
    this.move('VERIFIED', this.standing(team.state.checks.findLast((c) => c.task === id && c.commit === t.commit)));
    const m = await team.lock('merge', async () => {
      if (team.stopping) return null;
      const whole = await repo.contains(t.commit, await repo.rev('main')), paths = t.changed.map((f) => f.path);
      let c = null, later = false, mixed = [];
      const m = await repo.merge(t.owner, `${id}: ${t.title}`, t.commit, async (m) => {
        // When somebody else was finished in between, nobody has tested this combination yet.
        if (!whole) {
          // And a file that somebody else changed too is a new file, which nobody has read. It goes back and is brought
          // together there, so that a reviewer can look at it. When that never ends, the report names these files.
          const [read, now] = await Promise.all([repo.versions(t.commit, paths), repo.versions(m.commit, paths)]);
          mixed = paths.filter((p) => read[p] !== now[p]);
          if (mixed.length && t.review !== false && this.joins < 3) return false;
          c = await team.check(m.commit, { early: (c) => this.early(c, m.commit) }); later = !!c?.early && this.waits;
        }
        if (team.stopping || failing(c) || later) return false;
        store.add('checkpoint', await repo.checkpoint(`before ${id} ${t.title}`));
        return true;
      });
      return m.ok || !team.stopping ? { ...m, check: c, later, mixed } : null;
    });
    if (!m) return null;
    if (m.later) return this.hold();
    store.add('merge', { task: id, by: t.owner, ok: m.ok, commit: m.commit, before: m.before || m.commit, files: m.files, conflicts: m.conflicts, ...(m.mixed.length ? { mixed: m.mixed } : {}) });
    if (!m.ok) {
      if (++this.joins > 5) return this.lost('It could not be brought together with the work of the others.');
      this.move('CHANGES_REQUIRED', m.check ? 'Its tests fail together with the work that was finished meanwhile.' : m.mixed.length && !m.conflicts.length ? `Others changed ${m.mixed.join(', ')} too, so it has to be looked at again.` : `Others changed the same lines in ${m.conflicts.join(', ')}.`, { joining: true });
      this.move('RETRYING');
      this.move('RUNNING', 'It is brought together with the rest.');
      return 'join';
    }
    this.result(!this.marks.length && !t.not?.length);
    await this.ready();
    return null;
  }

  // What is known about this part when it goes into the project, and no more than that.
  standing(c) {
    const { review, verdict, changed } = this.t, ran = c && !c.skipped, whole = !!verdict?.full;
    if (!changed.length && review === false) return 'Nothing was changed.';
    if (ran && c.ok && whole) return 'Its tests pass and its review is complete.';
    return `${!ran ? 'No tests ran.' : c.ok ? 'Its tests pass.' : 'Its tests only fail where they did before the team began.'} ${whole ? 'Its review is complete.' : verdict?.text || 'Nobody else looked at it.'}`;
  }

  get waits() { const { board } = this.team; return board.waits(this.t).length > 0 && !board.circle(this.t); }

  // It is approved, but its tests need a part that is not finished yet. Nothing is merged while its tests fail, because
  // the missing part could hide another mistake. So it waits, and is tested again together with that part.
  async hold() {
    const { team } = this;
    this.set({ held: true });
    this.move('PENDING', `It is approved. Its tests need ${team.board.waits(this.t).map((w) => w.id).join(', ')}, which is not finished yet.`);
    while (!team.stopping && this.waits) await team.change();
    if (team.stopping) return null;
    this.set({ held: false });
    this.move('VERIFYING', 'Now its tests can be run against the finished parts.');
    return 'join';
  }

  // Those who build against this part can now try theirs with the real thing.
  async ready() {
    const { team, t } = this, { post } = team;
    const who = [...new Set(team.board.all.filter((o) => !o.merged && o.owner !== t.owner && (o.needs.includes(t.id) || o.uses.some((n) => t.provides?.includes(n)))).filter((o) => o.state === 'RUNNING').map((o) => o.owner))];
    if (who.length) await post.send({ from: t.owner, to: who, type: 'DEPENDENCY_READY', task: t.id, text: `${t.id} ${t.title} is finished, checked and merged (${short(t.changed.map((f) => f.path).join(', '), 300)}). If it helps you to try yours against the real thing, get it into your folder with get_finished_work.` });
  }
}

// ---- beside the building ----

// Design questions of the tasks are discussed at the desks while the building goes on. Advice for a task that is being
// built arrives in the middle of it, the rest comes together with the task. One adviser is enough for that, the one whose
// work of this kind was right most often. Everybody is only asked when the user wants everything to be discussed.
export function discuss(team) {
  const { board, store, post, memory } = team;
  const { depth } = team.settings, given = {};
  if (depth === 'fast') return;
  for (const t of board.all) {
    if (!t.open || t.discussed || t.merged) continue;
    store.add('task', { id: t.id, discussed: true });
    const can = team.members([t.owner]).sort((a, b) => (given[a.id] || 0) - (given[b.id] || 0) || (team.rate(b.id, t.kind) ?? 0.5) - (team.rate(a.id, t.kind) ?? 0.5));
    for (const a of depth === 'deep' ? can : can.slice(0, 1)) given[a.id] = (given[a.id] || 0) + 1, team.aside(async () => {
      const now = () => team.state.tasks[t.id], over = () => OVER.test(now().state);
      const r = await team.desk(a.id, prompts.suggest({ t, ownerTitle: team.title(t.owner), memory: memory.brief({ uses: t.uses, files: t.files, text: `${t.title} ${t.open}` }, 3000) }), { task: t.id, what: `thinking about ${t.id}`, skip: over });
      if (team.stopping || r.status !== 'done' || !r.text || /^\W*nothing to add/i.test(r.text) || over() || now().owner === a.id) return;
      await post.send({ from: a.id, to: now().owner, type: 'DESIGN_PROPOSAL', text: r.text, task: t.id, ...(team.seats[now().owner].work.task === t.id ? {} : { hold: t.id }) });
    });
  }
}

// The user added something for everybody while the team is building. One agent fits it into the tasks.
export async function adapt(team, m) {
  const { board, store, post, run } = team;
  if (!board.all.length) return; // it goes into the plan
  const who = team.available().find((a) => a.id === run.lead)?.id || team.available()[0]?.id;
  if (!who) return;
  const knows = team.seats[who].desk.knows(`run:${run.id}`), now = (t) => (t.merged ? 'finished' : t.state === 'RUNNING' ? 'being built' : t.state.toLowerCase().replaceAll('_', ' '));
  const r = await team.desk(who, prompts.adapt({ text: m.text, request: knows ? '' : run.request, tasks: board.all.map((t) => ({ ...t, ownerTitle: team.title(t.owner), now: now(t) })) }), { what: 'fitting in what you said', priority: 12 });
  const o = r.status === 'done' && parseJSON(r.text);
  if (team.stopping || !o) return;
  const extra = [].concat(o.new_tasks || []).filter((t) => t?.goal || t?.title);
  for (const { task, note } of [].concat(o.changes || [])) {
    const t = team.state.tasks[task];
    if (!t || !note) continue;
    if (OVER.test(t.state)) { extra.push({ title: note, kind: t.kind, owner: t.owner, goal: `The user added this to ${t.id} ${t.title}: ${note}`, files: [], uses: t.uses, done_when: [note] }); continue; }
    store.add('task', { id: t.id, goal: `${t.goal}\nThe user added: ${note}`, done_when: [...t.done_when, note] });
    if (t.owner !== who) await post.send({ from: who, to: t.owner, text: `The user wants something more in ${t.id}: ${note}`, task: t.id, needs: 'action', priority: 'high' });
  }
  if (extra.length) addTasks(team, extra, 'user');
  if (o.answer) await post.send({ from: who, to: 'user', type: 'ANSWER', text: String(o.answer), reply_to: m.id });
}

// A mistake in a part that is finished already becomes a new task of the one who made it. The task that waits for it is
// tested again when it is done.
// When the user allows only a fixed number of corrections, every one counts that a part and what was done for it later had. Only
// bringing it together with the rest is none: no agent has corrected anything then.
const root = (board, t) => (t.fixes && board.tasks[t.fixes] ? root(board, board.tasks[t.fixes]) : t.id);
export const enough = ({ settings: { corrections: n } }) => `You allowed only ${n} correction${n === 1 ? '' : 's'} for each part.`;
export function mayCorrect(team, t) {
  const { board, settings: { corrections } } = team, id = root(board, t), mine = board.all.filter((x) => root(board, x) === id), started = team.run.started;
  if (!corrections) return true;
  const back = team.store.events().filter((e) => e.type === 'task-state' && e.state === 'CHANGES_REQUIRED' && !e.joining && e.at >= started && mine.some((x) => x.id === e.id)).length;
  return back + mine.filter((x) => x.fixes).length < corrections;
}

export async function repair(team, { task: t, from, problem, severity = 'major', waiting = null }) {
  const { board, store, post } = team, id = board.next, what = problem.split(/\.(?=\s|$)|\n/)[0].trim();
  board.add([{ id, title: short(`Fix: ${what.length > 55 ? what.split(/[:;,] /)[0] : what}`, 60), kind: t.kind, owner: t.owner, from, fixes: t.id, goal: `${team.title(from)} found this in ${t.id} ${t.title} (${severity}): ${problem}`, files: [], needs: [], uses: t.uses, provides: [], done_when: ['The problem does not happen any more, and you tried it out.', 'Everything that worked before still works.'], risk: severity === 'critical' ? 'high' : 'normal', open: '' }]);
  if (waiting && !waiting.merged) store.add('task', { id: waiting.id, after: [...(waiting.after || []), id] });
  await post.send({ from, to: t.owner, type: 'BUG_REPORT', text: `Problem in ${t.id} ${t.title} (${severity}): ${problem}`, task: id, given: 'turn' });
  return id;
}

// New tasks in the middle of the work. What touches the files of an unfinished task waits for that one.
export function addTasks(team, list, from) {
  const { board } = team, { tasks } = checkPlan({ tasks: list }, team.agents.map((a) => a.id), (x) => team.agentId(x));
  let n = +board.next.slice(1);
  const ids = new Map(tasks.map((t) => [t.id, `T${n++}`])), old = board.all.filter((t) => !t.merged && !OVER.test(t.state));
  for (const t of tasks) {
    const { id } = t;
    if (!team.seats[t.owner]) t.owner = choose(team, t, team.available())?.id || team.agents[0].id;
    t.needs = [...new Set([...t.needs.map((x) => (list.some((o) => o.id === x) ? ids.get(x) : x)).filter((x) => x !== ids.get(id) && (board.tasks[x] || [...ids.values()].includes(x))), ...old.filter((o) => same(o.files, t.files)).map((o) => o.id)])];
    Object.assign(t, { id: ids.get(id), from, goal: t.goal || t.title, done_when: t.done_when.length ? t.done_when : ['It works, and you tried it out.'] });
  }
  return board.add(tasks);
}

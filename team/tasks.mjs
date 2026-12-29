// The board of tasks: what a good plan looks like, which steps a task may take, and who does it. All of this is plain
// code. No AI is asked to move a card.
import path from 'node:path';
import { counting } from '../agents/limits.mjs';

export const KINDS = ['frontend', 'design', 'backend', 'data', 'tests', 'docs', 'setup', 'other'];

const STEPS = {
  CREATED: ['READY', 'BLOCKED', 'PENDING'],
  PENDING: ['READY', 'BLOCKED', 'VERIFYING', 'CANCELLED', 'SKIPPED'],
  BLOCKED: ['READY', 'PENDING', 'CANCELLED', 'SKIPPED'],
  READY: ['RUNNING', 'PENDING', 'BLOCKED', 'CANCELLED', 'SKIPPED'],
  RUNNING: ['VERIFYING', 'CHANGES_REQUIRED', 'RETRYING', 'BLOCKED', 'READY', 'FAILED', 'CANCELLED'],
  VERIFYING: ['AWAITING_REVIEW', 'REVIEWING', 'CHANGES_REQUIRED', 'PENDING', 'VERIFIED', 'READY', 'FAILED', 'CANCELLED'],
  AWAITING_REVIEW: ['REVIEWING', 'VERIFYING', 'CHANGES_REQUIRED', 'READY', 'FAILED', 'CANCELLED'],
  REVIEWING: ['VERIFIED', 'VERIFYING', 'CHANGES_REQUIRED', 'AWAITING_REVIEW', 'PENDING', 'READY', 'FAILED', 'CANCELLED'],
  CHANGES_REQUIRED: ['RETRYING', 'READY', 'FAILED', 'CANCELLED'],
  RETRYING: ['RUNNING', 'READY', 'FAILED', 'CANCELLED'],
  VERIFIED: ['CHANGES_REQUIRED', 'PENDING', 'READY'],
  FAILED: ['READY'], CANCELLED: ['READY'], SKIPPED: ['READY', 'BLOCKED'],
};
export const OVER = /^(VERIFIED|FAILED|CANCELLED|SKIPPED)$/;

const list = (x) => (Array.isArray(x) ? x : []);
const text = (x) => (typeof x === 'string' ? x.trim() : '');
const clean = (p) => { p = text(p).replaceAll('\\', '/').replace(/^(\.?\/)+/, ''); return p && path.posix.normalize(p); };
export const covers = (a, b) => { const [x, y] = [a, b].map((p) => p.replace(/\/+$|\/?\*+$/g, '')); return x === y || x === '.' || x === '' || y.startsWith(`${x}/`); };
export const same = (a, b) => a.find((x) => b.some((y) => covers(x, y) || covers(y, x)));

// Makes a plan complete, and lists everything in it that would not work. An empty list means it can be used.
// who: which agent is meant by a name.
export function checkPlan(plan, agents, who = (name) => name) {
  const problems = [], raw = list(plan?.tasks);
  if (!raw.length) return { problems: ['The plan needs "tasks", a list with at least one task.'], tasks: [] };
  const tasks = raw.map((t, i) => ({
    id: text(t?.id) || `T${i + 1}`, title: text(t?.title) || text(t?.goal).slice(0, 60), kind: KINDS.includes(t?.kind) ? t.kind : 'other', owner: who(text(t?.owner)), goal: text(t?.goal),
    files: list(t?.files).map(clean).filter((f) => f && !f.startsWith('..')), needs: list(t?.needs).map(text).filter(Boolean), uses: list(t?.uses).map(text).filter(Boolean),
    done_when: list(t?.done_when).map(text).filter(Boolean), risk: ['low', 'high'].includes(t?.risk) ? t.risk : 'normal', open: text(t?.open),
  }));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const id of new Set(tasks.map((t) => t.id).filter((id, i, all) => all.indexOf(id) !== i))) problems.push(`Two tasks are called ${id}.`);
  for (const t of tasks) {
    if (!t.goal) problems.push(`${t.id} does not say what has to exist when it is done ("goal").`);
    if (!agents.includes(t.owner)) problems.push(`${t.id} belongs to "${t.owner}", who is not in this team. Use ${agents.join(', ')}.`);
    if (!t.done_when.length) problems.push(`${t.id} has no "done_when", so nobody can check it.`);
    for (const n of t.needs) if (!byId.has(n) || n === t.id) problems.push(`${t.id} needs ${n}, which ${n === t.id ? 'is the task itself' : 'does not exist'}.`);
  }
  const before = new Map();
  const all = (id, way = []) => {
    if (way.includes(id)) { problems.push(`${[...way.slice(way.indexOf(id)), id].join(' needs ')}: this is a circle, so none of them can start.`); return new Set(); }
    if (before.has(id)) return before.get(id);
    const s = new Set();
    for (const n of byId.get(id)?.needs || []) { s.add(n); for (const x of all(n, [...way, id])) s.add(x); }
    before.set(id, s);
    return s;
  };
  tasks.forEach((t) => all(t.id));
  // An interface is provided by the tasks of its owner that work on it.
  const owners = new Map(list(plan.interfaces).map((x) => [text(x?.name), who(text(x?.owner))]));
  for (const t of tasks) t.provides = t.uses.filter((n) => owners.get(n) === t.owner);
  tasks.forEach((a, i) => tasks.slice(i + 1).forEach((b) => {
    if (a.id === b.id || before.get(a.id)?.has(b.id) || before.get(b.id)?.has(a.id)) return;
    const f = same(a.files, b.files);
    if (f) problems.push(`${f} belongs to ${a.id} and ${b.id}, which run at the same time. Give each file to one task, or let one need the other.`);
  }));
  return { problems: [...new Set(problems)], tasks };
}

// Tests that fail count against a task, unless they failed before it began, or need parts that are not finished yet.
export const failing = (c) => !!c && !c.ok && !c.skipped && !c.known && !c.early;

export class Board {
  constructor({ store }) { this.store = store; }
  get tasks() { return this.store.state.tasks; }
  get all() { return Object.values(this.tasks); }

  add(tasks) {
    for (const t of tasks) this.store.add('task', { needs: [], files: [], uses: [], ...t });
    this.refresh();
    return tasks;
  }

  // The next free name for a task.
  get next() { return `T${1 + Math.max(0, ...this.all.map((t) => +t.id.replace(/\D/g, '') || 0))}`; }

  // Everything that was said about the exact version that a task has now. Who has the task by now does not count as
  // somebody else any more.
  reviews(t) { return this.store.state.reviews.filter((r) => r.task === t.id && r.commit === t.commit && (r.self || r.by !== t.owner)); }

  // What stands in the way of calling a task finished: its newest version needs a verdict of its reviews with which the
  // work may go on, and tests that did not fail.
  against(t) {
    if (t.review !== false && !(t.verdict?.ok && t.verdict.commit === t.commit)) return 'the reviews of the newest version are not enough';
    return failing(this.store.state.checks.findLast((c) => c.task === t.id && c.commit === t.commit)) ? 'its tests fail' : '';
  }

  // Tasks that are not finished yet, although this one is built against their part.
  waits(t) { return this.all.filter((o) => o.id !== t.id && !o.merged && !/^(FAILED|CANCELLED|SKIPPED)$/.test(o.state) && (t.after?.includes(o.id) || o.provides?.some((n) => t.uses.includes(n)))); }
  // Two tasks that wait for each other would wait forever.
  circle(t, o = t, seen = new Set()) { return this.waits(o).some((w) => w.id === t.id || (w.held && !seen.has(w.id) && this.circle(t, w, seen.add(w.id)))); }

  // After a stop, everything that is not finished can be taken up again.
  reopen() {
    for (const t of this.all) {
      if (t.merged || t.state === 'CREATED') continue;
      if (t.held || t.not?.length) this.store.add('task', { id: t.id, held: false, not: [] });
      if (!/^(READY|BLOCKED|PENDING)$/.test(t.state)) this.move(t.id, 'READY', 'It goes on.');
    }
    for (const t of this.all) if (t.state === 'READY' && t.needs.some((n) => !this.tasks[n].merged)) this.move(t.id, 'BLOCKED');
    this.refresh();
  }

  move(id, state, why = '', more = {}) {
    const t = this.tasks[id];
    if (t.state === state) return;
    if (!STEPS[t.state].includes(state)) throw new Error(`Task ${id} cannot go from ${t.state} to ${state}.`);
    const no = state === 'VERIFIED' && this.against(t);
    if (no) throw new Error(`Task ${id} is not finished: ${no}.`);
    this.store.add('task-state', { id, state, why, ...more });
  }

  // Opens what can start now, and skips what can never start.
  refresh() {
    for (let changed = true; changed;) {
      changed = false;
      for (const t of this.all) {
        if (!/^(CREATED|BLOCKED|PENDING)$/.test(t.state) || t.held) continue;
        const needs = t.needs.map((n) => this.tasks[n]), lost = needs.find((n) => /^(FAILED|CANCELLED|SKIPPED)$/.test(n.state));
        const next = lost ? 'SKIPPED' : needs.every((n) => n.merged) ? 'READY' : 'BLOCKED';
        if (next === t.state) continue;
        if (t.state === 'CREATED' && next === 'SKIPPED') this.move(t.id, 'BLOCKED');
        this.move(t.id, next, lost ? `It needs ${lost.id}, which was not finished.` : next === 'BLOCKED' ? `It waits for ${needs.filter((n) => !n.merged).map((n) => n.id).join(', ')}.` : '');
        changed = true;
      }
    }
  }

  // How long the chain of tasks behind this one is.
  weight(id) { return 1 + Math.max(0, ...this.all.filter((t) => t.needs.includes(id) && !OVER.test(t.state)).map((t) => this.weight(t.id))); }
  ready() { return this.all.filter((t) => t.state === 'READY').map((t, i) => [t, this.weight(t.id), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([t]) => t); }
  get over() { return this.all.every((t) => OVER.test(t.state)); }
}

// Who does a task. roles: what the user decided. rate(agent, kind): how often their work was right at the first try,
// and time(agent, kind): how long it took on average, both from real results, or null. queued: how many tasks each one
// still has. reserve: the share of each plan that stays with the user. Every reason can be shown to the user.
const long = (ms) => (ms < 90e3 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60e3)} min`);
export function chooseAgent(task, agents, { roles = {}, rate = () => null, time = () => null, queued = {}, not = [], reserve = 0 } = {}) {
  const free = agents.filter((a) => a.state === 'ready' && !not.includes(a.id));
  const wish = free.find((a) => a.id === roles[task.kind]);
  if (wish) return { id: wish.id, why: `You gave ${task.kind} to ${wish.title}.` };
  const times = free.map((a) => time(a.id, task.kind)), known = times.filter(Boolean), usual = known.length > 1 ? known.reduce((a, b) => a + b) / known.length : 0;
  const scored = free.map((a, i) => {
    const why = [], r = rate(a.id, task.kind), n = queued[a.id] || 0, used = Math.max(0, ...counting(a.limits?.windows, a.model).map((w) => w.used)), share = Math.min(100, used * 100 / (100 - reserve));
    let score = -0.4 * n;
    if (task.owner === a.id) { score += 1; why.push('the plan proposes it'); }
    if (r !== null) { score += (r - 0.5) * 2.5; why.push(`${Math.round(r * 100)}% of its ${task.kind} work was right at the first try`); }
    if (usual && times[i]) { score += Math.max(-0.3, Math.min(0.3, (usual - times[i]) / usual / 2)); why.push(`it needs about ${long(times[i])} for such a part`); }
    if (share > 60) { score -= (share - 60) / 40; why.push(`${Math.round(used)}% of its plan is used`); }
    if (!n) why.push('it is free');
    return { id: a.id, title: a.title, score, why, n, i };
  }).sort((a, b) => b.score - a.score || a.n - b.n || a.i - b.i);
  const [first] = scored;
  return first ? { id: first.id, why: `${first.title}: ${first.why.join(', ') || 'it is available'}.`, scores: Object.fromEntries(scored.map((s) => [s.id, Math.round(s.score * 100) / 100])) } : null;
}

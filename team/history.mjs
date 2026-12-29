// What finished runs needed, so that the next recommendation can come from facts. Only numbers are kept: no text of the
// user, no names of files. Practice runs are never in it.
import { promises as fs } from 'node:fs';
import { replaceFile } from '../files.mjs';
import { fresh } from '../agents/usage.mjs';
import { complexityOf } from './advice.mjs';
import { phaseOf } from './budget.mjs';
import { measure } from './measure.mjs';

const MOST = 300;

export function summary(events) {
  const m = measure(events), run = events.findLast((e) => e.type === 'run'), end = events.findLast((e) => e.type === 'run-state');
  if (!m || !m.parts) return null;
  // What each kind of turn needed, for each program. The next estimate comes from that.
  const from = events.indexOf(run), names = Object.fromEntries(events.filter((e) => e.type === 'team').flatMap((e) => e.agents).map((a) => [a.id, a.family || a.id])), doing = {}, spent = {};
  for (const e of events.slice(from)) {
    if (e.type === 'turn') doing[`${e.agent} ${e.seat}`] = phaseOf(e.what);
    const n = e.type === 'turn-end' && e.status === 'done' ? fresh(e.usage) : 0;
    if (n) (spent[`${names[e.agent] || e.agent} ${doing[`${e.agent} ${e.seat}`]}`] ||= []).push(n);
  }
  const way = events.slice(events.indexOf(run)).findLast((e) => e.type === 'way'), c = complexityOf(run.request, run.files ?? 1);
  return {
    at: run.at, way: way?.name || run.mode, size: c.size, areas: c.areas, agents: new Set(events.filter((e) => e.type === 'turn' && e.at >= run.at).map((e) => e.agent)).size, state: end?.state || '', proof: end?.proof || '',
    seconds: m.seconds, turns: m.turns, sent: m.sent, tokens: m.tokens?.total ?? null, spent, corrections: m.corrections, firstTry: m.firstTry, parts: m.parts, time: Object.fromEntries(Object.entries(m.time).map(([k, t]) => [k, t.sum])), together: m.together, idle: m.idle,
  };
}

export class History {
  constructor(file) { Object.assign(this, { file, list: [] }); }
  async load() { try { const l = JSON.parse(await fs.readFile(this.file, 'utf8')); this.list = Array.isArray(l) ? l.filter((r) => r?.way && r.time) : []; } catch { this.list = []; } return this; }
  // What the last turns of this kind needed, by this program: { 'codex building': [26000, …] } of every run.
  spent(family, phase) { return this.list.flatMap((r) => r.spent?.[`${family} ${phase}`] || []).slice(-7); }
  add(run) {
    this.list = [...this.list, run].slice(-MOST);
    if (this.file) this.saving = (this.saving || Promise.resolve()).then(() => replaceFile(this.file, JSON.stringify(this.list))).catch(() => {});
  }
}

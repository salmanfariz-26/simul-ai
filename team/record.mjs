// Remembers how each AI really did on this person's projects: the evidence for who is good at what.
import { promises as fs } from 'node:fs';
import { replaceFile } from '../files.mjs';

export const KINDS = { page: 'Pages', look: 'Design', logic: 'Logic', data: 'Data', text: 'Writing' };
const blank = () => ({ parts: 0, first: 0, duels: 0, wins: 0 });

export class Record {
  constructor(file) { this.file = file; this.rows = {}; }

  async load() {
    try { this.rows = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { this.rows = {}; }
    return this;
  }

  // Every result counts for the one who did it, and also for the model that was used. by: the name of that model.
  row(who, kind, by) { const r = ((this.rows[who] ||= {})[kind] ||= blank()); return by ? ((r.by ||= {})[by] ||= blank()) : r; }
  both(who, kind, by) { return by ? [this.row(who, kind), this.row(who, kind, by)] : [this.row(who, kind)]; }

  // first: the work passed its tests and its review without any fix. ms: how long it took, when somebody knows that.
  part(who, kind, first, { by = '', ms = 0 } = {}) {
    for (const r of this.both(who, kind, by)) { r.parts++; if (first) r.first++; if (ms) { r.timed = (r.timed || 0) + 1; r.ms = (r.ms || 0) + ms; } }
    this.save();
  }

  duel(winner, loser, kind, { by = {} } = {}) {
    for (const w of [winner, loser]) for (const r of this.both(w, kind, by[w])) r.duels++;
    for (const r of this.both(winner, kind, by[winner])) r.wins++;
    this.save();
  }

  // 0 to 1, starting at an even 0.5 and moving only as results come in. null until there are three results.
  rate(who, kind, by) {
    const all = this.rows[who]?.[kind], r = by ? all?.by?.[by] : all;
    const n = r ? r.parts + r.duels : 0;
    return n < 3 ? null : (r.first + r.wins + 1) / (n + 2);
  }

  // How long a part of this kind takes, on average. null until three of them were timed.
  time(who, kind) { const r = this.rows[who]?.[kind]; return r?.timed >= 3 ? r.ms / r.timed : null; }

  save() {
    if (!this.file) return;
    this.saving = (this.saving || Promise.resolve()).then(() => replaceFile(this.file, JSON.stringify(this.rows))).catch(() => {});
  }
}

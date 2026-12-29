// What the team knows together: requirements, decisions, facts, lessons and interfaces. Each note says who wrote it and
// when. An agent gets only what matters for its task, and can look up the rest.
export const NOTES = ['requirement', 'decision', 'fact', 'lesson'];
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOP = new Set('the a an and or of to in on for with is are be it this that as at by from not no all has have will can do'.split(' '));
const terms = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map((w) => w.replace(/s$/, '')));

// One exact version of a note or an interface.
export const noteKey = (x) => (x.id ? `note:${x.id}` : `interface:${x.name}@${x.version}`);

export class Memory {
  constructor({ store }) { this.store = store; }
  get notes() { return Object.values(this.store.state.notes); }
  get active() { return this.notes.filter((n) => n.status === 'active' && !n.old); }
  get interfaces() { return Object.values(this.store.state.interfaces); }
  who(id) { return { user: 'the user', simul: 'simul ai' }[id] || this.store.state.agents[id]?.title || id; }

  // A decision against an older one stays open until it is settled, so that nobody builds on two answers.
  save({ kind = 'fact', title, text, by, why = '', about = [], task = null }) {
    const old = kind === 'decision' && this.active.find((n) => n.kind === 'decision' && norm(n.title) === norm(title));
    if (old && norm(old.text) === norm(text)) return { ...old, same: true };
    const against = old && old.by !== by && !['user', 'simul'].includes(by) ? old : null;
    const id = `n${this.notes.length + 1}`;
    this.store.add('memo', { id, kind, title, text, by, reason: why, about, task, status: against ? 'open' : 'active', ...(old && !against ? { replaces: old.id } : {}) });
    return { ...this.store.state.notes[id], against };
  }

  settle(id) {
    const n = this.store.state.notes[id], { at, status, ...rest } = n;
    const old = this.active.find((o) => o.kind === 'decision' && o.id !== id && norm(o.title) === norm(n.title));
    this.store.add('memo', { ...rest, status: 'active', ...(old ? { replaces: old.id } : {}) });
  }

  drop(id, why) { this.store.add('memo-state', { id, status: 'dropped', why }); }

  find(name) { return this.interfaces.find((i) => norm(i.name) === norm(name)); }

  share({ name, text, by, task = null }) {
    const old = this.find(name);
    if (old?.text === text) return { ...old, same: true, outdated: [] };
    const version = (old?.version || 0) + 1;
    this.store.add('interface', { name: old?.name || name.trim(), version, text, by, task });
    const now = this.find(name);
    return { ...now, before: old?.text || '', outdated: Object.entries(now.readers).filter(([a, v]) => a !== by && v < version).map(([a]) => a) };
  }

  read(name, agent) { const i = this.find(name); if (i && i.readers[agent] !== i.version) this.store.add('interface-read', { name: i.name, agent, version: i.version }); return i; }

  line(n) { return `- ${n.kind === 'decision' ? 'Decided' : n.kind === 'lesson' ? 'Learned' : n.kind === 'requirement' ? 'Required' : 'Known'}: ${n.title ? `${n.title}: ` : ''}${n.text}${n.reason ? ` Because: ${n.reason}` : ''} (${this.who(n.by)})`; }
  block(i) { return `Interface "${i.name}", version ${i.version}, by ${this.who(i.by)}:\n${i.text}`; }

  score(n, wanted, files = []) {
    const has = terms(`${n.title || n.name} ${n.text}`);
    return [...wanted].filter((w) => has.has(w)).length + (n.about?.some((a) => files.includes(a)) ? 5 : 0) + (n.kind === 'requirement' ? 3 : 0);
  }

  // The notes for one task, the most useful first, never more than max characters. agent: remembered as a reader.
  // told: { has(key), add(key) } of the conversation that gets it. What it has already is only named, not sent again. A
  // key names an exact version, so whatever changed since then is sent whole. lean: decisions that seem to be about
  // something else stay out, because the budget is running low. They can still be looked up.
  brief({ uses = [], files = [], text = '' }, max = 6000, agent = null, told = null, lean = false) {
    const wanted = terms(`${text} ${files.join(' ')}`), out = [], had = [];
    const fresh = (key, name) => { if (told?.has(key)) { had.push(name); return false; } return true; };
    let left = max - 80, skipped = 0;
    const put = (s, done) => { if (s.length + 2 > left) { skipped++; return; } left -= s.length + 2; out.push(s); done?.(); };
    const used = uses.map((u) => this.find(u)).filter(Boolean);
    const rest = this.interfaces.filter((i) => !used.includes(i)).map((i) => [i, this.score(i, wanted)]).filter(([, s]) => s > 1).sort((a, b) => b[1] - a[1]).map(([i]) => i);
    for (const i of [...used, ...rest]) if (fresh(noteKey(i), `interface "${i.name}" version ${i.version}`)) put(this.block(i), () => { told?.add(noteKey(i)); if (agent) this.read(i.name, agent); });
    // What matters most for this first. A decision that seems to be about something else is told too, while there is plenty of room.
    for (const [n, s] of this.active.map((n) => [n, this.score(n, wanted, files)]).filter(([n, s]) => s > 0 || n.kind === 'decision').sort((a, b) => b[1] - a[1])) if ((s > 0 || (!lean && left > max * 0.7)) && fresh(noteKey(n), n.title ? `"${n.title}"` : '')) put(this.line(n), () => told?.add(noteKey(n)));
    const names = had.filter(Boolean);
    if (had.length) out.push(`Unchanged since you got it in this conversation: ${names.slice(0, 8).join(', ')}${had.length > Math.min(8, names.length) ? `${names.length ? ' and ' : ''}${had.length - Math.min(8, names.length)} more` : ''}.`);
    if (skipped) out.push(`(${skipped} more. Look them up with get_shared_decisions.)`);
    return out.join('\n');
  }

  search(about = '', agent = null) {
    const wanted = terms(about), hit = (x) => !wanted.size || this.score(x, wanted) > (x.kind === 'requirement' ? 3 : 0);
    const found = [...this.interfaces.filter(hit).map((i) => { if (agent && wanted.size) this.read(i.name, agent); return wanted.size ? this.block(i) : `- Interface "${i.name}", version ${i.version}, by ${this.who(i.by)}`; }), ...this.active.filter(hit).map((n) => this.line(n))];
    return found.length ? found.slice(0, 40).join('\n') : `Nothing is written down${about ? ` about "${about}"` : ''} yet.`;
  }
}

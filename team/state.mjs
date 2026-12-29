// What a project looks like, worked out from its events and from nothing else. The server and the page in the browser
// both use this file, so what the user sees can never differ from what really happened.
export const empty = () => ({
  project: {}, run: null, runs: 0, agents: {}, tasks: {}, messages: {}, notes: {}, interfaces: {}, reviews: [], checks: [], merges: [], checkpoints: [], delivered: null, log: [], kept: [], given: [], cut: [],
});

// Two agents as one name, whoever is named first.
export const pair = (a, b) => [a, b].sort().join(' ');

const agentOf = (s, id) => (s.agents[id] ||= { id, title: id, state: 'ready', turns: 0, ms: 0, usage: { input: 0, cached: 0, output: 0, total: 0, cost: 0 }, doing: {}, editing: { task: null, files: [] }, trouble: '', limits: null, sessions: {} });
const taskOf = (s, id) => (s.tasks[id] ||= { id, state: 'CREATED', needs: [], files: [], tries: 0, history: [], changed: [] });

// The files that an agent has changed for the task it is building now, the last one at the end.
const edited = (a, files) => { a.editing.files = [...a.editing.files.filter((f) => !files.includes(f)), ...files].slice(-30); };

const HANDLERS = {
  project: (s, e) => { const { n, at, type, ...rest } = e; Object.assign(s.project, rest); },
  team: (s, e) => { for (const a of e.agents) Object.assign(agentOf(s, a.id), a); },
  run: (s, e) => { s.runs++; s.run = { id: e.id, request: e.request, mode: e.mode, to: e.to || null, state: 'running', phase: '', started: e.at, ended: 0, text: '', budget: e.budget || null, reserve: e.reserve || 0, turns: 0, fresh: 0, way: null, proposals: {}, votes: {}, plan: null, lead: null, rounds: [], solutions: {}, judgements: [], result: null, proof: '', open: [], seen: [], history: [], fallbacks: [], steps: [] }; s.tasks = {}; s.reviews = []; s.checks = []; s.merges = []; s.delivered = null; for (const a of Object.values(s.agents)) Object.assign(a, { doing: {}, editing: { task: null, files: [] }, trouble: '' }); },
  phase: (s, e) => { if (s.run) { s.run.phase = e.name; s.run.text = e.text || ''; if (!s.run.seen.includes(e.name)) s.run.seen.push(e.name); } },
  'run-state': (s, e) => { if (s.run) { s.run.state = e.state; s.run.text = e.text ?? s.run.text; s.run.why = e.why || ''; s.run.over = e.over || ''; s.run.until = e.until || 0; s.run.proof = e.proof || ''; s.run.open = e.open || []; if (!/running|paused/.test(e.state)) { s.run.ended = e.at; for (const a of Object.values(s.agents)) a.doing = {}; for (const h of s.run.history) if (!h.to) Object.assign(h, { to: e.at, status: 'stopped' }); } } },
  agent: (s, e) => { const { n, at, type, id, ...rest } = e; Object.assign(agentOf(s, id), rest); },
  // knows: what this conversation was already told, so that it is not told again
  session: (s, e) => { const a = agentOf(s, e.agent), old = a.sessions[e.seat]; a.sessions[e.seat] = { id: e.id, knows: old && old.id === e.id ? old.knows : [], ...(e.model ? { model: e.model } : {}) }; if (/^work/.test(e.seat) || !a.model) a.model = e.model || ''; },
  knows: (s, e) => { const c = agentOf(s, e.agent).sessions[e.seat]; if (c) for (const w of [].concat(e.what)) if (!c.knows.includes(w)) c.knows.push(w); },
  // The program shortened this conversation by itself, or something has to be told again. Without what: everything.
  forgot: (s, e) => { const c = agentOf(s, e.agent).sessions[e.seat]; if (c) c.knows = e.what ? c.knows.filter((w) => w !== e.what) : []; },
  turn: (s, e) => { const a = agentOf(s, e.agent); a.doing[e.seat] = { task: e.task || null, what: e.what || '', since: e.at }; if (e.seat === 'work' && a.editing.task !== (e.task || null)) a.editing = { task: e.task || null, files: [] }; if (s.run) { s.run.turns++; s.run.history.push({ agent: e.agent, seat: e.seat, task: e.task || null, what: e.what || '', from: e.at, to: 0 }); } },
  'turn-end': (s, e) => {
    const a = agentOf(s, e.agent), u = e.usage || {};
    delete a.doing[e.seat];
    a.turns++; a.ms += e.ms || 0;
    for (const k of ['input', 'cached', 'output', 'total', 'cost']) a.usage[k] += u[k] || 0;
    if (e.status === 'done') { a.trouble = ''; if (e.model) a.answered = { ...e.model, at: e.at }; }
    if (!s.run) return;
    // Text that is only read again from the cache costs little, so it is not counted here.
    s.run.fresh += (u.input || 0) + (u.output || 0);
    const h = s.run.history.findLast((x) => x.agent === e.agent && x.seat === e.seat && !x.to);
    if (h) Object.assign(h, { to: e.at, status: e.status || 'done', tokens: u.total || 0, fresh: (u.input || 0) + (u.output || 0), ...(e.untold ? { untold: true } : {}), ...(e.model ? { model: e.model } : {}), ...(e.wanted ? { wanted: e.wanted } : {}), ...(e.configured ? { configured: e.configured } : {}), ...(e.told ? { told: true } : {}), ...(e.need ? { need: e.need } : {}), ...(e.sent ? { sent: e.sent } : {}) });
  },
  // Another model than the one that was asked for did the work. by: 'service' or 'simul', who decided that.
  fallback: (s, e) => { if (s.run) { const { n, type, ...f } = e; s.run.fallbacks.push(f); } },
  retry: (s, e) => { agentOf(s, e.agent).trouble = `It tries again. ${e.text || ''}`.trim(); },
  budget: (s, e) => { if (s.run) { for (const k of ['turns', 'tokens']) if (e[k]) s.run.budget = { ...s.run.budget, [k]: e[k] }; if (e.reserve !== undefined) s.run.reserve = e.reserve; } },
  // A step of the budget was reached: 50% look, 70% save, 85% needed, 95% end, or what the user set instead.
  'budget-step': (s, e) => { if (s.run) { const { n, type, ...b } = e; s.run.steps.push(b); } },
  // What a run left when it stopped or paused before it was finished, see saved.mjs.
  saved: (s, e) => { if (s.run) { const { n, type, ...d } = e; s.run.saved = d; s.run.saves = d.id; } },
  way: (s, e) => { if (s.run) s.run.way = { name: e.name, why: e.why || '', crew: e.crew || null, advice: e.advice || s.run.way?.advice || null }; },
  proposal: (s, e) => { if (s.run) s.run.proposals[e.by] = e.data; },
  vote: (s, e) => { if (s.run) s.run.votes[e.by] = e.data; },
  position: (s, e) => { if (s.run) (s.run.rounds[e.round] ||= {})[e.by] = e.data; },
  solution: (s, e) => { if (s.run) s.run.solutions[e.by] = { commit: e.commit, files: e.files, said: e.said }; },
  judgement: (s, e) => { if (s.run) s.run.judgements.push({ by: e.by, of: e.of, ...e.data }); },
  plan: (s, e) => { if (s.run) { s.run.plan = e.plan; s.run.lead = e.by; } },
  checker: (s, e) => { if (s.run) s.run.checker = e.by; },
  places: (s, e) => { if (s.run) s.run.places = e.places; },
  result: (s, e) => { if (s.run) { const { n, type, ...r } = e; s.run.result = r; } },
  note: (s, e) => { s.log.push({ at: e.at, agent: e.agent || null, level: e.level || 'info', text: e.text }); if (s.log.length > 200) s.log.shift(); if (e.agent && e.level === 'warn') agentOf(s, e.agent).trouble = e.text; },
  action: (s, e) => {
    const a = agentOf(s, e.agent), d = a.doing[e.seat];
    if (d) d.now = e.status === 'started' ? { kind: e.kind, title: e.title } : null;
    if (e.kind === 'edit' && e.seat === 'work' && !/started|failed/.test(e.status) && e.files?.length) edited(a, e.files);
  },
  // A program often only tells about the limit that just changed.
  limits: (s, e) => {
    const a = agentOf(s, e.agent), old = a.limits?.windows || [], known = (w) => (w.used == null ? { ...w, used: old.find((o) => o.name === w.name)?.used ?? null } : w);
    a.limits = { plan: e.plan || a.limits?.plan || '', reached: e.reached, windows: [...old.map((o) => known(e.windows.find((w) => w.name === o.name) || o)), ...e.windows.filter((w) => !old.some((o) => o.name === w.name))] };
  },
  message: (s, e) => { const { n, type, kind, ...m } = e; s.messages[m.id] = { ...m, type: kind, delivery: Object.fromEntries(m.to.map((t) => [t, { state: t === 'user' ? 'delivered' : 'waiting' }])), answered: null }; const q = s.messages[m.reply_to]; if (q && (q.to.includes(m.from) || m.from === 'simul') && (m.to.includes(q.from) || q.from === 'simul') && !q.answered && kind !== 'STATUS_UPDATE') q.answered = m.id; },
  delivery: (s, e) => { const m = s.messages[e.id]; if (m) m.delivery[e.agent] = { state: e.state, how: e.how, at: e.at }; },
  // Nobody answered within the time that a question waits. An answer can still come later.
  expired: (s, e) => { const m = s.messages[e.id]; if (m) m.expired = e.at; },
  settled: (s, e) => { const m = s.messages[e.id]; if (m) m.answered = e.by || 'simul'; },
  task: (s, e) => { const { n, at, type, id, ...rest } = e; Object.assign(taskOf(s, id), rest); },
  'task-state': (s, e) => { const t = taskOf(s, e.id); t.history.push({ from: t.state, to: e.state, at: e.at, why: e.why || '' }); t.state = e.state; t.why = e.why || ''; if (e.state === 'RUNNING') { t.tries++; t.started ||= e.at; } if (/VERIFIED|FAILED|CANCELLED|SKIPPED/.test(e.state) && e.state !== 'VERIFICATION_FAILED') t.ended = e.at; },
  commit: (s, e) => { const t = e.task && taskOf(s, e.task); if (t) { t.commit = e.commit; t.commitAt = e.at; t.base = e.base; t.changed = e.files; if (e.by && e.files.length && !t.authors?.includes(e.by)) t.authors = [...(t.authors || []), e.by]; } },
  memo: (s, e) => { const { n, type, ...m } = e; s.notes[e.id] = m; if (e.replaces && s.notes[e.replaces]) s.notes[e.replaces].old = e.id; },
  'memo-state': (s, e) => { if (s.notes[e.id]) Object.assign(s.notes[e.id], { status: e.status, why: e.why || '' }); },
  interface: (s, e) => { const { n, type, ...i } = e; s.interfaces[e.name] = { ...i, readers: s.interfaces[e.name]?.readers || {} }; s.interfaces[e.name].readers[e.by] = e.version; },
  'interface-read': (s, e) => { if (s.interfaces[e.name]) s.interfaces[e.name].readers[e.agent] = e.version; },
  review: (s, e) => { const { n, type, ...r } = e; s.reviews.push(r); },
  // What all reviews of one version say together, see judge() in review.mjs.
  verdict: (s, e) => { const { n, type, task, ...v } = e; taskOf(s, task).verdict = v; },
  check: (s, e) => { const { n, type, ...c } = e; s.checks.push(c); },
  merge: (s, e) => { const { n, type, ...m } = e; s.merges.push(m); if (e.ok && e.task) taskOf(s, e.task).merged = e.commit; },
  checkpoint: (s, e) => { const { n, type, ...c } = e; s.checkpoints.push(c); },
  // Files of the user that no agent gets, and those that the user gave them after all.
  kept: (s, e) => { s.kept = e.files; },
  given: (s, e) => { s.given.push(e.path); s.kept = s.kept.filter((f) => f.path !== e.path); },
  // Two agents that the user keeps apart: neither of them writes to the other one by itself.
  link: (s, e) => { const p = pair(e.a, e.b); s.cut = s.cut.filter((x) => x !== p); if (!e.on) s.cut.push(p); },
  delivered: (s, e) => { const { n, type, ...d } = e; s.delivered = d; },
  undone: (s, e) => { if (s.delivered?.id === e.id) Object.assign(s.delivered, { undone: true, kept: e.kept || [] }); },
};

export function reduce(state, event) {
  HANDLERS[event.type]?.(state, event);
  return state;
}

// What a run used, piece by piece, from its events: by agent and by kind of work, what was expected before each turn,
// and which files were asked for more than once. The programs count in different ways, see agents/usage.mjs.
import { fresh } from '../agents/usage.mjs';
import { PHASES, phaseOf } from '../team/budget.mjs';

// Until version 0.6.4 the thinking of Antigravity was counted twice in the output. Its own sum was always right.
const right = (u) => { const { input = 0, cached = 0, output = 0, total = 0 } = u || {}; return total && input + cached + output > total ? { ...u, output: Math.max(0, total - input - cached) } : u || {}; };

export function spending(all) {
  const events = all.slice(Math.max(0, all.findLastIndex((e) => e.type === 'run'))), run = events[0], budget = Object.assign({ ...run?.budget }, ...events.filter((e) => e.type === 'budget').map(({ turns, tokens }) => ({ ...(turns ? { turns } : {}), ...(tokens ? { tokens } : {}) })));
  const agents = {}, phases = Object.fromEntries(PHASES.map((k) => [k, { share: budget.shares?.[k] ?? null, turns: 0, tokens: 0, ms: 0 }])), turns = [], open = {};
  for (const e of events) {
    const key = `${e.agent} ${e.seat || 'work'}`;
    if (e.type === 'turn') open[key] = e;
    if (e.type !== 'turn-end') continue;
    const u = right(e.usage), begun = open[key] || {}, phase = phases[phaseOf(begun.what || '')], told = !!u.total;
    const a = agents[e.agent] ||= { turns: 0, input: 0, cached: 0, written: null, output: 0, thought: null, total: 0, fresh: 0, silent: 0, cut: 0, differs: 0 };
    a.turns++; phase.turns++; phase.ms += e.ms || 0;
    for (const k of ['input', 'cached', 'output', 'total', 'differs']) a[k] += u[k] || 0;
    for (const k of ['written', 'thought']) if (u[k] !== undefined) a[k] = (a[k] || 0) + u[k];
    a.fresh += fresh(u); phase.tokens += fresh(u);
    if (!told) a.silent++;
    // The call that ran when a turn was stopped is not told by anybody.
    if (e.untold || e.status === 'stopped') a.cut++;
    turns.push({ agent: e.agent, what: begun.what || '', task: e.task || null, status: e.status, expected: begun.expects ?? null, known: begun.known || '', used: told ? fresh(u) : null, total: u.total || 0, ms: e.ms || 0 });
    delete open[key];
  }
  const files = new Map();
  for (const e of events) if (e.type === 'message' && e.kind === 'FILE_REQUEST') { const k = `${e.from} ${e.to} ${e.text.split(' (')[0]}`; files.set(k, (files.get(k) || 0) + 1); }
  const sum = (k) => Object.values(agents).reduce((n, a) => n + a[k], 0), asked = [...files.values()];
  return { limit: budget.tokens || 0, most: budget.turns || 0, used: sum('fresh'), cached: sum('cached'), total: sum('total'), cut: sum('cut'), agents, phases, turns, requests: { all: asked.reduce((a, b) => a + b, 0), again: asked.reduce((n, x) => n + x - 1, 0) } };
}

// What a run needed and what its messages led to, worked out from its events and from nothing else. What a program did
// not tell stays unknown here and is never guessed.
import { empty, reduce } from './state.mjs';
import { alike } from './words.mjs';

// What a turn was used for, by the words that say what the agent is doing.
const GROUPS = {
  planning: /^(making a proposal|comparing the proposals|writing the plan|correcting the plan|fitting in)/,
  talking: /^(answering|helping|thinking about|taking a position|debating|writing the conclusion|settling a decision|talking with)/,
  building: /^(building|fixing|solving a conflict|bringing it together|taking over good ideas)/,
  reviewing: /^(reviewing|looking at the work|judging|checking the whole project)/,
};
export const kindOfTurn = ({ what }) => Object.keys(GROUPS).find((k) => GROUPS[k].test(what || '')) || '';

// How long at least so many of these pieces of time ran at once, in milliseconds.
function covered(pieces, least = 1) {
  const edges = pieces.flatMap(([a, b]) => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let n = 0, sum = 0, last = 0;
  for (const [at, step] of edges) { if (n >= least) sum += at - last; n += step; last = at; }
  return sum;
}

// What came of a message, by what happened after it. Only facts count: that somebody read it is no result.
//   dependency  a question was answered, a file was handed over, finished work was taken over
//   decision    something was settled for everybody
//   change      somebody built with what the message told
//   defect      a mistake was found in the part of somebody else, and that part was changed
//   correction  a review asked for a change, and it was made
export const OUTCOMES = ['dependency', 'decision', 'change', 'defect', 'correction', 'none'];
function outcome(m, { messages, events, isAgent }) {
  const replied = (q) => q?.answered && isAgent(messages[q.answered]?.from);
  const built = (id, more = () => true) => { const from = m.delivery[id]?.at || m.at; return events.some((e) => e.type === 'commit' && e.by === id && e.at > from && e.files.length && more(e)); };
  const to = m.to.filter(isAgent), part = (e) => !m.task || e.task === m.task || events.some((x) => x.type === 'task' && x.id === e.task && x.fixes === m.task);
  switch (m.type) {
    case 'QUESTION': case 'HELP_REQUEST': case 'INTERFACE_REQUEST': return replied(m) ? 'dependency' : 'none';
    case 'ANSWER': return isAgent(messages[m.reply_to]?.from) ? 'dependency' : 'none';
    case 'FILE_REQUEST': return 'dependency';
    case 'DEPENDENCY_READY': return events.some((e) => e.type === 'took' && to.includes(e.agent) && e.at >= m.at) ? 'dependency' : 'none';
    case 'DECISION': return 'decision';
    case 'DESIGN_DISAGREEMENT': return replied(m) ? 'decision' : 'none';
    case 'INTERFACE': return to.some((id) => built(id)) ? 'change' : 'none';
    case 'BUG_REPORT': return to.some((id) => built(id, part)) ? 'defect' : 'none';
    case 'REVIEW_RESULT': return to.some((id) => built(id, part)) ? 'correction' : 'none';
    default: return replied(m) ? (m.needs === 'action' ? 'change' : 'dependency') : 'none';
  }
}

// A run can wait for the user for hours: at a limit, after a pause, or after it was stopped. This time is taken out, as if
// the clock had stood still, so that two runs can be compared. A turn that still runs then counts to its end.
const WAITS = (e) => e.type === 'run-state' && e.state !== 'running' && (e.state !== 'paused' || /^(budget|user)$/.test(e.why));
function still(all, first) {
  let gone = 0, since = 0;
  const out = all.slice(0, first);
  for (const e of all.slice(first)) {
    if (since && e.type === 'turn-end') since = e.at;
    if (since && e.type === 'run-state' && e.state === 'running') { gone += e.at - since; since = 0; } else if (WAITS(e)) since ||= e.at;
    out.push(gone ? { ...e, at: e.at - gone } : e);
  }
  return { events: out, gone };
}

// The numbers of the last run in these events. Every time is in seconds.
export function measure(written) {
  const first = written.findLastIndex((e) => e.type === 'run');
  if (first < 0) return null;
  const { events: all, gone } = still(written, first);
  const state = all.reduce(reduce, empty()), events = all.slice(first), { run } = state, from = run.started, to = run.ended || all.at(-1).at, s = (ms) => Math.round(ms) / 1000;
  const isAgent = (id) => Object.hasOwn(state.agents, id), of = (type) => events.filter((e) => e.type === type), since = (e) => (e ? s(e.at - from) : null);

  // The time, and what it was used for.
  const turns = run.history.map((h) => ({ ...h, group: kindOfTurn(h), piece: [h.from, h.to || to] })), checks = of('check').filter((c) => !c.reused && !c.skipped), tests = checks.map((c) => [c.at - (c.ms || 0), c.at]);
  const used = (pieces) => ({ sum: s(pieces.reduce((n, [a, b]) => n + b - a, 0)), wall: s(covered(pieces)), turns: pieces.length });
  const time = { ...Object.fromEntries(Object.keys(GROUPS).map((k) => [k, used(turns.filter((t) => t.group === k).map((t) => t.piece))])), testing: used(tests) };
  const busy = turns.map((t) => t.piece);

  // Tokens, as far as the programs told them.
  const ends = of('turn-end'), told = ends.filter((e) => e.usage?.total), keys = ['input', 'cached', 'output', 'total'];
  const tokens = told.length ? Object.fromEntries(keys.map((k) => [k, told.reduce((n, e) => n + (e.usage[k] || 0), 0)])) : null;
  const silent = [...new Set(ends.filter((e) => e.status === 'done').map((e) => e.agent))].filter((id) => !told.some((e) => e.agent === id));

  // The parts.
  const parts = Object.values(state.tasks), again = new Set(of('task-state').filter((e) => e.state === 'CHANGES_REQUIRED' && !e.joining).map((e) => e.id)), merged = parts.filter((t) => t.merged);

  // How long finished work waited until it was part of the common version, and what still had to be done after the last.
  const joined = of('merge').filter((e) => e.ok), ready = (m) => events.findLast((e) => e.at <= m.at && e !== m && ((e.type === 'commit' && e.task === m.task) || (e.type === 'check' && e.task === m.task) || (e.type === 'review' && e.task === m.task) || (e.type === 'turn-end' && e.task === m.task)))?.at ?? m.at;
  const joining = { parts: joined.length, sum: s(joined.reduce((n, m) => n + m.at - ready(m), 0)), end: joined.length ? s(to - joined.at(-1).at) : null };

  // The messages between the agents. What simul ai writes by itself, and the request that comes with every review, are
  // counted apart, because no agent decided to send them.
  const ids = new Set(of('message').map((e) => e.id)), mail = Object.values(state.messages).filter((m) => ids.has(m.id)), between = mail.filter((m) => isAgent(m.from) && m.to.some(isAgent) && m.type !== 'REVIEW_REQUEST');
  const outcomes = Object.fromEntries(OUTCOMES.map((k) => [k, 0])), kinds = {};
  for (const m of between) { const o = outcome(m, { messages: state.messages, events, isAgent }); outcomes[o]++; (kinds[m.type] ||= { sent: 0, useful: 0 }).sent++; if (o !== 'none') kinds[m.type].useful++; }
  const useful = between.length - outcomes.none;

  const asked = between.filter((m) => m.type === 'QUESTION'), questions = asked.filter((m, i) => asked.slice(0, i).some((o) => o.to.some((x) => m.to.includes(x)) && alike(o.text, m.text))).length;
  const answers = of('turn').filter((e) => e.again).length, tries = of('retry').length;

  return {
    seconds: s(to - from), waited: s(gone), firstUseful: since(of('commit').find((e) => e.files.length) || of('result')[0]), firstDone: since(of('merge').find((e) => e.ok)),
    time, joining, idle: s(to - from - covered([...busy, ...tests])), together: s(covered(busy, 2)),
    idleOf: Object.fromEntries(Object.keys(state.agents).map((id) => [id, s(to - from - covered(turns.filter((t) => t.agent === id).map((t) => t.piece)))])), turns: turns.length,
    sent: ends.reduce((n, e) => n + (e.sent || 0), 0), tokens, silent,
    parts: parts.length, finished: merged.length, firstTry: merged.filter((t) => !again.has(t.id)).length, corrections: of('task-state').filter((e) => e.state === 'CHANGES_REQUIRED' && !e.joining).length, conflicts: of('merge').filter((e) => e.conflicts?.length).length + turns.filter((t) => t.what === 'solving a conflict').length,
    messages: { between: between.length, useful, outcomes, kinds, reviews: mail.filter((m) => m.type === 'REVIEW_REQUEST').length, fromSimul: mail.filter((m) => m.from === 'simul').length },
    repeated: { questions, answers, tries, all: questions + answers + tries },
  };
}

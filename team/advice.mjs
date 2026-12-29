// How many agents a task needs, and who does what. Everything here is a plain rule that can be read and told, so no AI
// has to be paid for the choice. The rules begin with what the words of the task say. As soon as there are enough
// finished runs of the same kind, those count more. What nobody measured is not given as a number of seconds.
import { counting } from '../agents/limits.mjs';
import { chooseAgent } from './tasks.mjs';

// From the smallest group to the largest. builders: how many build at once. plan: who thinks about it before.
export const WAYS = {
  solo: { title: 'One developer', builders: 1, plan: '' },
  pair: { title: 'One developer and one reviewer', builders: 1, plan: '' },
  duo: { title: 'Two developers in parallel', builders: 2, plan: 'one' },
  checked: { title: 'Two developers and one reviewer', builders: 2, plan: 'one' },
  trio: { title: 'Three developers in parallel', builders: 3, plan: 'one' },
  compete: { title: 'Competition', builders: 3, plan: '' },
  team: { title: 'Full collaboration', builders: 3, plan: 'all' },
};
const NEEDS = { solo: 1, pair: 2, duo: 2, checked: 3, trio: 3, compete: 2, team: 2 }, ORDER = Object.keys(WAYS), ENOUGH = 3;

const BUILDS = /\b(build|create|make|add|implement|write|develop|fix|change|rename|remove|delete|update|refactor|design|set ?up|generate|convert|translate|replace|improve|install|move|correct|finish|test)\b/i;
const DEBATES = /\b(debate|discuss|compare|pros and cons|which (one )?is (better|best)|what is (better|the best)|should (we|i)\b|better to\b|versus|vs\.?)\b/i;
const ASKS = /^\s*(what|why|how|where|which|who|when|is|are|does|do|did|can|could|explain|tell me|show me)\b/i;
// "SQLite or Postgres?" is a choice. "Does it read or write files?" is a question about facts.
const CHOICE = (t) => /\?\s*$/.test(t) && t.length < 300 && /\bor\b(?!\s+not\b)/i.test(t) && !BUILDS.test(t) && (!ASKS.test(t) || /\b(better|best|faster|easier|simpler|cheaper|safer|prefer|recommend)\b/i.test(t));
const SMALL = /\b(fix|rename|typo|colou?r|bigger|smaller|label|title|text|button|spacing|margin|align|remove|correct|bump|icon|wording|spelling)\b/i;
const LARGE = /\b(app|application|platform|system|website|web ?site|service|backend|frontend|database|whole|entire|everything|redesign|rewrite|from scratch|architecture)\b/i;
const isSmall = (t, files) => files > 0 && t.length < 200 && SMALL.test(t) && !LARGE.test(t);

// What kind of request it is.
export function classify(text, { files, agents }) {
  const t = String(text).trim();
  if (/^\s*(debate|discuss|compare)\b/i.test(t) || CHOICE(t) || (DEBATES.test(t) && !/\b(build|implement|develop)\b/i.test(t) && t.length < 600 && (/\?\s*$/.test(t) || /\b(debate|discuss)\b/i.test(t)))) return agents > 1 ? { name: 'debate', why: 'It is a question with more than one good answer, so everybody gives their view.' } : { name: 'direct', why: 'It is a question.' };
  if ((/\?\s*$/.test(t) || ASKS.test(t)) && (!BUILDS.test(t) || /^\s*(what|why|where|who|when|how (does|do|is|are|did|was)|does|did|is|are|was|were|has|have)\b/i.test(t))) return { name: 'direct', why: 'It is a question, and one agent is enough to answer it.' };
  if (agents < 2) return { name: 'pair', why: 'Only one agent is available.' };
  if (isSmall(t, files)) return { name: 'pair', why: 'It is a small change, so one agent builds it and another one checks it.' };
  return { name: 'team', why: 'It is more than a small change, so the whole team plans and builds it.' };
}

// The areas that a text names. Pieces of the same area cannot be built side by side without getting in each other's way.
const AREAS = {
  frontend: /\b(page|pages|front-?end|ui|interface|screen|screens|button|buttons|form|css|html|layout|responsive|dashboard|browser)\b/i,
  backend: /\b(server|back-?end|api|apis|endpoint|endpoints|route|routes|node(\.js)?|express|http|login|auth\w*)\b/i,
  data: /\b(database|storage|stored?|persist\w*|sqlite|postgres\w*|saved|json file|data model|migration\w*)\b/i,
  tests: /\b(automated tests?|unit tests?|tests|test suite|end-to-end)\b/i, docs: /\b(readme|documentation|docs|guide|manual|changelog)\b/i,
};
export const areasOf = (text) => Object.keys(AREAS).filter((k) => AREAS[k].test(text));
const PARTS = [['frontend', ['frontend'], 'the page'], ['backend', ['backend', 'data'], 'the server'], ['tests', ['tests'], 'the tests'], ['docs', ['docs'], 'the texts']];

// Words that say that something about the plan is not decided yet, or that the whole structure is in question. There,
// several independent proposals are worth their price. A long text that names its parts is not unclear.
const UNSETTLED = /\b(architecture|re-?design|re-?write|re-?architect|migrat(e|ion)|not sure|unsure|(don'?t|do not) know|no idea|you decide|up to you|suggest|recommend|figure out|best (way|approach|architecture|technology|structure)|which (technology|database|framework|language|stack|approach|structure)|should (we|i|it))\b/i;

// size: small, medium or large. unsettled: a decision about the structure is open. parts: how many pieces can be built side by side. links: how many pairs of them have to
// agree on something, because one uses the other.
export function complexityOf(request, files) {
  const t = String(request).trim(), areas = areasOf(t), parts = PARTS.filter(([, a]) => a.some((x) => areas.includes(x))), n = parts.filter(([k]) => k !== 'docs').length;
  const open = !areas.length && LARGE.test(t), size = isSmall(t, files) ? 'small' : open || (parts.length >= 3 && t.length > 2000) || /\b(platform|architecture|redesign|rewrite|from scratch)\b/i.test(t) ? 'large' : 'medium';
  return { size, open, unsettled: size !== 'small' && UNSETTLED.test(t), areas, parts: Math.max(1, parts.length), links: n > 1 ? (n * (n - 1)) / 2 : 0, groups: parts };
}

const mid = (l) => { const a = [...l].sort((x, y) => x - y); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
const both = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || '');
const count = (n, word) => `${['no', 'one', 'two', 'three', 'four'][n] || n} ${word}${n === 1 ? '' : 's'}`;

// How many turns each way takes, at least and at most: they follow from the way itself. The text of a turn was about
// 3,200 characters in the simulated trials. Times and tokens only come from finished runs.
const TEXT = 3200;
function estimate(name, { parts, size }, agents, runs) {
  const p = Math.min(parts, WAYS[name].builders) || 1, n = Math.max(2, Math.min(3, agents)), work = Math.max(p, Math.min(WAYS[name].builders, n));
  const split = {
    solo: { planning: 0, building: 1, reviewing: 0 }, pair: { planning: 0, building: 1, reviewing: 1 }, compete: { planning: 0, building: n, reviewing: n * (n - 1) + 1 },
    team: { planning: n + 1, building: work, reviewing: work + 1 },
  }[name] || { planning: 1, building: work, reviewing: work + 1 };
  const least = split.planning + split.building + split.reviewing, more = { solo: 2, pair: 4, compete: 4, team: work * 2 + (size === 'large' ? n : 0) + 2 }[name] ?? work * 2 + 1;
  const own = runs.filter((r) => r.way === name), enough = own.length >= ENOUGH, of = (k) => { const l = own.map((r) => r[k]).filter((x) => x != null); return enough && l.length >= ENOUGH ? Math.round(mid(l)) : null; };
  return {
    name, title: WAYS[name].title, turns: enough ? [Math.min(...own.map((r) => r.turns)), Math.max(...own.map((r) => r.turns))] : [least, least + more], split, parallel: WAYS[name].builders > 1 ? work : 1,
    sent: enough ? of('sent') : least * TEXT, tokens: of('tokens'), seconds: of('seconds'), range: enough ? [Math.min(...own.map((r) => r.seconds)), Math.max(...own.map((r) => r.seconds))] : null,
    overhead: enough ? { planning: Math.round(mid(own.map((r) => r.time.planning))), talking: Math.round(mid(own.map((r) => r.time.talking))), reviewing: Math.round(mid(own.map((r) => r.time.reviewing))) } : null,
    verified: enough ? own.filter((r) => r.proof === 'verified').length / own.length : null, basis: enough ? 'history' : 'rule', runs: own.length,
  };
}

// The split that is used as long as nobody knows better.
const USUAL = { frontend: 'antigravity', backend: 'claude-code', tests: 'codex' };

// agents: [{ id, title, state, family, model, limits, hint }]. rate, time: as for chooseAgent. history: finished runs, see
// history.mjs. want: a way that the user chose, which is then kept whenever there are enough agents for it.
export function advise({ request, files = 0, agents, history = [], roles = {}, rate = () => null, time = () => null, reserve = 0, depth = 'auto', want = '', to = null }) {
  const c = complexityOf(request, files), { groups, ...complexity } = c;
  const used = (a) => counting((a.limits || a.usage)?.windows, a.model).filter((w) => w.used != null).sort((x, y) => y.used - x.used)[0];
  const stop = (a) => { const w = used(a); return a.state !== 'ready' ? a.hint || 'It is not ready.' : w && w.used >= 100 - reserve ? `${Math.round(w.used)}% of its plan is used (${w.name})${reserve ? `, and you keep ${reserve}% for yourself` : ''}.` : ''; };
  const free = agents.filter((a) => !stop(a)), n = free.length, runs = history.filter((r) => r.state === 'done' && r.size === c.size);
  const estimates = ORDER.filter((k) => NEEDS[k] <= Math.max(n, 1)).map((k) => estimate(k, c, n, runs)), of = (k) => estimates.find((e) => e.name === k);

  // ---- which way ----
  const where = both(groups.map(([, , w]) => w)), smaller = { team: n >= 2 ? 'team' : 'solo', trio: n >= 3 ? 'trio' : n === 2 ? 'duo' : 'solo', checked: n >= 3 ? 'checked' : n === 2 ? 'duo' : 'solo', duo: n >= 2 ? 'duo' : 'solo', compete: n >= 2 ? 'compete' : 'solo', pair: n >= 2 ? 'pair' : 'solo', solo: 'solo' };
  let name, why;
  if (/\b(compete|competition|several solutions|different solutions|best of (two|three))\b/i.test(request)) [name, why] = ['compete', 'You want solutions that compete, so each one builds its own, and tests and marks decide.'];
  else if (c.size === 'small') [name, why] = ['pair', 'It is a small change in a project that exists, so one agent builds it and another one checks it.'];
  else if (c.open) [name, why] = ['team', 'It does not say which parts belong to it, so everybody proposes first, and that settles what is built.'];
  else if (c.unsettled) [name, why] = ['team', 'Something about its structure is not settled yet, and a mistake there would be expensive. So everybody proposes first.'];
  else if (c.size === 'large' && c.parts < 2) [name, why] = ['team', 'It is large and names no parts that can be built side by side, so everybody proposes first how to split it.'];
  else if (c.parts >= 3) [name, why] = ['trio', `It has ${count(c.parts, 'part')} that can be built at the same time: ${where}. It is clear what is wanted, so one of them writes the plan for all.`];
  else if (c.parts === 2) [name, why] = ['checked', `It has two parts that can be built at the same time, ${where}, and somebody who built neither reads both.`];
  else [name, why] = ['pair', `It touches one area${where ? `, ${where}` : ''}, and two agents would get in each other's way there. So one builds it and another one checks it.`];
  if (depth === 'fast' && name === 'team') [name, why] = ['trio', 'You want it fast, so one of them writes the plan without proposals of the others.'];
  if (depth === 'deep' && /^(checked|trio)$/.test(name)) [name, why] = ['team', 'You want everything to be discussed, so everybody proposes first.'];
  const rule = name;
  // Own results count more than the rule: a smaller group that was clearly faster and verified as often.
  const now = of(name), better = now?.basis === 'history' && estimates.filter((e) => e.basis === 'history' && ORDER.indexOf(e.name) < ORDER.indexOf(name) && e.seconds <= now.seconds * 0.9 && e.verified >= now.verified).sort((a, b) => a.seconds - b.seconds)[0];
  if (better && name !== 'compete') { why = `${WAYS[better.name].title} took ${better.seconds} s here in ${better.runs} earlier runs of this size, ${WAYS[name].title.toLowerCase()} ${now.seconds} s, and the results were verified as often.`; name = better.name; }
  if (want) { name = want; why = 'You chose it.'; }
  if (smaller[name] !== name) { why = `${n ? `Only ${both(free.map((a) => a.title))} can work now` : 'Nobody can work now'}, so ${WAYS[name].title.toLowerCase()} is not possible.${want ? '' : ` ${why}`}`; name = smaller[name]; }

  // ---- who does what ----
  const queued = {}, taken = [], role = new Map(), evidence = { roles, rate, time, reserve };
  const give = (kind, what, left) => {
    const usual = left.find((a) => (a.family || a.id) === USUAL[kind]), known = left.some((a) => rate(a.id, kind) !== null) || roles[kind];
    const x = !known && usual ? { id: usual.id, why: `${usual.title}: it usually gets this part. There are no results of its own yet that speak for or against it.` } : chooseAgent({ kind }, left, { ...evidence, queued });
    if (x && !known && !usual) x.why = `${free.find((a) => a.id === x.id).title}: it is free, and nobody has results of their own yet.`;
    return x;
  };
  const many = Math.min(WAYS[name].builders, n), kinds = groups.map(([k, , w]) => [k, w]);
  while (kinds.length < many) kinds.push(['other', '']);
  const named = to && free.find((a) => a.id === to);
  for (const [kind, what] of kinds.slice(0, many)) {
    const x = named && many === 1 ? { id: to, why: 'You chose it.' } : give(kind, what, free.filter((a) => !taken.includes(a.id)));
    if (!x) break;
    taken.push(x.id);
    role.set(x.id, { role: 'builds', part: what, why: x.why });
  }
  const rest = free.filter((a) => !taken.includes(a.id)), readers = /^(pair|checked)$/.test(name) ? rest.sort((a, b) => (rate(b.id, 'review') ?? 0.5) - (rate(a.id, 'review') ?? 0.5) || (used(a)?.used ?? 50) - (used(b)?.used ?? 50)).slice(0, 1) : [];
  for (const a of readers) role.set(a.id, { role: 'reviews', part: '', why: `${a.title}: it reads what ${both(taken.map((id) => free.find((x) => x.id === id).title))} built, because nobody should only check their own work.` });
  const out = agents.map((a) => ({ id: a.id, title: a.title, ...(role.get(a.id) || (stop(a) ? { role: 'cannot work', part: '', why: stop(a) } : { role: 'is not needed', part: '', why: 'One more would only add text to read and things to agree on here. It takes over when somebody falls out.' })) }));

  const e = of(name), least = runs.filter((r) => r.way === name).length;
  return {
    name, title: WAYS[name].title, rule, why, complexity, agents: out, crew: { builders: taken, reviewers: readers.map((a) => a.id), lead: taken.find((id) => id === out.find((a) => a.part === 'the server')?.id) || taken[0] || null }, estimates,
    allowance: free.map((a) => { const w = used(a); return w ? `${a.title}: ${Math.round(w.used)}% of its plan is used (${w.name}).` : `${a.title} does not tell what is left of its plan.`; }),
    note: e?.basis === 'history' ? `The time comes from ${e.runs} finished runs of this size on this computer. It is no promise.` : `There are ${least ? `only ${least} finished runs of this kind, which is not enough` : 'no earlier runs of this kind'}, so nobody can say how long it takes.`,
  };
}

// The same with questions, for which nothing is built.
export function recommend(o) {
  const free = o.agents.filter((a) => a.state === 'ready').length, c = classify(o.request, { files: o.files, agents: free });
  return /^(direct|debate)$/.test(c.name) ? { ...c, title: c.name === 'direct' ? 'One agent answers' : 'Debate', agents: [], estimates: [], allowance: [], note: '' } : advise(o);
}

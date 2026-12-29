// The ways in which the team can work on one instruction. Each one really runs differently.
import { parseJSON } from '../files.mjs';
import { advise, recommend, WAYS } from './advice.mjs';
import { blind, build, discuss } from './build.mjs';
import * as prompts from './prompts.mjs';
import { proofOf } from './report.mjs';
import { failures } from './review.mjs';
import { checkPlan, chooseAgent, failing } from './tasks.mjs';
import { firstLine } from './words.mjs';

const phase = (team, name, text = '') => { if (team.run.phase !== name || team.run.text !== text) team.store.add('phase', { name, text }); };
// proof: whether what is finished is verified too, and what is open when it is not.
const end = (team, state, text) => team.store.add('run-state', { state, text, ...(state === 'done' ? proofOf(team.state) : {}) });
const names = (team, ids) => ids.map((i) => team.title(i)).join(' and ');

// Nobody is there to do anything. The user has to know the reason of each one.
function nobody(team) {
  const why = team.agents.map((a) => team.state.agents[a.id]).map((a) => `${a.title}: ${a.hint || a.state}`).join(' ');
  return new Error(`No agent can work now. ${why}`);
}

// Tests that fail before the team has changed anything are not held against anybody later. They run while the others
// already think or build: tests go one after another, so every later result can be compared with this one.
function before(team) {
  if (team.before) return;
  team.before = [];
  team.aside(async () => {
    await team.check('main', { first: true });
    if (team.before.length) team.tell('Some tests of this project already fail before the team begins. They are not counted against the new work.', { level: 'warn' });
  });
}

// ---- A: development as a team ----

// Everybody makes a proposal of their own at the same time, without seeing the others. The last one is not waited for
// forever.
async function propose(team) {
  const { run, store, settings } = team, files = await team.overview(), late = new AbortController();
  phase(team, 'proposals', 'Everybody thinks about it on their own first.');
  const missing = team.available().filter((a) => !run.proposals[a.id]);
  const jobs = missing.map(async (a) => {
    const r = await team.desk(a.id, prompts.propose({ request: run.request, files }), { what: 'making a proposal', signal: late.signal });
    if (r.status !== 'done' || !r.text) return;
    const data = parseJSON(r.text);
    store.add('proposal', { by: a.id, data: data?.approach ? data : { text: r.text } });
  });
  const all = Promise.all(jobs);
  if (jobs.length > 2) {
    let left = jobs.length;
    for (const j of jobs) j.then(() => { if (--left === 1) team.later(settings.graceMs, () => late.abort()); });
  }
  await all;
  if (team.stopping) return;
  if (Object.keys(run.proposals).length) return;
  if (team.available().length || !await team.someone()) throw nobody(team);
  await propose(team);
}

// Everybody compares the proposals. Nobody can vote for themselves, so support has to be earned. Two agents could only
// name each other, which decides nothing, and who writes the plan reads the other proposals anyway. In a job that nobody
// finds large, a mistake in the plan is cheap to correct later, and this round costs a turn of everybody. So it only
// happens when it can change something, or when the user wants everything to be discussed.
async function compare(team) {
  const { run, store, settings: { depth } } = team, ids = Object.keys(run.proposals);
  const large = Object.values(run.proposals).some((p) => /^large/i.test(p.size || ''));
  if (ids.length < 2 || depth === 'fast' || (depth !== 'deep' && (ids.length === 2 || !large))) return;
  phase(team, 'comparison', 'They compare their proposals and object where something would go wrong.');
  await Promise.all(team.available().filter((a) => !run.votes[a.id] && run.proposals[a.id]).map(async (a) => {
    const others = ids.filter((i) => i !== a.id);
    // The proposals are messages: each one is read by the others before they vote.
    const r = await team.desk(a.id, prompts.vote({ others: others.map((i) => ({ id: i, title: `${team.title(i)} (id "${i}")`, data: run.proposals[i] })) }), { what: 'comparing the proposals' });
    const data = r.status === 'done' && parseJSON(r.text);
    if (data) store.add('vote', { by: a.id, data: { ...data, best: team.agentId(data.best), take: [].concat(data.take || []), objections: [].concat(data.objections || []).filter((o) => o?.point) } });
  }));
}

// The order in which the agents are asked to write the plan: support first, then how good their plans were before, then
// in turns, so that nobody is the leader forever.
function lead(team) {
  const { run } = team, ids = team.agents.map((a) => a.id), n = ids.length;
  const votes = (id) => Object.entries(run.votes).filter(([by, v]) => by !== id && v.best === id).length;
  const against = (id) => Object.values(run.votes).flatMap((v) => v.objections).filter((o) => team.agentId(o.to) === id).length;
  const turn = (id) => (ids.indexOf(id) - run.id % n + n) % n;
  const first = (id) => +(run.way?.crew?.lead === id);
  return team.members().map((a) => a.id).sort((a, b) => first(b) - first(a) || votes(b) - votes(a) || against(a) - against(b) || (team.rate(b, 'plan') ?? 0.5) - (team.rate(a, 'plan') ?? 0.5) || turn(a) - turn(b));
}

// The best supported author writes the plan, with everything the others said. Plain code checks it.
async function plan(team) {
  const { run, store, settings, board, memory } = team, ids = team.agents.map((a) => a.id), files = Object.keys(run.proposals).length ? '' : await team.overview();
  phase(team, 'plan', '');
  for (const [i, who] of lead(team).entries()) {
    phase(team, 'plan', `${team.title(who)} writes the plan, because ${i ? 'the first plan could not be used' : Object.keys(run.votes).length ? 'its proposal had the most support' : run.way?.crew ? 'it builds the part that the others use, or its plans worked best so far' : 'its plans worked best so far, or it is its turn'}.`);
    const by = (list) => Object.entries(list).map(([id, data]) => ({ id, title: team.title(id), data }));
    const own = !!run.proposals[who];
    let r = await team.desk(who, prompts.plan({ request: run.request, files, full: !own, proposals: by(run.proposals).filter((p) => !run.votes[who] || p.id === who || !own), votes: by(run.votes).filter((v) => v.id !== who).map((v) => ({ ...v, best: team.title(v.data.best) })), team: team.builders(), roles: Object.fromEntries(Object.entries(settings.roles).map(([k, id]) => [k, id])), wishes: team.wishes }), { what: 'writing the plan', priority: 5 });
    for (let tries = 0; r.status === 'done' && !team.stopping; tries++) {
      const p = parseJSON(r.text), { problems, tasks } = p ? checkPlan(p, ids, (x) => team.agentId(x)) : { problems: ['The plan is not valid JSON.'], tasks: [] };
      if (!problems.length) return use(team, who, p, tasks);
      if (tries >= 2) break;
      store.add('plan-problems', { by: who, problems });
      r = await team.desk(who, prompts.planAgain(problems), { what: 'correcting the plan', priority: 5, asked: true });
    }
    if (team.stopping) return;
  }
  // No plan could be used. The work is not split then: one does it, the others check it.
  const who = lead(team)[0];
  if (!who) throw nobody(team);
  team.tell('No plan could be used, so one agent builds it and another one checks it.', { level: 'warn' });
  board.add([whole(team, who)]);
}

// The plan becomes tasks, decisions and interfaces that everybody knows.
function use(team, by, p, tasks) {
  const { store, board, memory } = team, ready = team.builders(), queued = {};
  for (const t of tasks) {
    // The plan proposes who does what. What the user decided, and real results, count more.
    const c = chooseAgent(t, ready, { ...team.evidence(t), queued });
    if (c && c.id !== t.owner) Object.assign(t, { owner: c.id, chosen: c.why });
    queued[t.owner] = (queued[t.owner] || 0) + 1;
  }
  const { problems, tasks: _, ...rest } = p;
  store.add('plan', { by, plan: { summary: String(rest.summary || ''), commands: rest.commands && typeof rest.commands === 'object' ? rest.commands : {}, decisions: [].concat(rest.decisions || []), interfaces: [].concat(rest.interfaces || []) } });
  for (const d of team.run.plan.decisions) if (d?.decision) memory.save({ kind: 'decision', title: String(d.title || ''), text: String(d.decision), why: String(d.reason || ''), by });
  for (const i of team.run.plan.interfaces) if (i?.name && i.content) { const t = tasks.find((x) => x.provides.includes(i.name)); memory.share({ name: String(i.name), text: typeof i.content === 'string' ? i.content : JSON.stringify(i.content, null, 2), by: t?.owner || (team.seats[i.owner] ? i.owner : by), task: t?.id || null }); }
  board.add(tasks);
}

async function development(team) {
  before(team);
  const ready = team.available().length, one = WAYS[team.run.way?.name]?.plan === 'one', dear = !one && !team.board.all.length && !Object.keys(team.run.proposals).length && !team.budget.room('planning', ready + 1);
  if (dear) team.tell('One of them writes the plan alone, because a proposal of everybody would take too much of the budget.');
  if (!team.board.all.length && (one || dear)) {
    // One of them writes the plan alone. The others do not wait for it with a proposal of their own.
    for (const a of team.builders()) team.warm(a.id);
    await plan(team);
    if (team.stopping) return;
  } else if (!team.board.all.length) {
    await propose(team);
    if (team.stopping) return;
    // A small job gets one builder and one reviewer. More planning would only cost time and money.
    const all = Object.values(team.run.proposals), small = all.filter((p) => /^small/i.test(p.size || '')).length;
    if (small * 2 > all.length) {
      const best = {};
      for (const [by, p] of Object.entries(team.run.proposals)) for (const x of p.parts || []) { const id = team.agentId(x.best); if (team.seats[id]) best[id] = (best[id] || 0) + (id === by ? 0.5 : 1); }
      const who = Object.entries(best).filter(([id]) => team.available().some((a) => a.id === id)).sort((a, b) => b[1] - a[1])[0]?.[0] || lead(team)[0];
      team.store.add('way', { name: 'pair', why: `Most of the team finds this small, so ${team.title(who)} builds it and one other checks it.` });
      team.board.add([whole(team, who, small === all.length ? { risk: 'low' } : {})]);
    } else {
      // Some programs need seconds to start, so they start while the plan is still being made.
      for (const a of team.available()) team.warm(a.id);
      await compare(team);
      if (team.stopping) return;
      await plan(team);
      if (team.stopping) return;
    }
  }
  await work(team);
}

// The whole instruction as one task.
const whole = (team, owner, more = {}) => ({ id: 'T1', title: firstLine(team.run.request, 60), kind: 'other', owner, goal: team.run.request, whole: true, files: [], needs: [], uses: [], provides: [], done_when: ['Everything the user asked for works, and you tried it out.'], risk: 'normal', open: '', ...more });

// ---- building, the last check, and the result ----

async function work(team) {
  const { board, store } = team;
  for (let round = 0; !team.stopping; round++) {
    if (board.all.some((t) => !t.merged)) {
      phase(team, 'build', board.all.length > 1 ? 'They build at the same time, each one in a copy of the project.' : '');
      discuss(team);
      await build(team);
    }
    if (team.stopping) return;
    const rest = board.all.filter((t) => !t.merged);
    if (rest.length) {
      if (!team.available().length && !board.all.some((t) => t.merged)) throw nobody(team);
      const first = rest.find((t) => t.state === 'FAILED') || rest[0];
      return end(team, 'incomplete', `${rest.map((t) => `${t.id} ${t.title}`).join(', ')} could not be finished. ${first.id}: ${first.why || 'Nobody was available for it.'} Everything so far is saved. You can continue, or say what should be done differently.`);
    }
    if (board.all.length > 1) phase(team, 'final', 'The whole project is checked against what you asked for.');
    const f = await final(team, round);
    if (team.stopping) return;
    if (!f) return end(team, 'incomplete', 'Everything is built and checked in parts, but nobody could give a last check of the whole project that counts. You can continue to try it again.');
    store.add('result', f.result);
    // What the user said in the meantime may still become a task.
    while (team.fitting && !team.stopping) await team.change();
    if (team.stopping) return;
    if (!f.tasks.length && board.all.some((t) => !t.merged)) continue;
    if (!f.tasks.length) return done(team);
    if (round >= (team.settings.corrections || 2)) return end(team, 'incomplete', `Not everything is there yet: ${f.tasks.map((t) => t.goal.split('\n').slice(1).join(' ')).join(' ')}`);
    board.add(f.tasks);
  }
}

async function done(team) {
  const { run, settings, store } = team;
  if (run.lead) team.record?.part(team.family(run.lead), 'plan', !team.board.all.some((t) => t.from === 'final'));
  let text = run.result.summary || 'It is finished.';
  const chat = team.board.all.find((t) => t.chat);
  if (chat) await team.post.send({ from: chat.owner, to: 'user', type: 'ANSWER', text, given: 'turn' });
  if (settings.deliver && team.board.all.some((t) => t.changed.length)) {
    const d = await team.deliver();
    if (d.conflicts.length) { text += ` You changed ${d.conflicts.join(', ')} yourself in the meantime, so your version stays there.`; team.tell(`Not written into your folder, because you changed the same lines yourself: ${d.conflicts.join(', ')}`, { level: 'warn' }); }
  }
  end(team, 'done', text);
}

// Someone looks at the whole project as if seeing it for the first time: the one who wrote the least of it.
async function final(team, round) {
  const { board, repo, store, run } = team, commit = await repo.rev('main'), c = await team.check(commit), seen = await tried(team);
  if (team.stopping) return null;
  const only = board.all.length === 1 && board.all[0].whole ? board.all[0] : null;
  // With a single task, its review was already a check of the whole.
  if (only && !failing(c)) return { result: { summary: only.said || '', how_to_use: '', requirements: [], notChecked: open(team), issues: [], commit, ...(run.places ? { places: run.places } : {}) }, tasks: [] };
  const wrote = {};
  for (const t of board.all) wrote[t.owner] = (wrote[t.owner] || 0) + t.changed.reduce((n, f) => n + f.add + f.del, 0);
  const order = team.members().map((a) => a.id).sort((a, b) => (wrote[a] || 0) - (wrote[b] || 0));
  if (run.checker && order.includes(run.checker)) order.unshift(...order.splice(order.indexOf(run.checker), 1));
  for (const who of order) {
    let r = await team.desk(who, ({ told }) => prompts.final({ known: told.has(`run:${run.id}`),  request: run.request, wishes: team.wishes, tasks: board.all.map((t) => ({ ...t, ownerTitle: team.title(t.owner) })), check: c, start: run.plan?.commands?.start, blind: team.can(who, 'servers') ? board.all.filter((t) => blind(team, t)).map((t) => `${t.id} ${t.title}`) : [], tried: seen, again: round > 0 }), { commit, what: 'checking the whole project', priority: 5 });
    let o = r.status === 'done' && parseJSON(r.text);
    if (r.status === 'done' && !Array.isArray(o?.requirements)) { r = await team.desk(who, prompts.reviewAgain('It has to be the JSON from the instruction, with "requirements".'), { commit, what: 'checking the whole project', priority: 9, asked: true }); o = r.status === 'done' && parseJSON(r.text); }
    if (team.stopping) return null;
    if (!Array.isArray(o?.requirements)) continue;
    store.add('checker', { by: who });
    const requirements = o.requirements.filter((x) => x?.text).map((x) => ({ text: String(x.text), met: /^y/i.test(x.met) || x.met === true ? 'yes' : /^n/i.test(x.met) || x.met === false ? 'no' : 'unknown', proof: String(x.proof || '') }));
    const issues = [].concat(o.issues || []).filter((x) => x?.description);
    return { result: { by: who, commit, summary: String(o.summary || ''), how_to_use: String(o.how_to_use || ''), requirements, issues: issues.filter((x) => x.severity === 'minor'), notChecked: [...open(team), ...requirements.filter((x) => x.met === 'unknown').map((x) => x.text)] }, tasks: repairs(team, requirements.filter((x) => x.met === 'no'), issues.filter((x) => x.severity !== 'minor'), c) };
  }
  return null;
}

// What a reviewer saw in the running program, for parts whose files did not change since. The one who does the last check
// may not be able to open a browser, and nobody has to do the same twice.
async function tried(team) {
  const now = await team.repo.versions('main'), cut = (l, most) => { const out = []; for (const x of l.map((y) => String(y).replace(/\s+/g, ' ').trim())) if ((most -= x.length) >= 0) out.push(x); return out; };
  return team.board.all.flatMap((t) => {
    const r = team.board.reviews(t).findLast((x) => x.live && x.status === 'APPROVED' && x.checked?.length && x.files.every((f) => (/^(missing|deleted)$/.test(f.version) ? !now[f.path] : f.version === now[f.path])));
    return r ? [{ part: `${t.id} ${t.title}`, by: team.title(r.by), checked: cut(r.checked, 3000), not: cut(r.notChecked || [], 800) }] : [];
  });
}

// What the reviewers could not check. The user gets to know it.
const open = (team) => [...new Set(team.board.all.flatMap((t) => team.board.reviews(t).flatMap((r) => r.notChecked || [])))];

// What is missing at the end becomes a task for the one who knows that part. One task for each of them.
function repairs(team, missing, issues, c) {
  const { board } = team, groups = new Map();
  const words = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\d]{3,}/gu) || []), alike = (a, b) => { const y = words(b); return [...words(a)].filter((w) => y.has(w)).length; };
  const put = (owner, text, file) => { const g = groups.get(owner) || { lines: [], files: new Set() }; g.lines.push(text); if (file) g.files.add(file); groups.set(owner, g); };
  const ownerOf = (x) => board.tasks[x.task]?.owner || board.all.findLast((t) => t.changed.some((f) => f.path === x.file))?.owner;
  const someone = () => chooseAgent({ kind: 'other' }, team.available(), { ...team.evidence(), roles: {} })?.id || team.agents[0].id;
  for (const i of issues) put(ownerOf(i) || someone(), `${i.file ? `${i.file}: ` : ''}${i.description}${i.recommendation ? ` Suggestion: ${i.recommendation}` : ''}`, i.file);
  for (const m of missing) {
    // A requirement and a problem are often the same thing in other words.
    const twin = issues.map((i) => [i, alike(m.text, i.description)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
    const t = board.all.map((x) => [x, alike(m.text, `${x.title} ${x.goal} ${x.done_when.join(' ')}`)]).sort((a, b) => b[1] - a[1])[0];
    put((twin && ownerOf(twin)) || (t[1] > 0 && t[0].owner) || someone(), `The user asked for this, and it is not there: ${m.text}${m.proof ? ` (${m.proof})` : ''}`);
  }
  if (failing(c)) put(someone(), `The tests of the whole project fail. simul ai ran "${c.command}":\n${c.output.slice(-3000)}`);
  let n = +board.next.slice(1);
  return [...groups].map(([owner, g]) => ({ id: `T${n++}`, title: firstLine(g.lines[0], 60), kind: 'other', owner, from: 'final', goal: `The last check of the whole project found this:\n${g.lines.map((l) => `- ${l}`).join('\n')}`, files: [...g.files], needs: [], uses: [], provides: [], done_when: ['What was found is solved, and you tried it out.'], risk: 'normal', open: '' }));
}

// ---- B: debate ----

// Everybody takes a position alone, then they answer each other until they agree or nothing new can be expected.
async function debate(team) {
  const { run, store, settings, memory } = team, max = { fast: 1, deep: 3 }[settings.depth] || 2;
  const ask = async (id, round, prompt) => {
    if (run.rounds[round]?.[id]) return;
    const r = await team.desk(id, prompt, { what: round ? `debating, round ${round}` : 'taking a position' });
    if (r.status !== 'done' || !r.text) return;
    const o = parseJSON(r.text), data = o?.position ? { position: String(o.position), reasons: list(o.reasons), changed: String(o.changed || ''), agree: o.agree === true, to: [].concat(o.to || []).filter((x) => x?.point).map((x) => ({ ...x, id: team.title(team.agentId(x.id)) })) } : { position: r.text, reasons: [], agree: false, to: [] };
    store.add('position', { by: id, round, data });
    const people = team.agents.map((a) => a.id).filter((x) => x !== id);
    if (people.length) await team.post.send({ from: id, to: people, type: 'DESIGN_PROPOSAL', text: words(data), thread: `debate-${run.id}`, given: 'turn' });
  };
  phase(team, 'positions', 'Everybody takes a position on their own first.');
  const files = await team.overview();
  await Promise.all(team.available().map((a) => ask(a.id, 0, prompts.position({ topic: run.request, files }))));
  if (team.stopping) return;
  if (!run.rounds[0]) throw nobody(team);
  const latest = (id) => run.rounds.findLast((r) => r?.[id])?.[id];
  for (let round = 1; round <= max && Object.keys(run.rounds[0]).length > 1; round++) {
    if (run.rounds[round - 1] && round > 1 && Object.values(run.rounds[round - 1]).every((p) => p.agree)) break;
    phase(team, 'debate', `Round ${round}: they answer each other.`);
    const before = Object.fromEntries(Object.keys(run.rounds[0]).map((id) => [id, latest(id)]));
    await Promise.all(team.available().filter((a) => before[a.id]).map((a) => ask(a.id, round, prompts.respond({ round, last: round === max, others: Object.entries(before).filter(([id]) => id !== a.id).map(([id, p]) => ({ title: team.title(id), text: words(p) })) }))));
    if (team.stopping) return;
  }
  phase(team, 'conclusion', '');
  for (const who of lead(team)) {
    const r = await team.desk(who, prompts.conclude({ topic: run.request, list: Object.keys(run.rounds[0]).map((id) => ({ title: team.title(id), text: words(latest(id)) })) }), { what: 'writing the conclusion' });
    if (team.stopping) return;
    const o = r.status === 'done' && parseJSON(r.text);
    if (!o?.answer) continue;
    store.add('result', { by: who, summary: String(o.answer), reasons: list(o.reasons), open: list(o.open), next: String(o.next || '') });
    memory.save({ kind: 'decision', title: firstLine(run.request, 80), text: String(o.answer), why: list(o.reasons)[0] || '', by: who });
    return end(team, 'done', String(o.answer));
  }
  end(team, 'incomplete', 'Everybody gave a position, but nobody could write the conclusion. You can read the positions, or continue.');
}
const list = (x) => [].concat(x || []).map(String).filter(Boolean);
const words = (p) => [p.position, ...p.reasons.map((r) => `- ${r}`), p.changed && `Changed: ${p.changed}`, ...p.to.map((x) => `To ${x.id}: ${x.point}`)].filter(Boolean).join('\n');

// ---- C: a builder and reviewers ----

async function pair(team) {
  const { board, run, settings } = team;
  before(team);
  if (!board.all.length) {
    const ready = team.available();
    if (!ready.length) throw nobody(team);
    const crew = run.way?.crew, solo = run.way?.name === 'solo', first = !run.to && crew?.builders.find((id) => ready.some((a) => a.id === id));
    const c = first ? { id: first, why: run.way.advice.agents.find((a) => a.id === first).why } : ready.some((a) => a.id === run.to) ? { id: run.to, why: 'You chose it.' } : chooseAgent({ kind: 'other', owner: lead(team)[0] }, ready, { ...team.evidence(), roles: {} });
    // The simple rules only choose this way for a small change, and then one reviewer is enough. Who asks for reviewers
    // gets all of them.
    board.add([whole(team, c.id, { chosen: c.why, ...(solo ? { review: false } : {}), ...(run.mode === 'auto' && ready.length > 1 ? { risk: 'low' } : {}), reviewers: run.mode === 'pair' && settings.depth !== 'fast' ? Math.max(1, ready.length - 1) : 1 })]);
  }
  await work(team);
}

// ---- D: competition ----

// Everybody solves the whole thing alone. Facts decide first: whether the tests pass. Then the marks of the others count.
async function compete(team) {
  const { run, store, repo, board, settings } = team;
  before(team);
  if (!board.all.length) {
    const ready = team.available();
    if (!ready.length) throw nobody(team);
    if (ready.length < 2 && !Object.keys(run.solutions).length) { store.add('way', { name: 'pair', why: `Only ${ready[0].title} is available, so there is nobody to compete with.` }); return pair(team); }
    phase(team, 'competition', 'Everybody builds a complete solution alone.');
    const start = await repo.rev('main');
    await Promise.all(ready.filter((a) => !run.solutions[a.id]).map((a) => team.work(a.id, async (turn) => {
      await repo.begin(a.id, start);
      const r = await turn(prompts.compete({ request: run.request }), { what: 'building a solution' });
      await repo.settle(a.id, `solution of ${a.title}`);
      const commit = await repo.rev(`agent/${a.id}`), files = await repo.changed(start, commit);
      if (r.status === 'done' && files.length) store.add('solution', { by: a.id, commit, files, said: r.text });
    })));
    if (team.stopping) return;
    const all = Object.keys(run.solutions);
    if (!all.length) throw new Error('Nobody could finish a solution.');
    phase(team, 'comparison', 'The solutions are tested, and each one is judged by the others.');
    const checks = {};
    for (const id of all) checks[id] = await team.check(run.solutions[id].commit);
    if (team.stopping) return;
    await Promise.all(all.flatMap((of) => team.available([of]).map(async (a) => {
      if (run.judgements.some((j) => j.by === a.id && j.of === of)) return;
      const { commit, files } = run.solutions[of], diff = await repo.diff(start, commit);
      const r = await team.desk(a.id, prompts.judge({ request: run.request, author: team.title(of), files, check: checks[of], diff: diff.length > 60000 ? `${diff.slice(0, 60000)}\n(The rest is too long. Read the files in the folder.)` : diff }), { commit, what: `judging the solution of ${team.title(of)}` });
      const o = r.status === 'done' && parseJSON(r.text), n = (k) => Math.min(10, Math.max(0, Number(o[k]) || 0));
      if (o && MARKS.every(([k]) => Number.isFinite(Number(o[k])))) store.add('judgement', { by: a.id, of, data: { ...Object.fromEntries(MARKS.map(([k]) => [k, n(k)])), proof: list(o.proof), take: list(o.take), problems: [].concat(o.problems || []).filter((p) => p?.description) } });
    })));
    if (team.stopping) return;
    // Tests that pass come first, no tests second, tests that fail last.
    const facts = (id) => (!checks[id] || checks[id].skipped ? 1 : failing(checks[id]) ? 0 : 2);
    const marks = (id) => { const j = run.judgements.filter((x) => x.of === id); return j.length ? j.reduce((n, x) => n + MARKS.reduce((s, [k, w]) => s + x[k] * w, 0) / 9 - x.problems.filter((p) => p.severity === 'critical').length * 3, 0) / j.length : 5; };
    const places = all.map((id) => ({ id, title: team.title(id), tests: ['fail', 'none', 'pass'][facts(id)], marks: Math.round(marks(id) * 10) / 10, commit: run.solutions[id].commit })).sort((a, b) => ['fail', 'none', 'pass'].indexOf(b.tests) - ['fail', 'none', 'pass'].indexOf(a.tests) || b.marks - a.marks);
    const [first, ...rest] = places, j = (id) => run.judgements.filter((x) => x.of === id);
    for (const p of rest) if (team.family(first.id) !== team.family(p.id)) team.record?.duel(team.family(first.id), team.family(p.id), 'other');
    store.add('places', { places });
    const title = `The others compared all solutions, and yours is the best one: tests ${first.tests === 'none' ? 'are missing' : first.tests}, ${first.marks} of 10 points.`;
    const problems = [...new Set(j(first.id).flatMap((x) => x.problems.map((p) => p.description)))], take = [...new Set(rest.flatMap((p) => j(p.id).flatMap((x) => x.take)))];
    const { commit, said } = run.solutions[first.id];
    board.add([whole(team, first.id, { holder: first.id, wip: commit, commit, said, chosen: `Its solution won: ${title.split(': ')[1]}`, ...(problems.length || take.length ? { stage: 'build', improve: { title, take, problems } } : { stage: 'check' }) })]);
  }
  if (settings) await work(team);
}
const MARKS = [['correct', 3], ['complete', 3], ['simple', 1], ['fast', 1], ['safe', 1]];

// ---- F: direct chat ----

// The user talks with one agent. What it changes is tested and goes into the project, and nobody else is asked.
async function direct(team) {
  const { board, run, settings } = team;
  if (!board.all.length) {
    const ready = team.available(), who = ready.find((a) => a.id === run.to) || (!run.to && ready[(run.id - 1) % ready.length]);
    if (!who) throw run.to ? new Error(`${team.title(run.to)} cannot work now. ${team.state.agents[run.to]?.hint || ''}`) : nobody(team);
    before(team);
    board.add([whole(team, who.id, { chat: await team.overview(), review: settings.depth === 'deep' })]);
  }
  await work(team);
}

// ---- E: automatic ----

// Who takes part, in which role. want: the way that the user chose, or '' for the one that fits best.
async function group(team, want = '') {
  const { run, repo, store, settings } = team;
  if (run.way) return;
  const { name, why, crew, complexity, agents, note, estimates } = (want ? advise : recommend)({ request: run.request, files: (await repo.files('main')).length, agents: team.agents.map((a) => ({ ...team.state.agents[a.id], family: a.family || a.id })), history: team.history?.list, ...team.evidence(), depth: settings.depth, want, to: run.to });
  if (!crew) return void store.add('way', { name, why });
  store.add('way', { name, why, ...(/^(team|compete)$/.test(name) ? {} : { crew }), advice: { ...complexity, agents, note, estimate: estimates.find((e) => e.name === name) || null } });
}

async function auto(team) {
  const { run } = team;
  if (!team.available().length) throw nobody(team);
  await group(team);
  const { name } = run.way;
  return ({ solo: pair, duo: development, checked: development, trio: development }[name] || MODES[name])(team);
}

// The user chose how many of them take part.
const chosen = (name) => async (team) => {
  if (!team.available().length) throw nobody(team);
  await group(team, name);
  return (/^(solo|pair)$/.test(team.run.way.name) ? pair : development)(team);
};

export const MODES = { auto, team: development, trio: chosen('trio'), checked: chosen('checked'), duo: chosen('duo'), pair, solo: chosen('solo'), debate, compete, direct };

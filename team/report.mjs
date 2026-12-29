// The report of a finished project, worked out from its events. A run that came to its end is "finished". It is only
// "verified" when nothing is open: every part was reviewed by somebody who did not write it, the tests passed on exactly
// the last version, and everything that was asked for was seen to work.
import { MAKERS } from '../agents/models.mjs';
import { factsOf, identities } from './identity.mjs';
import { overhead, KINDS as TEXTS } from './ledger.mjs';
import { kindOfTurn, measure } from './measure.mjs';
import { says, writers } from './review.mjs';
import { empty, reduce } from './state.mjs';
import { communication, KINDS as SORTS, STATES } from './track.mjs';
import { short } from './words.mjs';

const nameOf = (s, id) => ({ user: 'you', simul: 'simul ai' })[id] || s.agents[id]?.title || id;
const both = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '');
const dot = (text) => String(text || '').trim().replace(/([^.!?])$/, '$1.');
const merged = (s) => s.merges.filter((m) => m.ok);
const partOf = (t) => (t.whole ? 'The work' : `${t.id} ${t.title}`);

// Tests of a part that needs another part, which was not finished then. That says nothing about a mistake.
export const waited = (x) => (x ? `, ${x} could not pass yet, because ${x === 1 ? 'it' : 'they'} needed parts that were not finished` : '');

// The tests of exactly the last version, or null.
function lastCheck(s) {
  const end = merged(s).at(-1)?.commit, same = s.checks.filter((c) => c.commit === end);
  return same.findLast((c) => !c.skipped) || same.at(-1) || null;
}

// What every file of the last version got: 'independent', 'partly', 'self' or 'none'. The part that changed it last counts.
function filesOf(s) {
  const files = new Map();
  for (const m of merged(s)) for (const f of m.files) {
    const old = files.get(f.path), t = s.tasks[m.task] || {}, about = s.reviews.filter((r) => r.task === m.task && r.commit === t.commit && says(r) && r.files.some((x) => x.path === f.path && x.seen)), own = writers(t), others = about.filter((r) => !own.includes(r.by));
    const review = m.mixed?.includes(f.path) ? 'partly' : others.some((r) => r.status === 'APPROVED') ? 'independent' : others.length ? 'partly' : about.length ? 'self' : 'none';
    // Made and changed later is still new, and made and taken away again was never there.
    const status = old?.status === 'new' && f.status !== 'deleted' ? 'new' : f.status;
    if (old?.status === 'new' && f.status === 'deleted') { files.delete(f.path); continue; }
    files.set(f.path, { path: f.path, status, add: (old?.add || 0) + f.add, del: (old?.del || 0) + f.del, by: [...new Set([...(old?.by || []), ...(own.length && own[0] ? own : [m.by])])], reviewers: [...new Set(others.map((r) => r.by))], review });
  }
  return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}

// Everything that stands between "finished" and "verified", in words. null: nothing was built, so there is nothing to verify.
function openOf(s) {
  if (!merged(s).some((m) => m.files.length)) return null;
  const out = [];
  for (const t of Object.values(s.tasks)) {
    if (!t.merged || !t.changed.length) continue;
    if (t.review === false) out.push(`Nobody else looked at ${t.whole ? 'the work' : partOf(t)}, ${s.run.way?.name === 'solo' ? 'because one agent worked alone' : 'because you talked with one agent alone'}.`);
    else if (!t.verdict?.full) out.push(`${partOf(t)}: ${dot(t.verdict?.text || 'It has no complete review')}`);
  }
  const mixed = filesOf(s).filter((f) => f.review === 'partly' && merged(s).some((m) => m.mixed?.includes(f.path)));
  if (mixed.length) out.push(`${both(mixed.map((f) => f.path))}: changed by two parts at the same time, and nobody read the combination.`);
  const c = lastCheck(s);
  if (!c || c.skipped) out.push(`No tests ran on the last version. ${dot(c?.why)}`.trim());
  else if (!c.ok) out.push(`Tests fail on the last version: ${dot(c.summary || c.command)}${c.known ? ' They failed before the team began.' : ''}`);
  for (const r of s.run.result?.requirements || []) if (r.met !== 'yes') out.push(`${r.met === 'no' ? 'Not there' : 'Not checked'}: ${dot(r.text)}`);
  // Somebody needed to know something, or something changed, and that went wrong. Nobody can say what it did to the result.
  for (const x of communication(s).open) if (/^(required|blocking|interface|critical)$/.test(x.kind)) out.push(`${nameOf(s, x.from)} ${x.kind === 'critical' ? 'told' : 'asked'} ${both(x.to.map((id) => nameOf(s, id)))} "${short(x.text, 100)}". ${x.why}`);
  if (s.delivered?.conflicts?.length) out.push(`Not written into your folder, because you changed the same lines: ${both(s.delivered.conflicts)}.`);
  return out;
}

// What the end of a run may say about itself.
export function proofOf(s) {
  const open = openOf(s);
  return { proof: !open ? '' : open.length ? 'finished' : 'verified', open: open || [] };
}

export function report(all) {
  const s = all.reduce(reduce, empty()), { run } = s;
  if (!run) return null;
  const numbers = measure(all), files = filesOf(s), parts = Object.values(s.tasks), done = run.state === 'done', { proof, open } = proofOf(s), c = lastCheck(s);
  const mail = Object.values(s.messages).filter((m) => m.at >= run.started && s.agents[m.from]), events = all.slice(all.findLastIndex((e) => e.type === 'run'));

  const agents = Object.values(s.agents).map((a) => {
    const turns = run.history.filter((h) => h.agent === a.id), ends = events.filter((e) => e.type === 'turn-end' && e.agent === a.id), told = ends.filter((e) => e.usage?.total);
    const models = [...new Map(turns.filter((h) => h.model?.id).map((h) => [h.model.id, { id: h.model.id, from: h.model.from }])).values()];
    return {
      id: a.id, title: a.title, practice: !!a.practice, state: a.state, models, parts: parts.filter((t) => t.merged && writers(t).includes(a.id)).map((t) => `${t.id} ${t.title}`),
      files: files.filter((f) => f.by.includes(a.id)).length, reviews: s.reviews.filter((r) => r.by === a.id && !r.carried && says(r)).length, found: s.reviews.filter((r) => r.by === a.id && !r.carried).reduce((n, r) => n + r.issues.filter((i) => i.severity !== 'minor').length, 0),
      messages: mail.filter((m) => m.from === a.id && m.type !== 'REVIEW_REQUEST').length, turns: turns.length, kinds: Object.fromEntries(['planning', 'talking', 'building', 'reviewing'].map((k) => [k, turns.filter((h) => kindOfTurn(h) === k).length])),
      seconds: Math.round(ends.reduce((n, e) => n + (e.ms || 0), 0) / 1000), tokens: told.length ? told.reduce((n, e) => n + e.usage.total, 0) : null, plan: (a.limits?.windows || []).filter((w) => w.used != null).map((w) => ({ name: w.name, used: w.used })),
    };
  });

  const pairs = new Map();
  for (const m of mail) for (const to of m.to) { const k = `${m.from} ${to}`, p = pairs.get(k) || { from: m.from, to, n: 0, kinds: {} }; p.n++; p.kinds[m.type] = (p.kinds[m.type] || 0) + 1; pairs.set(k, p); }

  const ran = s.checks.filter((x) => !x.reused && !x.skipped);
  return {
    title: s.project.title || '', request: run.request, state: run.state, proof: done ? proof : '', open: done ? open : [run.text, ...open].filter(Boolean), summary: run.result?.summary || '', start: run.result?.how_to_use || '',
    requirements: run.result?.requirements || [], agents, talks: [...pairs.values()].sort((a, b) => b.n - a.n), files,
    tests: { ran: ran.length, passed: ran.filter((x) => x.ok).length, failed: ran.filter((x) => !x.ok && !x.early).length, early: ran.filter((x) => !x.ok && x.early).length, commands: [...new Set(ran.map((x) => x.command).filter(Boolean))], final: c && !c.skipped ? { ok: c.ok, command: c.command, summary: c.summary, known: !!c.known } : null },
    untested: run.result?.notChecked || [], problems: [...(run.result?.issues || []).map((i) => `${i.file ? `${i.file}: ` : ''}${i.description}`), ...parts.filter((t) => !t.merged).map((t) => `${t.id} ${t.title}: ${dot(t.why || 'It was not finished')}`)],
    identity: identities(s), talk: communication(s), text: overhead(all), numbers, names: Object.fromEntries([...Object.keys(s.agents), 'user', 'simul'].map((id) => [id, nameOf(s, id)])),
  };
}

// ---- the same for people ----

const HEAD = { verified: 'Verified.', finished: 'Finished, not fully verified.' };
const REVIEW = { independent: 'read by somebody else', partly: 'only checked in part', self: 'only checked by its author', none: 'not reviewed' };
const clock = (sec) => (sec == null ? 'never' : sec < 90 ? `${Math.round(sec * 10) / 10} s` : `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`);
const n = (x, word) => `${x.toLocaleString('en-US')} ${word}${x === 1 ? '' : 's'}`;
const row = (...cells) => `| ${cells.map((x) => String(x).replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|')).join(' | ')} |`;
const table = (head, rows) => [row(...head), `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => row(...r))].join('\n');
const list = (items) => items.map((x) => `- ${String(x).replace(/\s*\n\s*/g, ' ')}`).join('\n');

// These three are also part of the report of a trial.
export function talkText({ list: all, open, strays, required }, name = (id) => id) {
  if (!all.length) return 'No message went to an agent.';
  const kinds = Object.keys(SORTS).map((k) => [k, all.filter((x) => x.kind === k)]).filter(([, l]) => l.length), states = Object.keys(STATES).filter((k) => all.some((x) => x.state === k)), wrong = all.flatMap((x) => x.wrong.filter((w) => w.why !== 'nobody').map((w) => `${w.id} from ${name(w.from)} does not count as an answer to ${x.id}: ${{ unintended: 'somebody else was asked', misdirected: 'it went to somebody else', duplicate: 'there was an answer already' }[w.why]}.`));
  return `${table(['', 'Sent', ...states.map((k) => STATES[k])], kinds.map(([k, l]) => [SORTS[k], l.length, ...states.map((q) => l.filter((x) => x.state === q).length || '')]))}\n\n${list([
    required.asked ? `${required.resolved} of ${required.asked} questions that needed an answer were answered by the right one, in time, and the part that needed it was finished.` : 'Nobody asked a question that needed an answer.',
    ...open.map((x) => `Open: ${x.id} from ${name(x.from)} to ${both(x.to.map(name))}, "${short(x.text, 90)}". ${x.why}`), ...wrong, ...strays.map((x) => `${x.id} from ${name(x.from)} answers a question that does not exist.`),
  ])}`;
}

export function modelText({ agents, same, fallbacks }, name = (id) => id) {
  const facts = agents.map((a) => factsOf(a, fallbacks));
  return `${table(['', ...agents.map((a) => name(a.id))], (facts[0] || []).map((f, i) => [f.name, ...facts.map((l) => l[i].value)]))}${same.length ? `\n\n${list(same.map((x) => `${both(x.agents.map(name))} worked with models of the same maker (${MAKERS[x.maker]}).`))}` : ''}`;
}

export function textText(t) {
  if (!t.known) return 'This run was made with an older version, which did not write it down.';
  const all = (n) => n.toLocaleString('en-US'), top = (kinds) => Object.entries(kinds).filter(([k]) => !/^(tools|results)$/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, x]) => `${(TEXTS[k] || k).toLowerCase()} ${all(x)}`).join(', ');
  return `${table(['Stage', 'Turns', 'Characters', 'Had them before', 'Most of it'], Object.entries(t.stages).map(([k, x]) => [k, x.turns, all(x.sent), all(x.repeated), top(x.kinds)]))}\n\n${n(t.turns, 'turn')} with ${all(t.sent)} characters, ${all(t.repeated)} of them in lines that the same conversation had before. The tools of simul ai gave ${all(t.tools)} more: their descriptions and their answers. What each program adds by itself is not visible here.`;
}

export function asText(r) {
  const name = (id) => r.names[id] || id, m = r.numbers, t = m.time, part = (title, text) => text && `## ${title}\n\n${text}`;
  const real = r.identity.agents.filter((a) => !r.agents.find((x) => x.id === a.id)?.practice); // a script has no model
  const head = r.state !== 'done' ? 'Not finished.' : HEAD[r.proof] || 'Answered. Nothing was built, so there is nothing to verify.';
  return `${[
    `# ${r.title || 'Report'}`, `**${head}**${r.summary ? ` ${r.summary}` : ''}`, r.agents.some((a) => a.practice) && 'This was a practice run. The agents followed a script, and no AI was asked.', r.start && part('How to start it', r.start),
    part('What is open', list(r.open)), part('What you asked for', r.requirements.length ? list(r.requirements.map((q) => `${{ yes: 'Yes', no: 'No' }[q.met] || 'Not checked'}: ${dot(q.text)}${q.proof ? ` ${dot(q.proof)}` : ''}`)) : `> ${r.request.replace(/\n/g, '\n> ')}`),
    part('Who did what', `${table(['', 'Built', 'Files', 'Reviews', 'Problems found', 'Messages', 'Turns', 'Time', 'Tokens'], r.agents.map((a) => [a.title, a.parts.join(', ') || 'nothing', a.files, a.reviews, a.found, a.messages, a.turns, clock(a.seconds), a.tokens === null ? 'not told' : a.tokens.toLocaleString('en-US')]))}${r.agents.some((a) => a.plan.length) ? `\n\n${list(r.agents.filter((a) => a.plan.length).map((a) => `Of the plan of ${a.title} is used: ${a.plan.map((w) => `${Math.round(w.used)}% (${w.name})`).join(', ')}`))}` : ''}`),
    part('Who talked to whom', r.talks.length ? table(['From', 'To', 'Messages', 'About'], r.talks.map((x) => [name(x.from), name(x.to), x.n, Object.entries(x.kinds).map(([k, c]) => `${c} ${k.toLowerCase().replaceAll('_', ' ')}`).join(', ')])) : 'Nobody wrote to anybody.'),
    part('What became of the messages', talkText(r.talk, name)), real.length > 0 && part('Which models worked', modelText({ ...r.identity, agents: real }, name)), part('Where the text came from', textText(r.text)),
    part('Files', r.files.length ? table(['File', '', 'Lines', 'By', 'Review'], r.files.map((f) => [f.path, f.status, `+${f.add} −${f.del}`, both(f.by.map(name)), `${REVIEW[f.review]}${f.reviewers.length ? ` (${both(f.reviewers.map(name))})` : ''}`])) : 'No file was changed.'),
    part('Tests', `${r.tests.ran ? `${n(r.tests.ran, 'test run')}: ${r.tests.passed} passed, ${r.tests.failed} failed on the way${waited(r.tests.early)}. ` : ''}${r.tests.final ? `On the last version, \`${r.tests.final.command}\` ${r.tests.final.ok ? 'passed' : 'failed'}${r.tests.final.summary ? `: ${dot(r.tests.final.summary)}` : '.'}` : 'No tests ran on the last version.'}`),
    r.untested.length > 0 && part('What could not be tested', list(r.untested)), r.problems.length > 0 && part('Known problems', list(r.problems)),
    part('Numbers', list([
      `Time: ${clock(m.seconds)}. The first useful result came after ${clock(m.firstUseful)}, the first finished part after ${clock(m.firstDone)}.`,
      `Turns: ${m.turns}. Time of all agents together: planning ${clock(t.planning.sum)}, talking ${clock(t.talking.sum)}, building ${clock(t.building.sum)}, reviewing ${clock(t.reviewing.sum)}. Tests: ${clock(t.testing.sum)}.`,
      `At least two agents worked at the same time for ${clock(m.together)}, and nobody for ${clock(m.idle)}.`,
      `Parts right at the first try: ${m.firstTry} of ${m.parts}. Corrections: ${m.corrections}. Conflicts: ${m.conflicts}.`,
      `Messages between the agents: ${m.messages.between}, of which ${m.messages.useful} led to something that can be seen afterwards.`,
      m.tokens ? `Tokens as told by the programs: ${m.tokens.total.toLocaleString('en-US')}${m.silent.length ? `, without ${both(m.silent.map(name))}, which did not tell` : ''}.` : 'Tokens: the programs did not tell.',
    ])),
  ].filter(Boolean).join('\n\n')}\n`;
}

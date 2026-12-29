// What can be proven about a run of the team, point by point, from what was recorded while it ran. A point is only shown
// when there is a fact for it. What the agents say about themselves is no proof.
//   shown: true, false, or null when the run gave no occasion for it
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { factsOf } from '../team/identity.mjs';
import { measure } from '../team/measure.mjs';
import { report } from '../team/report.mjs';
import { empty, reduce } from '../team/state.mjs';
import { KINDS, STATES } from '../team/track.mjs';

const n = (x, word) => `${x} ${word}${x === 1 ? '' : /s$/.test(word) ? 'es' : 's'}`;

// Which files of others use the address of the API that the author of api.json chose.
async function contract(project, files) {
  try {
    const api = JSON.parse(await fs.readFile(path.join(project, 'api.json'), 'utf8')), by = files.find((f) => f.path === 'api.json')?.by || [], out = [];
    for (const f of files) {
      if (f.path === 'api.json' || f.by.some((x) => by.includes(x)) || !/\.(m?js|html|ts|jsx|tsx)$/.test(f.path)) continue;
      if ((await fs.readFile(path.join(project, f.path), 'utf8').catch(() => '')).includes(api.list.path)) out.push(f);
    }
    return { by, path: api.list.path, used: out };
  } catch { return { by: [], used: [] }; }
}

// What became of the messages between the agents. A message waits for the next time its receiver builds. When there is no
// such time any more, because the work of the receiver is finished, it comes too late to matter: that is told, and it is
// no mistake. A receiver who built again and still did not get it has missed it, and that is one.
const between = (events, all, s = events.reduce(reduce, empty()), now = new Set(events.filter((e) => e.type === 'message').map((e) => e.id))) => Object.values(s.messages).filter((m) => now.has(m.id) && all.includes(m.from) && m.to.some((to) => all.includes(to)) && m.type !== 'REVIEW_REQUEST');
export function post(events, all) {
  const out = { sent: 0, arrived: 0, late: 0, missed: 0 };
  for (const m of between(events, all)) {
    const open = m.to.filter((to) => all.includes(to) && m.delivery[to]?.state !== 'delivered'), from = events.findIndex((e) => e.type === 'message' && e.id === m.id);
    out.sent++;
    out[!open.length ? 'arrived' : events.slice(from).some((e) => e.type === 'turn' && e.seat === 'work' && open.includes(e.agent)) ? 'missed' : 'late']++;
  }
  return out;
}

// agents: [{ id, title, state, pays, plan, version }] as they were found before the run. machine: what watch() saw.
// steps and demands: what this trial wants to see beyond that, see small.mjs.
export async function evidence({ kind, events, agents, machine, accepted, project, steps: wanted, demands: more, owners }) {
  const r = report(events), m = measure(events), title = (id) => agents.find((a) => a.id === id)?.title || r.names[id] || id, all = agents.map((a) => a.id);
  const point = (id, claim, shown, proof) => ({ id, claim, shown, proof: [].concat(proof).filter(Boolean) });
  const of = (type) => events.filter((e) => e.type === type), live = kind === 'live', real = kind !== 'simulated';

  const programs = agents.map((a) => ({ a, n: machine.started.filter((p) => p.agent === a.id) }));
  const sessions = all.map((id) => ({ id, ids: [...new Set(of('session').filter((e) => e.agent === id && e.id).map((e) => e.id))] }));
  const s = events.reduce(reduce, empty()), mail = post(events, all), { talk, identity } = r, who = identity.agents.filter((a) => all.includes(a.id));
  const direct = talk.list.filter((x) => x.between && x.type !== 'REVIEW_REQUEST'), asks = talk.list.filter((x) => x.between && /^(required|interface|blocking|optional)$/.test(x.kind)), needed = asks.filter((x) => x.kind !== 'optional'), wrong = talk.list.flatMap((x) => x.wrong.filter((w) => w.why !== 'nobody').map((w) => ({ ...w, to: x.id })));
  const api = await contract(project, r.files), { outcomes } = m.messages, led = outcomes.change + outcomes.defect + outcomes.correction;
  const builders = [...new Set(r.files.flatMap((f) => f.by))].filter((id) => all.includes(id)), merges = of('merge'), corrected = of('task-state').filter((e) => e.state === 'CHANGES_REQUIRED'), last = r.tests.final, whole = r.numbers.parts > 0 && r.numbers.finished === r.numbers.parts;
  const answer = (x) => Object.values(s.messages).find((a) => a.reply_to === x.id && x.to.includes(a.from) && a.to.includes(x.from)), quote = (t, k = 140) => String(t).replace(/\s+/g, ' ').slice(0, k);

  // One wrong model is enough for a no, also when the right one worked later. What nobody can tell is no yes and no no.
  const seen = who.map((a) => a.verified), named = seen.includes(false) || identity.fallbacks.length ? false : who.length === all.length && seen.every(Boolean) ? true : null;
  const aboutModel = (a) => { const f = Object.fromEntries(factsOf(a, identity.fallbacks).map((x) => [x.name, x.value])); return `${a.title}: must be ${f['Must be']}, checked: ${f.Checked}. Asked for: ${f['Asked for']}, set to: ${f['Set to']}, named for its calls: ${f['Named for its calls']}, told by its program: ${f['Told by its program']}, named in the answers: ${f['Named in the answers']}. Family: ${f.Family}, manufacturer: ${f.Manufacturer}, how sure: ${f['How sure']}, changes: ${f.Changes}`; };

  const points = [
    point('programs', 'The program of every agent was started', real ? programs.every((x) => x.n.length) : false, real ? programs.map((x) => (x.n.length ? `${x.a.title} ${x.a.version}: ${n(x.n.length, 'process')}` : `${x.a.title}: none was seen`)) : 'The developers were scripts inside simul ai. No program was started.'),
    point('signin', 'Every agent is signed in with its own plan', live ? agents.every((a) => a.state === 'ready' && a.pays === 'plan') : false, live ? agents.map((a) => `${a.title}: ${a.state}, pays with ${a.pays === 'plan' ? `its plan${a.plan ? ` (${a.plan})` : ''}` : a.pays}`) : 'No account was used.'),
    point('models', 'The model that did the work of every agent is confirmed', live ? named : false, live ? who.map(aboutModel) : kind === 'pretend' ? 'The services were pretend ones on this computer, so no real model answered.' : 'There was no model.'),
    point('files', 'Every agent did a part of its own, in conversations of its own', builders.length === all.length && sessions.every((x) => x.ids.length), all.map((id) => `${title(id)}: ${r.files.filter((f) => f.by.includes(id)).map((f) => f.path).join(', ') || 'no files'}, ${n(sessions.find((x) => x.id === id).ids.length, 'conversation')}`)),
    point('together', 'Agents worked at the same time', m.together > 0, `At least two of them worked at the same moment for ${m.together} s of ${m.seconds} s`),
    point('messages', 'The agents wrote to each other directly', direct.length > 0, [`${n(direct.length, 'message')} between agents`, ...Object.entries(KINDS).map(([k, t]) => [t, direct.filter((x) => x.kind === k).length]).filter(([, x]) => x).map(([t, x]) => `${t}: ${x}`)]),
    point('delivered', 'The messages arrived', mail.arrived > 0 && !mail.missed, [`${mail.arrived} of ${mail.sent} messages arrived`, mail.late && `${n(mail.late, 'message')} came when the receiver had finished building, so nobody needed to read it`, mail.missed && `${n(mail.missed, 'message')} did not reach an agent that went on building`]),
    point('answered', 'Every question that needed an answer got one, from the right agent, for this question and in time', needed.length ? needed.every((x) => x.state === 'resolved') && !talk.strays.length : null, asks.length ? [...asks.slice(0, 12).map((x) => { const a = answer(x); return `${title(x.from)} asked ${x.to.map(title).join(' and ')} (${KINDS[x.kind].toLowerCase()}, ${STATES[x.state].toLowerCase()}): "${quote(x.text)}"${a ? ` Answer: "${quote(a.text)}"` : ''}${x.ok === false ? ` ${x.why}` : ''}`; }), ...wrong.map((w) => `${w.id} did not count as an answer to ${w.to}`), talk.strays.length && `${n(talk.strays.length, 'answer')} belonged to no question`] : 'Nobody asked a question in this run'),
    point('effect', 'What one agent said changed what another one built', led > 0 || api.used.length > 0, [`Messages followed by work that used them: ${outcomes.change}. Reports of a mistake that was then corrected: ${outcomes.defect}. Reviews that led to a correction: ${outcomes.correction}`, api.used.length && `${api.by.map(title).join(' and ')} chose the address ${api.path}. It is used in ${api.used.map((f) => `${f.path} by ${f.by.map(title).join(' and ')}`).join(', ')}`]),
    point('tasks', 'Every part was finished', whole, `${r.numbers.finished} of ${n(r.numbers.parts, 'part')}`),
    point('merges', 'The work of all of them was brought together', merges.some((e) => e.ok) && whole, `${n(merges.filter((e) => e.ok).length, 'part')} brought together, ${n(merges.filter((e) => e.conflicts?.length).length, 'conflict')}`),
    point('tests', 'The tests of the project ran on the last version and passed', !!last?.ok, last ? `${last.command}: ${last.summary}` : 'No tests ran on the last version'),
    point('corrections', 'A mistake went back to the one responsible, and was corrected', corrected.length ? whole : null, corrected.length ? corrected.map((e) => `${e.id} ${s.tasks[e.id]?.title || ''} (${title(s.tasks[e.id]?.owner)}): ${quote(e.why || 'changes were required', 200)}`) : 'There was nothing to correct in this run'),
    point('works', 'The finished app does what was asked for', !!accepted?.ok, accepted ? [`${accepted.met} of ${accepted.of} points met${accepted.unknown ? `, ${accepted.unknown} could not be checked` : ''}`, ...accepted.criteria.filter((c) => !c.ok).map((c) => `${c.ok === null ? 'Not checked' : 'Not met'}: ${c.text}. ${c.proof}`)] : 'It was not tried out'),
  ];
  let steps = null, demands = null;
  if (wanted) {
    const files = await Promise.all(r.files.map(async (f) => ({ ...f, text: await fs.readFile(path.join(project, f.path), 'utf8').catch(() => '') })));
    steps = wanted({ s, events, files, owners, accepted, title, api: await fs.readFile(path.join(project, 'api.json'), 'utf8').then(JSON.parse).catch(() => null) });
    if (more) demands = more({ points, steps, events, files, owners, accepted, title });
  }
  const verdicts = judge({ kind, points, steps, talk, title });
  return { points, steps, demands, verdicts, complete: verdicts.find((v) => v.id === 'full').value === true };
}

// The verdicts, one for each question, so that a good answer to one never hides a bad answer to another. value: true,
// false, or null when this kind of trial cannot answer it. Each one says what is missing.
export function judge({ kind, points, steps, talk, title = (id) => id }) {
  const get = (id) => points.find((p) => p.id === id), lacks = (...ids) => ids.map(get).filter((p) => p.shown === false).map((p) => p.claim), live = kind === 'live';
  const verdict = (id, text, value, why) => ({ id, text, value, why: [].concat(why).filter(Boolean).join('. ') }), no = (list) => (list.length ? `Not shown: ${list.join('; ')}` : '');
  const connected = lacks('programs', 'signin'), said = [...lacks('messages', 'delivered', 'answered'), ...talk.open.map((x) => `${x.id} from ${title(x.from)} to ${x.to.map(title).join(' and ')} is open: ${x.why}`)], silent = !talk.meaningful && 'No question, request or interface was used by its receiver';
  const talked = !said.length && !silent, worked = lacks('files', 'effect', 'tasks', 'merges'), app = lacks('works', 'tests'), missing = (steps || []).filter((x) => x.ok === false).map((x) => x.text);
  const out = [
    verdict('connected', 'Agent connectivity successful', live ? !connected.length : null, live ? no(connected) : kind === 'pretend' ? 'The programs started, but nobody was signed in' : 'No program was started'),
    verdict('models', 'Real model participation confirmed', live ? get('models').shown : null, live ? (get('models').shown ? '' : get('models').proof) : 'No real model was asked'),
    verdict('talked', 'Communication successful', talked, [no(said), silent]),
    verdict('worked', 'Collaboration successful', talked && !worked.length, [no(worked), !talked && 'The communication was not']),
    verdict('app', 'Functional application successful', !app.length, no(app)),
  ];
  const open = [...points.filter((p) => p.shown === false).map((p) => p.claim), ...missing], full = live && out.every((v) => v.value) && !open.length;
  return [...out, verdict('full', 'Fully verified', full, full ? '' : live ? no(open) || 'One of the verdicts above is not reached' : 'Only a live run can be fully verified'), verdict('part', 'Partially verified', !full && out.some((v) => v.value), full ? 'Everything is verified' : live ? '' : 'Only what the scripts or pretend models could show')];
}

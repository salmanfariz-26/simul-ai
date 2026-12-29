// One trial: a new folder, the same instruction, one agent alone or several as a team, and then the same checks.
// Everything about it is kept in its folder: the project, all events, the numbers, the evidence and a report.
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { secrets } from '../agents/guard.mjs';
import { sameModel } from '../agents/models.mjs';
import { fresh } from '../agents/usage.mjs';
import { overhead } from '../team/ledger.mjs';
import { measure } from '../team/measure.mjs';
import { asText, report } from '../team/report.mjs';
import { SETTINGS, Team } from '../team/team.mjs';
import { accept } from './accept.mjs';
import { CRITERIA, REQUEST, ROLES } from './app.mjs';
import { evidence } from './evidence.mjs';
import { performance } from './performance.mjs';
import * as small from './small.mjs';
import { timeline } from './timeline.mjs';
import { watch } from './watch.mjs';
import { asPage, asTimeline } from './words.mjs';

// mode: the way in which a team works. small: the small test, with an app, points and steps of its own.
export const SETUPS = {
  A: { title: 'Claude Code alone', agents: ['claude-code'] },
  B: { title: 'Antigravity alone', agents: ['antigravity'] },
  C: { title: 'Codex alone', agents: ['codex'] },
  D: { title: 'Claude Code and Codex', agents: ['claude-code', 'codex'] },
  E: { title: 'All three', agents: ['antigravity', 'claude-code', 'codex'] },
  F: { title: 'One builds, the other reviews', agents: ['claude-code', 'codex'], mode: 'pair' },
  G: { title: 'All three, with one plan and no proposals', agents: ['antigravity', 'claude-code', 'codex'], mode: 'trio' },
  S: { title: 'The small test with all three', agents: ['antigravity', 'claude-code', 'codex'], mode: 'trio', small: true, settings: { roles: ROLES, corrections: 1 } },
};
export const requestOf = (setup) => (SETUPS[setup].small ? small.REQUEST : REQUEST);
const ALONE = 'You work alone and only in the folder that you start in. Nobody is there to answer questions, so decide small things yourself.';
const left = async (agents) => Object.fromEntries(await Promise.all(agents.map(async (a) => [a.id, ((await a.getUsage?.().catch(() => null))?.windows || []).filter((w) => w.used != null).map((w) => ({ name: [w.name, w.only].filter(Boolean).join(', '), used: Math.round(w.used * 10) / 10 }))])));

// One agent without a team: its program gets the instruction as it is, in one conversation, and nothing else from
// simul ai. That is what somebody would do who has only this one.
async function alone(agent, { project, settings, home, simulHome, signal, note }) {
  const from = Date.now();
  let firstFile = null, stopped = '', r;
  const stop = new AbortController(), end = (why) => { stopped ||= why; stop.abort(); };
  signal.addEventListener('abort', () => end(signal.reason), { once: true });
  const session = await agent.createSession({ cwd: project, access: 'write', brief: ALONE, hosts: SETTINGS.hosts, secrets: secrets(home, simulHome), web: false, paid: false, ...(settings.models?.[agent.id] ? { model: settings.models[agent.id] } : {}), ...(settings.efforts?.[agent.id] ? { effort: settings.efforts[agent.id] } : {}) });
  session.on('event', (e) => {
    if (e.type !== 'text') note(e);
    if (e.type === 'action' && e.kind === 'edit' && e.status === 'done') firstFile ??= (Date.now() - from) / 1000;
    if (e.type === 'usage' && settings.tokens && fresh(e.turn) > settings.tokens) end(`The limit of ${settings.tokens.toLocaleString('en-US')} tokens for this trial was reached.`);
  });
  try { r = await session.executeTask(REQUEST, { ms: settings.ms, signal: stop.signal }); } finally { await session.closeSession(); }
  const seconds = (Date.now() - from) / 1000, u = r.usage;
  note({ type: 'end', at: Date.now(), ...r });
  return {
    state: r.status === 'done' ? 'done' : 'incomplete', text: r.status === 'done' ? r.text : stopped || r.error?.message || 'It was stopped.', error: r.error || null, models: { [agent.id]: r.model ? [r.model] : [] },
    numbers: { seconds, firstFile, firstDone: r.status === 'done' ? seconds : null, time: null, together: 0, idleOf: { [agent.id]: 0 }, turns: 1, sent: REQUEST.length + ALONE.length, tokens: u?.total ? u : null, silent: u?.total ? [] : [agent.id], parts: 1, finished: r.status === 'done' ? 1 : 0, firstTry: null, corrections: 0, conflicts: 0, messages: { between: 0, useful: 0 }, repeated: { all: 0 } },
  };
}

// expects: the model that was named before the start, for each agent where it is known.
// goOn: the run that lies in this folder goes on, and the limits are what it may use from now on.
async function asTeam(agents, { goOn = false, mode = 'team', request, dir, expects = {}, project, tools, checks, settings, home, simulHome, signal }) {
  const { ms, ...own } = settings, team = await Team.open({ dir: path.join(dir, 'team'), project, agents, tools, checks, home, simulHome, title: 'Trial', settings: own });
  let stopped = '';
  const end = (why) => { if (stopped) return; stopped = why; team.stop(why, { test: true }).catch(() => {}); };
  try {
    signal.addEventListener('abort', () => end(signal.reason), { once: true });
    // A trial never waits for more budget, or for hours until a plan has something left again.
    team.on('change', () => { const { run } = team; if (run?.state === 'paused' && /^(budget|limit)$/.test(run.why)) end(run.text); });
    // The yes was for the models that were named before. Another one gets no work.
    team.on('change', () => { for (const a of agents) { const now = team.state.agents[a.id]?.model; if (expects[a.id] && now && sameModel(expects[a.id], now) === false) end(`${a.title} was announced with the model ${expects[a.id]}, but it works with ${now}. So the run was stopped.`); } });
    if (goOn) {
      if (!team.run) throw new Error(`There is no run in ${dir} that could go on.`);
      await team.allow({ turns: own.turns || 0, tokens: own.tokens || 0, ...(own.reserve === undefined ? {} : { reserve: own.reserve }) });
      if (!team.working) await team.resume();
    } else await team.start({ request, mode });
    await team.finished;
    const events = team.store.events(), s = team.state, m = measure(events), r = report(events), begun = events.findLast((e) => e.type === 'run').at, file = events.find((e) => e.type === 'action' && e.kind === 'edit' && e.status === 'done');
    return {
      events, saved: s.run.state === 'done' ? null : s.run.saved, used: { turns: s.run.turns, tokens: s.run.fresh, untold: s.run.history.filter((h) => h.untold).length }, state: s.run.state, text: stopped || s.run.text, proof: s.run.proof || '', error: events.findLast((e) => e.type === 'turn-end' && e.error)?.error || null, models: Object.fromEntries(r.agents.map((a) => [a.id, a.models])),
      numbers: { ...m, text: overhead(events), firstFile: file ? (file.at - begun) / 1000 : null }, report: r,
    };
  } finally { await team.close(); }
}

// What was written about the first part of a run stays, when the run goes on.
async function putAside(dir) {
  let n = 1;
  while (await fs.stat(path.join(dir, `earlier-${n}`)).catch(() => null)) n++;
  await fs.mkdir(path.join(dir, `earlier-${n}`));
  for (const f of ['report.md', 'result.json', 'performance.md', 'timeline.md', 'events.jsonl']) await fs.rename(path.join(dir, f), path.join(dir, `earlier-${n}`, f)).catch(() => {});
}

// kind: 'simulated', 'pretend' (the real programs with pretend models) or 'live'. known: what is known about the agents
// before the run, as the roster tells it. simulHome: the folder of simul ai with the keys, which no agent may read. settings: like those of a team, with ms, the longest time for the whole trial.
export async function run(setup, { agents, known, kind, dir, tools, checks, home = homedir(), simulHome = path.join(home, 'simul-ai-projects'), settings = {}, chrome, goOn = false, say = () => {} }) {
  const { title, agents: ids, mode, small: tiny, settings: fixed } = SETUPS[setup], who = ids.map((id) => agents.find((a) => a.id === id)), project = path.join(dir, 'project'), info = known || who.map((a) => ({ id: a.id, title: a.title, state: 'ready', pays: 'nothing', plan: '', version: 'practice' }));
  if (who.some((a) => !a)) throw new Error(`${title}: ${ids.filter((id) => !agents.some((a) => a.id === id)).join(' and ')} cannot take part.`);
  await fs.mkdir(project, { recursive: true });
  if (goOn) await putAside(dir);
  const programs = Object.fromEntries(await Promise.all(who.map(async (a) => [a.id, a.path ? [a.path, await fs.realpath(a.path).catch(() => '')] : []])));
  const own = [], limit = new AbortController(), timer = settings.ms && setTimeout(() => limit.abort(`The time for this trial, ${Math.round(settings.ms / 60000)} minutes, was over.`), settings.ms);
  const before = await left(who), machine = watch({ programs });
  let r;
  say(`${setup} ${title}: started`);
  try {
    const o = { goOn, mode, request: requestOf(setup), dir, project, tools, checks, settings: { ...fixed, ...settings }, home, simulHome, signal: limit.signal, note: (e) => own.push(e), expects: Object.fromEntries(info.filter((a) => a.model).map((a) => [a.id, a.model])) };
    r = ids.length > 1 ? await asTeam(who, o) : await alone(who[0], o);
  } catch (e) { r = { state: 'failed', text: e.message, error: { kind: e.kind || 'other', message: e.message }, models: {}, numbers: null }; } finally { clearTimeout(timer); }
  const saw = await machine.end(), after = await left(who);
  say(`${setup} ${title}: ${r.state} after ${Math.round(r.numbers?.seconds || 0)} s, now it is tried out`);
  const points = tiny ? small.POINTS : CRITERIA, accepted = await accept(project, { checks, chrome, points }), { events = own, report: told, saved, ...rest } = r;
  // What an unfinished run left lies together in a folder of its own. It is tried out too, but it is not the result: nobody
  // has looked at everything in it yet.
  const t = saved?.trial, trial = t ? { dir: t.dir, joined: t.joined, clashes: t.clashes, files: t.files?.length ?? null, check: t.check, todo: saved.todo, forecast: saved.budget.forecast, accepted: await accept(t.dir, { checks, chrome, points }) } : null;
  const result = {
    setup, title, kind, at: new Date().toISOString(), used: null, ...rest, ...(goOn ? { goOn } : {}), accepted, trial, machine: saw,
    agents: info.filter((a) => ids.includes(a.id)).map(({ id, title: t, version, state, pays, plan, hint }) => ({ id, title: t, version, state, pays, plan, ...(hint ? { hint } : {}), before: before[id], after: after[id] })),
    evidence: ids.length > 1 && r.events?.length ? await evidence({ kind, events: r.events, agents: info.filter((a) => ids.includes(a.id)), machine: saw, accepted, project, ...(tiny ? { steps: small.steps, demands: small.demands, owners: { ...ROLES, ...settings.roles } } : {}) }) : null,
  };
  // The name of the user is part of their folders, and a report may be shown to others.
  const clean = (text) => text.replaceAll(dir, '.').replaceAll(home, '~');
  await fs.writeFile(path.join(dir, 'events.jsonl'), clean(events.map((e) => JSON.stringify(e)).join('\n')));
  if (ids.length > 1) await fs.writeFile(path.join(dir, 'timeline.md'), clean(asTimeline(result, timeline(events))));
  if (ids.length > 1 && events.some((e) => e.type === 'run')) await fs.writeFile(path.join(dir, 'performance.md'), clean(performance({ ...result, events }).text));
  await fs.writeFile(path.join(dir, 'result.json'), clean(JSON.stringify(result, null, 2)));
  await fs.writeFile(path.join(dir, 'report.md'), clean(`${asPage(result)}${told ? `\n${asText(told).replace(/^# /, '# The report of the team: ').replace(/^## /gm, '### ')}` : ''}`));
  return result;
}

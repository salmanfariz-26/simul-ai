// Live trials use the plans of the user, so nothing starts by itself. First everything that can be known without asking
// a model is written down, with the limits that hold. That text has a code, and only the same work with the same code
// starts. A change of anything, for example one more run or another version of simul ai, gives another code and needs a new yes.
import { createHash } from 'node:crypto';
import { counting } from '../agents/limits.mjs';
import { VERSION } from '../agents/session.mjs';
import { identify, meets, NEEDS, needText } from '../agents/models.mjs';
import { BUDGET } from '../team/budget.mjs';
import { ROLES } from './app.mjs';
import { requestOf, SETUPS } from './run.mjs';

export const LIMITS = { turns: 40, tokens: 1500000, minutes: 60, reserve: 30 };
// The small test gets by with much less, and is stopped when it does not.
export const SMALL = { turns: 15, tokens: 300000, minutes: 15, reserve: 30 };
export const limitsFor = (setups) => (setups.every((s) => SETUPS[s].small) ? SMALL : LIMITS);

// When each program tells how many tokens it has used. That decides how exactly a limit can be held.
const TELLS = { antigravity: 'after each answer of its model', 'claude-code': 'after each answer of its model', codex: 'after each answer of its model' };

// What a run of the small test is likely to need, piece by piece, with every part right at the first try. It comes from
// two real runs in which every kind of work happened a few times at most, so it can be far off. null: nothing is known.
export function estimate(setup) {
  if (!SETUPS[setup].small) return null;
  const { guess } = BUDGET, of = (phase, id) => guess[id]?.[phase] ?? guess[phase], ids = SETUPS[setup].agents, owners = Object.values(ROLES), sum = (l) => l.reduce((a, b) => a + b, 0), about = (n) => Math.round(n / 1000) * 1000;
  const list = [['the plan', guess.planning], ['building the three parts', sum(owners.map((id) => of('building', id)))], ['their reviews', sum(owners.map((id) => { const l = ids.filter((x) => x !== id); return sum(l.map((x) => of('reviewing', x))) / l.length; }))], ['two answers', 2 * guess.talking], ['the last check', guess.final]].map(([what, n]) => ({ what, tokens: about(n) }));
  return { list, tokens: about(sum(list.map((x) => x.tokens))), again: about(guess.building / 2 + guess.reviewing / 2) };
}

// goOn: { folder, tokens, turns } of an unfinished run that goes on, with what it has used so far.
// setups: a list of letters. needs: what the model of an agent has to be, when it is not the usual. known: the agents as
// they are now, only for the text. Gives { code, turns: how many at most, lines }.
export function workload({ setups, times = 1, models = {}, efforts = {}, limits = limitsFor(setups), needs = {}, known = [], goOn = null }) {
  const need = (id) => needs[id] || NEEDS[id] || {};
  // A yes is for the models that were named, so another usual model needs a new one.
  const main = (id) => models[id] || known.find((a) => a.id === id)?.model || '';
  const code = createHash('sha256').update(JSON.stringify([VERSION, setups.map((s) => [s, requestOf(s), SETUPS[s].mode, SETUPS[s].settings]), times, Object.entries(models).sort(), Object.entries(efforts).sort(), limits.turns, limits.tokens, limits.minutes, limits.reserve, [...new Set(setups.flatMap((s) => SETUPS[s].agents))].sort().map((id) => [id, need(id), main(id)]), ...(goOn ? [[goOn.folder, goOn.tokens, goOn.turns]] : [])])).digest('hex').slice(0, 8);
  const runs = setups.flatMap((s) => Array(times).fill(s)), small = setups.some((s) => SETUPS[s].small), teams = runs.filter((s) => SETUPS[s].agents.length > 1).length, use = {};
  for (const s of runs) for (const id of SETUPS[s].agents) use[id] = (use[id] || 0) + 1;
  return {
    code, runs: runs.length, turns: (runs.length - teams) + teams * limits.turns, use,
    lines: [
      ...setups.map((s) => `${s}: ${SETUPS[s].title}, ${times === 1 ? 'once' : `${times} times`}`),
      ...(goOn ? [`It goes on with the unfinished run in ${goOn.folder}, which has used ${goOn.tokens.toLocaleString('en-US')} tokens in ${goOn.turns} turns so far. What is finished there is not done again. It may use ${limits.tokens.toLocaleString('en-US')} more tokens and ${limits.turns} more turns.`] : []),
      `Each agent takes part in: ${Object.entries(use).map(([id, x]) => `${id} ${x} of ${runs.length} runs`).join(', ')}`,
      ...Object.keys(use).map((id) => {
        const model = main(id), ok = meets(need(id), model), { maker, family } = identify(model);
        return `${id} needs ${needText(need(id))}. ${!model ? 'It does not tell which model it uses' : `${models[id] ? 'You chose' : 'Its usual model is'} ${model}${ok === null || maker === 'unknown' || family === 'unknown' ? ', and simul ai cannot tell from this name what kind of model that is' : ''}`}.`;
      }),
      'The model is checked for every single turn. A wrong one is told at once and stays in the report, also when the right one works later. An unknown one counts as not checked, and never as confirmed.',
      `An agent alone gets one turn, in which it works until it is finished. A team stops after ${limits.turns} turns. With simulated developers it needed ${small ? 'about 12' : 'about 15 to 20'}.`,
      ...(small ? ['Each part may be corrected once, and the finished app once more after its last check. What is still wrong then stays open and is reported.'] : []),
      `Every run ends after ${limits.minutes} minutes at the latest, and as soon as it has used ${limits.tokens.toLocaleString('en-US')} tokens, without the text that is only read again from the cache.`,
      `The tokens can only be counted when a program tells them: ${Object.keys(use).map((id) => `${id} ${TELLS[id]}`).join(', ')}. Before a turn begins, what it is likely to need has to fit into the rest. A turn that needs more is stopped in the middle as soon as the sum is reached. No program can be held to the exact number: what the call that is running then uses is not told by anybody any more.`,
      ...(small ? [`It is likely to need about ${estimate('S').tokens.toLocaleString('en-US')} tokens when every part is right at the first try: ${estimate('S').list.map((x) => `${x.what} ${x.tokens.toLocaleString('en-US')}`).join(', ')}. Each correction with its new review adds about ${estimate('S').again.toLocaleString('en-US')}. That comes from two real runs (2026-12-29), so it can be far off. Text that is only read again from the cache comes on top, in those runs about six times as much.`, 'When the tokens do not reach, no new part begins. Everything that was built is put together in a folder of its own, tested there and kept, and the run can go on from it with a new yes.'] : []),
      `A team stops using an agent when only ${limits.reserve} percent of its plan is left, if its program tells that. When it does not, this limit cannot be held for it, and only the other limits count.`,
      `How many percent of your plans this takes cannot be told before, because no program says how many tokens a plan has.${small ? '' : ' The numbers above are upper limits and no estimate.'}`,
      'API keys are never used, and neither is paid extra use beyond the plans.',
      ...(use.antigravity ? ['Antigravity names the model that it is set to and the one that it calls, but it does not notice when its service answers with another one (tried with version 1.6.4). So its model cannot be confirmed, and such a run can be verified in part at most. The results of its work are judged apart from that.'] : []),
      'It runs once. When it fails, nothing is tried again by itself.',
    ],
  };
}

// Whether these agents may start. Gives the reasons why not: each one with everything that helps to correct it.
export function hindrances(setups, infos, limits = limitsFor(setups), models = {}, needs = {}) {
  const need = [...new Set(setups.flatMap((s) => SETUPS[s].agents))], out = [];
  for (const id of need) {
    const a = infos.find((x) => x.id === id), about = a && `${a.title}${a.version ? ` ${a.version}` : ''}${a.path ? ` at ${a.path}` : ''}`;
    if (!a) out.push(`${id} is not known here.`);
    else if (a.state !== 'ready') out.push(`${about}: ${a.state}. ${a.hint || ''}${a.command ? ` Command: ${a.command}` : ''}`.trim());
    else if (a.pays !== 'plan') out.push(`${about} does not pay with a plan, but with ${a.pays}. Live trials never use anything that is paid by use.`);
    else if (meets(needs[id] || NEEDS[id] || {}, models[id] || a.model) === false) out.push(`${about} is set to ${models[id] || a.model}, but this work needs ${needText(needs[id] || NEEDS[id])}. Choose another model for it in the program itself, or with --model ${id}=<name>.`);
    else { const full = counting(a.usage?.windows, models[id] || a.model || '').filter((w) => w.used >= 100 - limits.reserve); if (full.length) out.push(`${about}: ${full.map((w) => `${Math.round(w.used)}% of ${w.name}`).join(' and ')} is used, and ${limits.reserve}% has to stay with you.`); }
  }
  return out;
}

export function allowed({ approved, ...work }) {
  const { code } = workload(work);
  if (approved === code) return;
  throw new Error(approved ? `The code ${approved} belongs to other work than this. For this work it is ${code}, and it needs a new yes.` : `Live runs use your plans, so they need your yes first. Read what it will do, and then add: --approved ${code}`);
}

// What could be seen of a run, one line for each thing, in the order in which it happened. Only what simul ai recorded:
// programs, turns, messages, files, tests, reviews. What a model thinks is never recorded, so it is not here either.
import { KNOWN, turnModel } from '../team/identity.mjs';
import { empty, reduce } from '../team/state.mjs';

const cut = (t, n = 150) => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };
const WORDS = { QUESTION: 'asked', HELP_REQUEST: 'asked for help', ANSWER: 'answered', INTERFACE: 'told about the interface', BUG_REPORT: 'reported a mistake to', REVIEW_REQUEST: 'asked for a review', REVIEW_RESULT: 'gave a review to', FIX_REQUEST: 'asked for a correction' };

// Gives [{ at: seconds since the start, who, what }].
export function timeline(events) {
  const from = events.find((e) => e.type === 'run')?.at ?? events[0]?.at ?? 0, out = [], s = empty(), seen = new Set();
  const name = (id) => ({ user: 'You', simul: 'simul ai' }[id] || s.agents[id]?.title || id), both = (ids) => ids.map(name).join(' and ');
  const line = (e, who, what) => out.push({ at: Math.round((e.at - from) / 100) / 10, who, what });
  for (const e of events) {
    reduce(s, e);
    if (e.type === 'run') line(e, 'You', 'gave the instruction');
    else if (e.type === 'way') line(e, 'simul ai', `chose the way "${e.name}"`);
    else if (e.type === 'session' && e.id && !seen.has(e.id)) { seen.add(e.id); line(e, name(e.agent), `opened a conversation (${e.seat})`); }
    else if (e.type === 'turn') line(e, name(e.agent), `began: ${e.what || 'a turn'}${e.task && !e.what?.includes(e.task) ? ` ${e.task}` : ''}`);
    else if (e.type === 'turn-end') {
      const m = turnModel({ program: s.agents[e.agent]?.family || e.agent, ...e }), used = (e.usage?.input || 0) + (e.usage?.output || 0);
      line(e, name(e.agent), `ended a turn: ${e.status}${e.error ? `, ${e.error.kind}: ${cut(e.error.message)}` : ''}. Model: ${m.id ? `${m.id}, ${KNOWN[m.state]}` : 'not told'}. ${used ? `${used.toLocaleString('en-US')} new tokens` : 'Tokens: not told'}`);
    } else if (e.type === 'plan') line(e, name(e.by), 'wrote the plan');
    else if (e.type === 'interface') line(e, name(e.by), `shared the interface "${e.name}", version ${e.version}`);
    else if (e.type === 'message') line(e, name(e.from), `${WORDS[e.kind] || 'wrote to'} ${both(e.to)}, ${e.id}${e.reply_to ? ` to ${e.reply_to}` : ''}: "${cut(e.text)}"`);
    else if (e.type === 'delivery' && e.state === 'delivered') line(e, name(e.agent), `received ${e.id}`);
    else if (e.type === 'action' && e.kind === 'edit' && e.status === 'done') line(e, name(e.agent), `wrote ${cut(e.title)}`);
    else if (e.type === 'commit' && e.files?.length) line(e, name(e.by), `handed in ${e.task}: ${cut(e.files.map((f) => f.path).join(', '))}`);
    else if (e.type === 'check') line(e, 'simul ai', e.skipped ? `could not run the tests: ${cut(e.why)}` : `ran ${e.command}: ${cut(e.summary)}`);
    else if (e.type === 'review' && !e.carried) line(e, name(e.by), `reviewed ${e.task}: ${e.status}`);
    else if (e.type === 'task-state' && /^(CHANGES_REQUIRED|FAILED)$/.test(e.state)) line(e, 'simul ai', `${e.id}: ${e.state === 'FAILED' ? 'could not be finished' : 'has to be corrected'}. ${cut(e.why)}`);
    else if (e.type === 'merge') line(e, 'simul ai', e.ok ? `brought ${e.task} into the common version` : `could not bring ${e.task} together: ${(e.conflicts || []).join(', ')}`);
    else if (e.type === 'fallback') line(e, name(e.agent), `works with ${e.to} instead of ${e.from}, decided by ${e.by === 'simul' ? 'simul ai' : 'the service'}`);
    else if (e.type === 'run-state') line(e, 'simul ai', `${e.state}${e.text ? `. ${cut(e.text)}` : ''}`);
  }
  return out;
}

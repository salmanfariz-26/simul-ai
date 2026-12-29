// How a run went, in numbers for people. Each number stands under the way in which it is known, because they are not
// worth the same: seen by simul ai itself, told by a program about itself, only estimated, or not told by anybody.
import { factsOf } from '../team/identity.mjs';
import { measure } from '../team/measure.mjs';
import { report, waited } from '../team/report.mjs';
import { spending } from './spending.mjs';
import { LABEL } from './words.mjs';

const PER_TOKEN = 4; // characters in a token of English text, roughly. Every model counts in another way
const clock = (s) => (s == null ? '' : s < 90 ? `${Math.round(s * 10) / 10} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`), num = (x) => x.toLocaleString('en-US'), n = (x, word) => `${x} ${word}${x === 1 ? '' : 's'}`;
const row = (cells) => `| ${cells.map((x) => String(x).replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|')).join(' | ')} |`;
const HEAD = {
  seen: ['Seen by simul ai', 'Recorded while it ran, or tried out on this computer afterwards.'], told: ['Told by the programs', 'What the programs say about themselves. simul ai cannot check it.'],
  estimated: ['Estimated', `Worked out from the length of the text that simul ai sent, with ${PER_TOKEN} characters for a token. What a program adds by itself, reads or thinks is not in it, so it is no count of what was used.`], none: ['Not available', 'Nobody told it, so nothing is claimed.'],
};

// result: as run() gives it, with its events. Gives { rows: [{ what, value, known }], text }.
export function performance(result) {
  const { events, accepted, kind } = result, s = spending(events), m = measure(events), r = report(events), rows = [], name = (id) => r.names[id] || id, first = events.findLastIndex((e) => e.type === 'run'), ends = events.slice(first).filter((e) => e.type === 'turn-end');
  const add = (what, value, known = 'seen') => rows.push(value === '' || value == null ? { what, value: 'not told', known: 'none' } : { what, value, known }), each = (f) => result.agents.map((a) => `${a.title} ${f(a)}`).join(', '), of = (id) => r.agents.find((a) => a.id === id);
  const needs = r.talk.list.filter((x) => x.between && /^(required|blocking|interface)$/.test(x.kind)), good = needs.filter((x) => x.state === 'resolved').length, t = m.time, taken = m.messages.kinds.FILE_REQUEST?.sent || 0;
  // What was built in a part that never got into the project. It is shown, but it is no result.
  const undone = (id) => { const parts = Object.fromEntries(events.slice(first).filter((e) => e.type === 'commit' && e.by === id && e.task).map((e) => [e.task, e])), merged = new Set(events.slice(first).filter((e) => e.type === 'merge' && e.ok).map((e) => e.task)); return [...new Set(Object.values(parts).filter((e) => !merged.has(e.task)).flatMap((e) => e.files.filter((f) => f.status !== 'deleted').map((f) => f.path)))]; };

  add('Whole time', `${clock(m.seconds)}${m.waited ? `, without ${clock(m.waited)} in which it waited for a yes to go on` : ''}`);
  add('First useful result', m.firstUseful == null ? 'there was none' : `after ${clock(m.firstUseful)}`);
  add('First finished part', m.firstDone == null ? 'there was none' : `after ${clock(m.firstDone)}`);
  add('Turns', `${m.turns}: ${each((a) => of(a.id)?.turns || 0)}`);
  add('Messages between the agents', `${m.messages.between}: ${m.messages.between - taken} written, ${n(taken, 'file')} taken over from each other. ${m.messages.useful} of all had an effect that can be seen in what was done afterwards`);
  add('Questions that needed an answer', `${needs.length} asked, ${good} answered, ${needs.length - good} open`);
  for (const a of result.agents) {
    const mine = r.files.filter((f) => f.by.includes(a.id)), list = (status, word) => { const l = mine.filter((f) => f.status === status).map((f) => f.path); return l.length ? `${word}: ${l.join(', ')}` : ''; };
    add(`Files of ${a.title}`, [[list('new', 'new'), list('changed', 'changed'), list('deleted', 'deleted')].filter(Boolean).join('. ') || 'none', undone(a.id).length && `Not brought together: ${undone(a.id).join(', ')}`].filter(Boolean).join('. '));
  }
  add('Planning', clock(t.planning.sum)); add('Talking', clock(t.talking.sum)); add('Building', clock(t.building.sum)); add('Reviewing', clock(t.reviewing.sum)); add('Tests run by simul ai', clock(t.testing.sum));
  add('At least two at work', clock(m.together));
  add('Waiting', each((a) => clock(m.idleOf[a.id] ?? m.seconds)));
  add('Bringing the parts together', m.joining.parts ? `${clock(m.joining.sum)} for ${n(m.joining.parts, 'part')}, and ${clock(m.joining.end)} from the last one to the end` : 'no part came so far');
  add('Finished parts', `${m.finished} of ${m.parts}, ${m.firstTry} right at the first try`);
  add('Corrections', `${m.corrections}`); add('Conflicts', `${m.conflicts}`);
  add('Tests of the project', r.tests.ran ? `${n(r.tests.ran, 'run')}, ${r.tests.passed} passed, ${r.tests.failed} failed${waited(r.tests.early)}. On the last version: ${r.tests.final ? (r.tests.final.ok ? 'passed' : 'failed') : 'did not run'}${r.tests.final?.summary ? `, ${r.tests.final.summary}` : ''}` : 'none ran');
  if (accepted) add('Tried out at the end', `${accepted.met} of ${accepted.of} points met, ${accepted.of - accepted.met - (accepted.unknown || 0)} not met, ${accepted.unknown || 0} not checked`);

  add('Files taken over from each other', `${s.requests.all}, ${s.requests.again} of them the same file once more`);
  const sums = result.agents.map((a) => [a.title, ends.filter((e) => e.agent === a.id).reduce((x, e) => x + (e.usage?.total || 0), 0)]), silent = sums.filter(([, x]) => !x).map(([t]) => t);
  add('Tokens of all together', silent.length === sums.length ? '' : `${num(sums.reduce((x, [, y]) => x + y, 0))}${silent.length ? `, without ${silent.join(' and ')}, which did not tell any` : ''}`, 'told');
  for (const a of result.agents) {
    const mine = ends.filter((e) => e.agent === a.id), told = mine.filter((e) => e.usage?.total), opened = ['work', 'desk'].map((seat) => mine.find((e) => (e.seat || 'work') === seat)).filter((e) => e?.usage?.total), cached = told.reduce((x, e) => x + (e.usage.cached || 0), 0);
    add(`Tokens of ${a.title}`, told.length ? `${num(told.reduce((x, e) => x + e.usage.total, 0))} in ${n(told.length, 'turn')}${told.length < mine.length ? `, ${mine.length - told.length} more did not tell` : ''}${cached ? `, ${num(cached)} of them read again from the cache` : ''}, the first turn of ${opened.length > 1 ? 'each' : 'its'} conversation ${opened.map((e) => num(e.usage.total)).join(' and ') || 'not told'}` : '', 'told');
    const both = (a.after || []).map((w) => [w, (a.before || []).find((x) => x.name === w.name)]).filter(([, old]) => old);
    add(`Plan of ${a.title}`, both.map(([w, old]) => `${w.name}: ${old.used}% before, ${w.used}% after`).join('; '), 'told');
    const sent = mine.reduce((x, e) => x + (e.sent || 0), 0);
    add(`Text for ${a.title}`, `about ${num(Math.round(sent / PER_TOKEN))} tokens, from ${num(sent)} characters`, 'estimated');
  }

  const known = (x) => (x == null ? 'not told' : num(x)), KIND = { planning: 'Planning', building: 'Building', talking: 'Questions and answers', reviewing: 'Reviews', joining: 'Bringing together', final: 'Last check' }, share = (x) => (s.limit && x != null ? `${num(Math.round(s.limit * x / 100))} (${x}%)` : 'no share');
  const estimated = s.turns.filter((x) => x.expected && x.used != null), off = estimated.length ? Math.round(estimated.reduce((n, x) => n + x.used, 0) / estimated.reduce((n, x) => n + x.expected, 0) * 100) : null;
  const usage = `## Tokens in detail\n\n${[`For the limit of simul ai count new input and output${s.limit ? `: ${num(s.used)} of ${num(s.limit)}` : `: ${num(s.used)}`}. Text that is read again from the cache of a service does not count, and is told apart.`, s.cut && `${n(s.cut, 'turn')} ${s.cut === 1 ? 'was' : 'were'} cut off. No program tells what the call used that was running at that moment, so the real use is a little higher.`].filter(Boolean).join(' ')}

${[row(['', 'Turns', 'New input', 'of it written to the cache', 'Read from the cache', 'Output', 'of it thinking', 'Counts for the limit', 'All kinds']), '|---|---|---|---|---|---|---|---|---|', ...result.agents.filter((a) => s.agents[a.id]).map((a) => { const x = s.agents[a.id]; return row([a.title, x.turns, ...(x.total ? [num(x.input), known(x.written), num(x.cached), num(x.output), known(x.thought), num(x.fresh), num(x.total)] : Array(7).fill('not told'))]); })].join('\n')}

The three programs do not count the same things. Each model cuts text into tokens in its own way, and each program adds instructions of its own. So the lines cannot be used to say that one agent is more economical than another.

${[row(['Kind of work', 'Turns', 'Used', 'Its share of the limit', 'Time']), '|---|---|---|---|---|', ...Object.entries(s.phases).map(([k, x]) => row([KIND[k], x.turns, num(x.tokens), share(x.share), clock(x.ms / 1000)]))].join('\n')}

${[row(['Turn', 'Agent', 'Expected', 'Used', 'End']), '|---|---|---|---|---|', ...s.turns.map((x) => row([`${x.what}${x.task && !x.what.includes(x.task) ? ` ${x.task}` : ''}`, name(x.agent), x.expected ? `${num(x.expected)}, ${{ table: 'from the live runs before', before: 'from earlier runs', run: 'from this run' }[x.known] || x.known}` : 'no estimate', known(x.used), x.status]))].join('\n')}${off == null ? '' : `\n\nTogether these turns used ${off}% of what was expected.`}`;

  const models = r.identity.agents.filter((a) => result.agents.some((x) => x.id === a.id)).map((a) => { const f = Object.fromEntries(factsOf(a, r.identity.fallbacks).map((x) => [x.name, x.value])); return `- ${a.title}: ${f['Named in the answers'] !== 'not told' ? `${f['Named in the answers']}, named in the answers` : f['Told by its program'] !== 'not told' ? `${f['Told by its program']}, told by its program` : f['Named for its calls'] !== 'not told' ? `${f['Named for its calls']}, named for its calls` : f['Set to'] !== 'not told' ? `set to ${f['Set to']}` : 'not told'}. It must be ${f['Must be']}. Checked: ${f.Checked}.`; });
  const problems = [...new Set([result.state !== 'done' && result.text, ...r.open, ...r.problems, ...r.untested, ...(accepted?.criteria || []).filter((c) => !c.ok).map((c) => `${c.ok === null ? 'Not checked' : 'Not met'}: ${c.text}. ${c.proof}`)].filter(Boolean))];
  const text = `${[`# How it went: trial ${result.setup}, ${result.title}`, LABEL[kind], 'This is one run of one small task. It allows no general statement about how fast, how good or how expensive the agents are.',
    result.evidence && `## Verdicts\n\nEach one stands for itself. An app that works does not prove that the agents talked to each other, and neither of them proves which model answered.\n\n${[row(['', 'Verdict', 'Why not']), '|---|---|---|', ...result.evidence.verdicts.map((v) => row([v.value === null ? 'Not known' : v.value ? 'Yes' : 'No', v.text, v.why]))].join('\n')}`,
    result.evidence?.demands && `## The points of the demonstration\n\n${[row(['', 'Point', 'What was recorded']), '|---|---|---|', ...result.evidence.demands.map((x, i) => row([x.ok === null ? 'No occasion' : x.ok ? 'Shown' : 'Not shown', `${i + 1}. ${x.text}`, x.proof]))].join('\n')}`,
    ...Object.entries(HEAD).map(([k, [title, about]]) => { const l = rows.filter((x) => x.known === k); return l.length > 0 && `## ${title}\n\n${about}\n\n${[row(['', '']), '|---|---|', ...l.map((x) => row([x.what, x.value]))].join('\n')}`; }),
    s.turns.length > 0 && usage, kind !== 'simulated' && `## Models\n\n${models.join('\n')}`, `## Remaining problems\n\n${problems.length ? problems.map((p) => `- ${String(p).replace(/\s*\n\s*/g, ' ')}`).join('\n') : 'None is known.'}`].filter(Boolean).join('\n\n')}\n`;
  return { rows, text };
}

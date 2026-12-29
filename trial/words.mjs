// The results of trials for people. What is not known is written as unknown.
export const LABEL = {
  simulated: 'Simulated developers. They are scripts, no AI was asked and nothing was paid. This shows what working together costs and saves by itself. It does not show how good real AIs are, alone or together.',
  pretend: 'The real programs, with pretend models on this computer. No account was used. This shows that the programs and simul ai work together. It does not show how good real models are.',
  live: 'A live run: the real programs, signed in, with their real models.',
};
const clock = (s) => (s == null ? 'unknown' : s < 90 ? `${Math.round(s * 10) / 10} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
const num = (x) => (x == null ? 'unknown' : x.toLocaleString('en-US')), row = (cells) => `| ${cells.map((x) => String(x).replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|')).join(' | ')} |`;
const table = (head, rows) => [row(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(row)].join('\n');
const tokens = (r) => { const t = r.numbers?.tokens; return !t ? 'not told' : `${num(t.total)}, ${num(t.cached)} of them from the cache${r.numbers.silent?.length ? `, without ${r.numbers.silent.join(' and ')}, which did not tell` : ''}`; };
const spent = (r) => r.agents.flatMap((a) => (a.after || []).map((w) => { const old = a.before?.find((x) => x.name === w.name); return old && `${a.title} ${w.name}: ${old.used}% to ${w.used}%`; })).filter(Boolean).join('; ') || 'not told';
const works = (r) => (r.accepted ? `${r.accepted.met} of ${r.accepted.of}${r.accepted.unknown ? `, ${r.accepted.unknown} not checked` : ''}` : 'not tried out');

const VALUE = (v) => (v === null ? 'Not tried' : v ? 'Yes' : 'No');
export const asTimeline = (r, list) => `# Trial ${r.setup}: what happened, second by second\n\n${LABEL[r.kind]}\n\nOnly what could be seen from the outside: programs, turns, messages, files, tests. What the models think is not recorded.\n\n${table(['Second', 'Who', 'What'], list.map((x) => [x.at, x.who, x.what]))}\n`;

export function asPage(r) {
  const m = r.numbers;
  return `${[
    `# Trial ${r.setup}: ${r.title}`, LABEL[r.kind], `Result: ${r.state}. ${r.text}`,
    r.evidence && `## Verdicts\n\n${table(['', 'Verdict', 'Why not'], r.evidence.verdicts.map((v) => [VALUE(v.value), v.text, v.why]))}\n\nWhat happened, second by second, is in timeline.md.`,
    r.evidence?.steps && `## The steps of this test\n\n${table(['', 'Step', 'What was recorded'], r.evidence.steps.map((x, i) => [x.ok === null ? 'No occasion' : x.ok ? 'Shown' : 'Not shown', `${i + 1}. ${x.text}`, x.proof]))}`,
    r.evidence && `## Evidence\n\n${r.kind === 'live' ? (r.evidence.complete ? 'Every point of the integration is shown.' : 'Not every point of the integration is shown.') : 'This was no live run, so it does not prove the integration with real models.'}\n\n${table(['', 'Point', 'What was recorded'], r.evidence.points.map((p) => [p.shown === null ? 'No occasion' : p.shown ? 'Shown' : 'Not shown', p.claim, p.proof.map((x) => x.replace(/\.$/, '')).join('. ')]))}`,
    r.accepted && `## Does the app work\n\n${table(['', 'Point', 'What was seen'], r.accepted.criteria.map((c) => [c.ok === null ? 'Not checked' : c.ok ? 'Yes' : 'No', c.text, c.proof]))}`,
    r.trial && `## What is there so far\n\nThe run is not finished, so this is not the result. simul ai put everything that was built together in ${r.trial.dir}, and nobody has to collect files: ${r.trial.joined.join(', ')}.${r.trial.clashes.length ? ` Made twice in different ways: ${r.trial.clashes.map((c) => c.path).join(', ')}.` : ''} ${r.trial.check ? `Its tests: ${r.trial.check.skipped ? `did not run. ${r.trial.check.why}` : `${r.trial.check.ok ? 'passed' : 'failed'}, ${r.trial.check.summary || r.trial.check.command}`}.` : ''} Tried out: ${r.trial.accepted.met} of ${r.trial.accepted.of} points met${r.trial.accepted.unknown ? `, ${r.trial.accepted.unknown} not checked` : ''}.\n\nStill missing:\n\n${r.trial.todo.map((x) => `- ${x}`).join('\n')}\n\nThis is likely to need about ${num(r.trial.forecast.tokens)} tokens in ${r.trial.forecast.turns} turns, without corrections. It goes on only with a new yes, with --continue and this folder.`,
    m && `## Numbers\n\n${table(['', ''], [
      ['Time', clock(m.seconds)], ['First file', clock(m.firstFile)], ['First finished part', clock(m.firstDone)], ['Turns', m.turns], ['Characters sent by simul ai', num(m.sent)], ['Tokens, as told by the programs', tokens(r)], ['Use of the plans', spent(r)],
      ['Models', Object.entries(r.models).map(([id, all]) => `${id}: ${all.map((x) => x.id).join(', ') || 'unknown'}`).join('; ')], ['Highest memory of all programs together', `${num(r.machine.memory)} MB, with shared memory counted ${r.machine.way === 'shared once' ? 'once' : 'for each program, so it is too high'}`], ['Computing time on this computer', `${r.machine.cpu} s`],
    ])}`,
    r.state !== 'done' && `## What went wrong\n\n${r.error ? `${r.error.kind}: ${r.error.message}` : r.text}\n\n${table(['Agent', 'Version', 'State', 'Hint'], r.agents.map((a) => [a.title, a.version, a.state, a.hint || '']))}\n\nAll events are in events.jsonl.`,
  ].filter(Boolean).join('\n\n')}\n`;
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length, spread = (list) => Math.sqrt(list.reduce((n, x) => n + (x - mean(list)) ** 2, 0) / (list.length - 1));
const mid = (list) => { const all = list.filter((x) => x != null).sort((a, b) => a - b); return !all.length ? null : all.length % 2 ? all[(all.length - 1) / 2] : (all[all.length / 2 - 1] + all[all.length / 2]) / 2; };

// All setups beside each other. With several runs of a setup the middle one counts, and the spread is shown.
export function asComparison(results, { times = 1, note = '' } = {}) {
  const ids = [...new Set(results.map((r) => r.setup))], of = (id) => results.filter((r) => r.setup === id), kind = results[0].kind;
  const line = (name, get, show = num) => [name, ...ids.map((id) => { const all = of(id).map((r) => (r.numbers ? get(r) : null)), known = all.filter((x) => x != null); const round = (x) => show(Math.round(x * 10) / 10); return all.every((x) => x === '') ? '' : !known.length ? 'unknown' : `${show(mid(known))}${known.length > 1 && Math.min(...known) !== Math.max(...known) ? ` (${show(Math.min(...known))} to ${show(Math.max(...known))}${known.length > 2 ? `, average ${round(mean(known))}, spread ${round(spread(known))}` : ''})` : ''}`; })];
  const people = [...new Map(results.flatMap((r) => r.agents.map((a) => [a.id, a.title]))).entries()], text = (stage) => (r) => (r.agents.length === 1 ? 0 : r.numbers.text?.known ? r.numbers.text.stages[stage]?.sent || 0 : null);
  const t = (k) => (r) => r.numbers.time?.[k]?.sum ?? null;
  const rows = [
    ['Meets every point at the end', ...ids.map((id) => `${of(id).filter((r) => r.accepted?.ok).length} of ${of(id).length} runs`)], ['Points met', ...ids.map((id) => of(id).map(works).join('; '))],
    line('Whole time', (r) => r.numbers.seconds, clock), line('First file', (r) => r.numbers.firstFile, clock), line('First finished part', (r) => r.numbers.firstDone, clock),
    line('Planning, all agents', t('planning'), clock), line('Talking', t('talking'), clock), line('Building', t('building'), clock), line('Reviewing', t('reviewing'), clock), line('Tests run by simul ai', t('testing'), clock),
    line('At least two at work', (r) => r.numbers.together, clock), ...people.map(([id, title]) => line(`${title} without work`, (r) => r.numbers.idleOf?.[id] ?? '', clock)), line('Turns', (r) => r.numbers.turns), line('Messages between agents', (r) => r.numbers.messages.between), line('Of these with a visible effect', (r) => r.numbers.messages.useful), line('Asked twice for the same', (r) => r.numbers.repeated.all),
    line('Characters sent by simul ai', (r) => r.numbers.sent), line('Of these for planning', (r) => { const a = text('proposal')(r), b = text('plan')(r); return a === null ? null : a + b; }), line('Of these for reviews', text('review')), line('Of these for answers', text('answering')), line('Tokens told by the programs', (r) => r.numbers.tokens?.total ?? null), line('Parts right at the first try', (r) => r.numbers.firstTry), line('Corrections', (r) => r.numbers.corrections), line('Merge conflicts', (r) => r.numbers.conflicts),
    line('Highest memory, MB', (r) => r.machine.memory), line('Computing time here', (r) => r.machine.cpu, clock), ['Use of the plans', ...ids.map((id) => of(id).map(spent).join('; '))],
  ];
  return `${['# One, two or three agents', LABEL[kind], note, `Everybody got the same instruction in an empty folder, and the same ${results[0].accepted.of} points were tried out at the end. ${times > 1 ? `Each setup ran ${times} times. The middle value is shown, then the lowest and the highest, the average and the standard deviation (spread).` : 'Each setup ran once, so small differences mean nothing.'}`, table(['', ...ids.map((id) => `${id}: ${results.find((r) => r.setup === id).title}`)], rows), verdict(results)].filter(Boolean).join('\n\n')}\n`;
}

// Is a team worth it? Only what these runs show, against the best single agent.
export function verdict(results) {
  const by = {}; for (const r of results) (by[r.setup] ||= []).push(r);
  const good = (id) => by[id].filter((r) => r.accepted?.ok).length / by[id].length, time = (id) => mid(by[id].map((r) => r.numbers?.seconds)), use = (id) => mid(by[id].map((r) => r.numbers?.sent));
  const single = Object.keys(by).filter((id) => by[id][0].agents.length === 1 && time(id) != null).sort((a, b) => good(b) - good(a) || time(a) - time(b))[0], teams = Object.keys(by).filter((id) => by[id][0].agents.length > 1 && time(id) != null);
  if (!single || !teams.length) return '';
  const ends = (id) => { const all = by[id].map((r) => r.numbers?.seconds).filter((x) => x != null); return [Math.min(...all), Math.max(...all)]; }, few = Object.values(by).some((l) => l.length < 5), one = ends(single);
  const lines = teams.map((id) => {
    const g = good(id) - good(single), x = time(id) / time(single);
    return `- ${by[id][0].title}: ${g > 0 ? 'more often right' : g < 0 ? 'less often right' : 'right just as often'}, and it took ${Math.round(x * 100) / 100} times as long as ${by[single][0].title}, with ${Math.round(use(id) / use(single))} times as much text from simul ai. ${g > 0 ? 'Here the team was worth it for the result.' : g === 0 && x <= 0.8 ? 'Here the team was worth it for the time.' : g === 0 && x < 1 ? 'A little faster is hardly worth so many more turns.' : 'Here the team was not worth it.'}${by[id].length > 1 && ends(id)[0] <= one[1] && ends(id)[1] >= one[0] ? ' The times overlap, so the difference in time is not certain.' : ''}`;
  });
  return `## Is a team worth it?\n\nCompared with the best single agent of these runs:\n\n${lines.join('\n')}\n\n${few ? 'Fewer than five runs of a setup: that is an observation and no measurement. ' : ''}${results[0].kind === 'live' ? `This is one small app and ${results.length} runs. It does not say how it is with larger projects.` : 'These are not real AIs, so the quality of the results is no finding here. Only live runs can answer the question.'}`;
}

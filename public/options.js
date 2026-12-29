// Two parts of the options of a project: the messages in numbers, and a short report. Everything is counted from the
// events of this run.
import { factsOf, identities } from './identity.mjs';
import { count, coverage, entry, line, nameOf, names, parts, phases, taskWord, traffic, verdict } from './story.js';
import { communication, KINDS as SORTS, STATES } from './track.mjs';
import { clock, el, fill, keep, set, sign, tint } from './ui.js';

// Messages that hand work to somebody else.
const HANDOFF = /^(TASK_ASSIGNMENT|DEPENDENCY_READY|INTERFACE|REVIEW_REQUEST|FIX_REQUEST|HELP_REQUEST|TASK_COMPLETED)$/;
const KINDS = [['Your messages', '#8a5a34', (m) => m.from === 'user'], ['Agent messages', '#52707d', (m) => m.from !== 'user' && !HANDOFF.test(m.type)], ['Handoffs', '#96667a', (m) => HANDOFF.test(m.type)]];

export function monitor(x, threads) {
  let of = '';
  const whose = el('select', { className: 'field', 'aria-label': 'Which thread', onchange: (e) => { of = e.target.value; update(); } }), totals = el('dl', { className: 'totals-row' }), bars = el('div', { className: 'columns', role: 'img' }), senders = el('ul', { className: 'senders' }), last = el('p', { className: 'latest' });
  const node = el('div', {}, el('header', {}, sign('bars', 17), el('div', {}, el('h3', {}, 'Thread monitor'), el('p', { className: 'soft' }, 'Your messages, agent messages and handoffs in this run.')), whose), totals,
    el('div', { className: 'halves wide' }, el('figure', {}, el('figcaption', {}, el('strong', {}, 'Messages per stage'), el('p', { className: 'soft' }, 'In the order of the run'), el('p', { className: 'legend' }, KINDS.map(([name, color]) => el('span', {}, el('i', { style: { background: color } }), name)))), bars), el('figure', {}, el('figcaption', {}, el('strong', {}, 'Messages by sender')), senders)), last);
  function update() {
    const { s } = x, all = Object.values(s.messages).filter((m) => m.at >= s.run.started && m.from !== 'simul'), list = threads(), key = JSON.stringify(list);
    if (whose.shown !== key) { whose.shown = key; if (!list.some((t) => t.id === of)) of = ''; fill(whose, el('option', { value: '' }, `All threads (${all.length})`), list.map((t) => el('option', { value: t.id }, `${t.name} (${t.n})`))); whose.value = of; }
    const mail = all.filter((m) => !of || (m.task || m.thread) === of);
    keep(totals, [['Total messages', mail.length], ...KINDS.map(([name, , is]) => [name, mail.filter(is).length])].map(([name, n]) => ({ key: name, sig: `${n}`, make: () => el('div', {}, el('dt', {}, name), el('dd', {}, `${n}`)) })));
    // One bar for each stage of this run, from its beginning to that of the next one.
    const titles = Object.fromEntries(phases(s.run).map((p) => [p.id, p.title])), began = x.stages.length ? x.stages : [{ id: s.run.phase, at: 0 }], stages = began.filter((p, i) => !i || (titles[p.id] || p.id) !== (titles[began[i - 1].id] || began[i - 1].id));
    const rows = stages.map((p, i) => { const mine = mail.filter((m) => (i === 0 || m.at >= p.at) && (i === stages.length - 1 || m.at < stages[i + 1].at)); return { title: titles[p.id] || p.id || 'This run', n: KINDS.map(([, , is]) => mine.filter(is).length), all: mine.length }; }), top = Math.max(1, ...rows.map((r) => r.all));
    bars.setAttribute('aria-label', rows.map((r) => `${r.title}: ${count(r.all, 'message')}`).join(', '));
    keep(bars, rows.map((r, i) => ({ key: i, sig: JSON.stringify([r, top]), make: () => el('div', { className: 'col' }, el('div', { className: 'pillar' }, el('b', {}, `${r.all}`), el('span', { style: { height: `${(r.all / top) * 80}%` } }, r.n.map((n, k) => n > 0 && el('i', { style: { 'flex-grow': n, background: KINDS[k][1] }, title: `${KINDS[k][0]}: ${n}` })))), el('span', { className: 'soft' }, r.title)) })));
    const who = [...Object.keys(s.agents), 'user'].map((id, i) => [id, i, mail.filter((m) => m.from === id).length]), most = Math.max(1, ...who.map(([, , n]) => n));
    keep(senders, who.map(([id, i, n]) => ({ key: id, sig: `${n} ${most}`, make: () => el('li', { style: tint(id, i) }, el('span', {}, nameOf(s, id)), el('b', {}, `${n}`), el('span', { className: 'meter' }, el('span', { style: { width: `${(100 * n) / most}%` } }))) })));
    const m = mail.at(-1), e = m && entry({ ...m, type: 'message', kind: m.type, n: 0 }, s);
    keep(last, [{ key: m?.id || 'none', make: () => el('span', {}, sign('clock', 16), ' ', el('strong', {}, 'Latest message'), ' ', m ? [`${nameOf(s, m.from)} ${e?.verb || 'writes to'} ${names(s, m.to)}${e?.after ? ` ${e.after}` : ''}: ${line(m.text, 80)} `, el('span', { className: 'clock' }, clock(m.at - s.run.started))] : 'none yet') }]);
  }
  return { node, update };
}

const ROWS = {
  tasks: (s, x) => parts(s).map((t) => [t.title || t.id, `${nameOf(s, t.owner)}, ${[taskWord(t, !x.working), verdict(t, s)?.word].filter(Boolean).join(', ').toLowerCase()}`]),
  changes: (s) => s.merges.filter((m) => m.ok).flatMap((m) => (m.files || []).map((f) => [f.path, `${nameOf(s, m.by)}, +${f.add} −${f.del}`])),
  files: (s) => coverage(s).map((r) => [r.path, `${nameOf(s, r.owner)}, ${r.by.length ? `read by ${names(s, r.by)}` : 'not read yet'}`]),
  tests: (s) => s.checks.filter((c) => !c.reused).map((c) => [c.task ? s.tasks[c.task]?.title || c.task : 'The whole project', c.skipped ? 'skipped' : c.summary || (c.ok ? 'passed' : 'failed')]),
  // What became of every message that asked for something, and what each agent said about its model.
  talk: (s) => { const { list } = communication(s), asks = list.filter((m) => m.kind !== 'info'); return asks.map((m) => [`${SORTS[m.kind]}: ${line(m.text, 60)}`, `${nameOf(s, m.from)} to ${names(s, m.to)}. ${STATES[m.state]}${m.late ? ', too late' : ''}. ${m.ok === false ? m.why : ''}`.trim()]); },
  models: (s) => { const { agents, fallbacks } = identities(s); return agents.map((a) => [s.agents[a.id].title, s.agents[a.id].practice ? 'a script, not an AI' : factsOf(a, fallbacks)]); },
  memory: (s) => [...Object.values(s.interfaces).map((i) => [`Interface "${i.name}"`, `${nameOf(s, i.by)}, version ${i.version}`]), ...Object.values(s.notes).filter((n) => !n.old && n.status !== 'dropped').map((n) => [n.title || line(n.text, 60), nameOf(s, n.by)])],
  numbers: (s) => [['Turns used', `${s.run.turns}${s.run.budget?.turns ? ` / ${s.run.budget.turns}` : ''}`], ['Time', clock((s.run.ended || Date.now()) - s.run.started)], ['Messages between the agents', `${Object.values(traffic(s).pairs).reduce((a, b) => a + b, 0)}`], ['Reviews', `${s.reviews.filter((r) => !r.carried && !r.accepted).length}`]],
};
// What is known about a model, each way of knowing in its own row.
const facts = (list) => el('dl', { className: 'facts' }, list.map((f) => el('div', {}, el('dt', {}, f.name), el('dd', { className: f.tone }, f.tone && [sign(f.tone), ' '], f.value))));
const TITLES = { tasks: 'Tasks', changes: 'Changes', files: 'Files', tests: 'Tests', talk: 'Questions and requests', models: 'Models', memory: 'Memory', numbers: 'Numbers' };

export function report(x, open) {
  let of = 'tasks';
  const rows = el('ul', { className: 'report' }), more = el('button', { className: 'link', type: 'button', onclick: () => open(of) });
  const which = el('select', { className: 'field', onchange: (e) => { of = e.target.value; update(); } }, Object.entries(TITLES).map(([v, name]) => el('option', { value: v }, name)));
  const node = el('section', {}, el('div', { className: 'report-head' }, el('label', {}, el('strong', {}, 'Report'), which), more), rows);
  function update() {
    const seen = !/^(talk|models)$/.test(of); // these two have no view of their own
    more.hidden = !seen;
    const all = ROWS[of](x.s, x), some = seen ? all.slice(-12) : all;
    set(more, `Open ${TITLES[of]}${all.length > some.length ? `, with all ${all.length}` : ''}`);
    keep(rows, some.length ? some.map(([a, b], i) => ({ key: `${of} ${i}`, sig: JSON.stringify([a, b]), make: () => el('li', {}, el('strong', {}, a), Array.isArray(b) ? facts(b) : el('span', { className: 'soft' }, b)) })) : [{ key: `${of} none`, make: () => el('li', { className: 'soft' }, 'Nothing yet.') }]);
  }
  return { node, update };
}

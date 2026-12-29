// The parts of the workspace that look deeper into one project: tasks, changes, files, tests, memory and numbers.
// Each one is made once and gets { s: the state, get, act, open, who, part } of the project. wants: after which events
// it has to ask the server again.
import { divided } from './budget.mjs';
import { busyTogether, count, coverage, entry, line, nameOf, names, parseDiff, short, stateWord, taskName, taskTone, taskWord, traffic, tree, uses, verdict, waves } from './story.js';
import { clock, day, el, fill, hour, keep, long, much, pick, set, shape, sign, span, tint } from './ui.js';

const list = (items, props = {}) => el('ul', { className: 'plain', ...props }, items.map((i) => el('li', {}, i)));
const seatOf = (x, id) => tint(id, Object.keys(x.s.agents).indexOf(id));

// Asks the server again when something is out of date: never twice at the same time, and not in every moment.
function loader(f) {
  let busy = false, again = false, last = 0;
  return async function load(now = false) {
    if (busy) { again = true; return; }
    busy = true;
    const wait = now ? 0 : last + 2000 - Date.now();
    if (wait > 0) await new Promise((r) => { setTimeout(r, wait); });
    again = false;
    try { await f(); } catch (e) { console.error(e); }
    last = Date.now();
    busy = false;
    if (again) load();
  };
}

// ---- tasks ----

const BOX = [248, 78], GAP = [72, 18];
export function tasks(x) {
  const graph = el('div', { className: 'graph' }), about = el('div', { className: 'about' }), none = el('p', { className: 'empty' }), key = el('p', { className: 'soft small' });
  let chosen = '';
  function draw(all) {
    const { columns, edges } = waves(all), rows = Math.max(...columns.map((c) => c.length)), at = {};
    columns.forEach((c, i) => c.forEach((id, j) => { at[id] = [i * (BOX[0] + GAP[0]) + 2, (j + (rows - c.length) / 2) * (BOX[1] + GAP[1]) + 2]; }));
    const w = columns.length * (BOX[0] + GAP[0]), h = rows * (BOX[1] + GAP[1]);
    const line = ({ from, to, kind, name }) => {
      const [a, b] = [at[from], at[to]], [x1, y1, y2] = [a[0] + BOX[0], a[1] + BOX[1] / 2, b[1] + BOX[1] / 2];
      // Two tasks of the same column are connected at their right side.
      const same = a[0] === b[0], x2 = same ? x1 : b[0], d = same ? `M${x1} ${y1}C${x1 + 52} ${y1} ${x2 + 52} ${y2} ${x2 + 8} ${y2}` : `M${x1} ${y1}C${x1 + GAP[0] / 2} ${y1} ${x2 - GAP[0] / 2} ${y2} ${x2 - 8} ${y2}`;
      return shape('g', { class: kind }, shape('title', {}, kind === 'uses' ? `${to} builds on "${name}" from ${from}` : `${to} waits for ${from}`), shape('path', { d }), shape('path', { d: same ? `M${x2 + 8} ${y2 - 5}l-7 5l7 5` : `M${x2 - 8} ${y2 - 5}l7 5l-7 5` }));
    };
    keep(graph, [{ key: 'lines', sig: JSON.stringify([edges, at]), make: () => { graph.style.width = `${w}px`; graph.style.height = `${h}px`; return shape('svg', { width: w, height: h, 'aria-hidden': 'true' }, edges.map(line)); } },
      ...Object.values(all).map((t) => ({ key: t.id, sig: [taskWord(t, !x.working), verdict(t, x.s)?.word, t.owner, t.title, chosen === t.id, at[t.id]].join('|'), make: () => el('button', { type: 'button', className: `node ${taskTone(t, !x.working)}`, 'aria-pressed': String(chosen === t.id), style: { ...seatOf(x, t.owner), left: `${at[t.id][0]}px`, top: `${at[t.id][1]}px`, width: `${BOX[0]}px`, height: `${BOX[1]}px` }, onclick: () => { chosen = t.id; update(); } },
        el('span', { className: 'soft small', title: verdict(t, x.s)?.word }, [t.id, verdict(t, x.s)?.word].filter(Boolean).join(': ')), el('strong', {}, short(t.title, 44)), el('span', { className: 'small' }, el('b', { className: 'name' }, nameOf(x.s, t.owner)), `: ${taskWord(t, !x.working)}`)) }))]);
    fill(key, columns.some((c) => c.length > 1) && 'Parts that stand below each other can be built at the same time. ', edges.some((e) => e.kind === 'needs') && 'A solid line: it waits for the other part. ', edges.some((e) => e.kind === 'uses') && 'A dashed line: it builds on an interface of the other part, and does not have to wait.');
  }

  function details(t) {
    const { s } = x, v = verdict(t, s), reviews = s.reviews.filter((r) => r.task === t.id && !r.carried), checks = s.checks.filter((c) => c.task === t.id && !c.reused), mail = Object.values(s.messages).filter((m) => m.task === t.id && m.at >= s.run.started);
    const part = (title, ...kids) => el('section', {}, el('h4', {}, title), kids);
    return el('div', {}, el('h3', {}, taskName(s, t.id)), el('p', {}, x.who(t.owner), t.chosen ? ` has it. ${t.chosen[0].toUpperCase()}${t.chosen.slice(1).replace(/\.?$/, '.')}` : ' has it.', t.level && ` ${uses(t)}`),
      v && part('What the reviews say together', el('div', { className: `verdict ${v.tone}` }, sign(v.tone), el('p', {}, el('strong', {}, `${v.word}.`), v.text && ` ${v.text}`))),
      t.goal && part('What it is about', long(t.goal, { className: 'body' })), t.done_when?.length > 0 && part('It is done when', list(t.done_when)),
      t.needs?.length > 0 && part('It waits for', list(t.needs.map((n) => x.part(n) || n))), t.uses?.length > 0 && part('It builds on', list(t.uses)), t.provides?.length > 0 && part('It gives the others', list(t.provides)),
      t.unmade?.length > 0 && part('Named in the plan, but not made', list(t.unmade)),
      t.changed?.length > 0 && part('What it changed', list(t.changed.map((f) => [f.path, ' ', el('span', { className: 'soft small' }, `${f.status}, +${f.add} −${f.del}`)])), el('button', { className: 'link', type: 'button', onclick: () => x.open('changes', t.id) }, 'Look at the changes')),
      part('What happened', el('ol', { className: 'history' }, t.history.filter((h) => !/^(CREATED|READY)$/.test(h.to) || h.why).map((h) => el('li', {}, el('time', { className: 'soft small' }, hour(h.at)), el('span', {}, stateWord(h.to), h.why && el('span', { className: 'soft' }, `. ${h.why}`)))))),
      reviews.length > 0 && part('Reviews', list(reviews.map((r) => { const e = entry({ type: 'review', ...r }, s); return e && [sign(e.tone), el('span', {}, nameOf(s, r.by), ' ', e.title, e.text && el('span', { className: 'soft body' }, `\n${e.text}`))]; }).filter(Boolean))),
      checks.length > 0 && part('Tests', list(checks.map((c) => { const e = entry({ type: 'check', ...c }, s); return [sign(e.tone), el('span', {}, c.summary || e.title)]; }))),
      mail.length > 0 && part('Messages about it', list(mail.map((m) => el('button', { className: 'link', type: 'button', onclick: () => x.open('talk', m.id) }, `${nameOf(s, m.from)} to ${names(s, m.to)}: ${line(m.text, 100)}`)))));
  }

  const node = el('div', { className: 'pad' }, none, el('div', { className: 'scroll' }, graph), key, about);
  function update({ jump } = {}) {
    const all = x.s.tasks, ids = Object.keys(all);
    if (jump) chosen = jump;
    set(none, ids.length ? '' : x.s.run.way?.name === 'debate' || x.s.run.mode === 'debate' ? 'In a debate nothing is built, so there are no tasks.' : 'The tasks and what they wait for stand here as soon as the team has a plan.');
    none.hidden = ids.length > 0;
    if (!all[chosen]) chosen = (Object.values(all).find((t) => taskTone(t) === 'busy') || Object.values(all)[0])?.id || '';
    if (!ids.length) { keep(graph, []); keep(about, []); fill(key); return; }
    draw(all);
    const t = all[chosen], n = [t.history.length, t.changed.length, t.owner, x.s.reviews.length, x.s.checks.length, Object.keys(x.s.messages).length, verdict(t, x.s)?.word].join();
    keep(about, [{ key: chosen, sig: n, make: () => details(t) }]);
  }
  return { title: 'Tasks', node, update };
}

// ---- changes ----

export function changes(x) {
  const body = el('div', { className: 'pad' }), sum = el('span', { className: 'soft small' }), whose = el('select', { className: 'field', 'aria-label': 'Whose changes', onchange: (e) => { of = e.target.value; load(true); } });
  let of = 'all', shown = '';
  const load = loader(async () => {
    const mine = of, r = await x.get(`diff?of=${encodeURIComponent(mine)}`).catch((e) => ({ files: [], diff: '', left: [], note: e.message }));
    if (mine !== of) return;
    const parsed = parseDiff(r.diff), add = r.files.reduce((n, f) => n + f.add, 0), del = r.files.reduce((n, f) => n + f.del, 0);
    set(sum, r.files.length ? `${count(r.files.length, 'file')}, ${add} lines added, ${del} removed` : '');
    if (!r.files.length) { keep(body, [{ key: 'none', sig: mine, make: () => el('p', { className: 'empty' }, r.note || (mine === 'all' ? 'Nothing is part of the project yet. The changes of a task come in after its tests and its review.' : x.s.agents[mine] ? `${nameOf(x.s, mine)} has nothing in its copy that is not in the project already.` : 'This task has not changed anything yet.')) }]); return; }
    keep(body, [...parsed.map((f) => ({ key: `${mine} ${f.path}`, sig: `${f.add} ${f.del} ${f.lines.length} ${f.lines.reduce((n, l) => (n * 31 + l.text.length) % 1e9, 7)}`, make: () => diffOf(f, parsed.length > 12) })), ...(r.left.length ? [{ key: 'left', sig: r.left.join(), make: () => el('p', { className: 'soft' }, `Too long to show here: ${r.left.join(', ')}`) }] : [])]);
  });
  function options() {
    const { s } = x, all = [['all', 'Everything that is part of the project now'], ...Object.values(s.tasks).filter((t) => t.commit).map((t) => [t.id, taskName(s, t.id)]), ...Object.values(s.agents).map((a) => [a.id, `What ${a.title} has in its copy right now`])], key = JSON.stringify(all);
    if (key !== shown) { shown = key; fill(whose, all.map(([v, name]) => el('option', { value: v }, name))); }
    if (!all.some(([v]) => v === of)) of = 'all';
    whose.value = of;
  }
  const part = {
    title: 'Changes', wants: /^(merge|commit|action|run|undone)$/, node: el('div', {}, el('div', { className: 'bar' }, whose, sum), body),
    update({ jump, opened } = {}) {
      if (jump) of = jump;
      options();
      if (part.stale || opened || jump) { part.stale = false; load(!!opened || !!jump); }
    },
  };
  return part;
}

function diffOf(f, closed) {
  const row = (l) => (l.kind === 'at' ? el('div', { className: 'at' }, el('span'), el('span'), el('code', {}, l.text || '…')) : l.kind === 'note' ? el('div', { className: 'at' }, el('span'), el('span'), el('code', {}, l.text)) : el('div', { className: l.kind }, el('span', {}, l.a || ''), el('span', {}, l.b || ''), el('code', {}, l.text || ' ')));
  const all = f.lines[0]?.kind === 'at' && !f.lines[0].text ? f.lines.slice(1) : f.lines, box = el('div', { className: 'diff', tabIndex: 0 }), rest = all.slice(400);
  box.append(...all.slice(0, 400).map(row));
  if (rest.length) { const b = el('button', { className: 'link small', type: 'button', onclick: () => { b.replaceWith(...rest.map(row)); } }, `Show ${rest.length} more lines`); box.append(b); }
  return el('details', { className: 'change', open: !closed }, el('summary', {}, el('strong', {}, f.path), ' ', el('span', { className: 'soft small' }, `${{ new: 'new file, ', deleted: 'deleted, ' }[f.status] || ''}+${f.add} −${f.del}`)), box);
}

// ---- files ----

export function files(x) {
  const nav = el('nav', { 'aria-label': 'Files' }), text = el('div', { className: 'text' }), whose = el('select', { className: 'field', 'aria-label': 'Which version', onchange: (e) => { from = e.target.value; load(true); } }), where = el('span', { className: 'soft small path' });
  let from = 'main', file = '', shown = '', changed = new Map();
  const load = loader(async () => {
    const mine = from, r = await x.get(`files?from=${encodeURIComponent(mine)}`).catch(() => ({ files: [], changed: [] }));
    if (mine !== from) return;
    changed = new Map(r.changed.map((f) => [f.path, f]));
    set(where, r.folder);
    if (!r.files.includes(file)) file = r.files.find((f) => /^readme/i.test(f)) || r.files.find((f) => changed.has(f)) || r.files[0] || '';
    const row = (n) => (n.kids ? el('li', {}, el('details', { open: true }, el('summary', {}, n.name), el('ul', {}, n.kids.map(row)))) : el('li', {}, el('button', { type: 'button', 'aria-current': String(n.path === file), onclick: () => { file = n.path; for (const b of nav.querySelectorAll('button')) b.setAttribute('aria-current', String(b.title === file)); read(); }, title: n.path }, n.name, changed.has(n.path) && el('span', { className: 'soft small' }, ` ${changed.get(n.path).status}`))));
    keep(nav, [{ key: 'tree', sig: JSON.stringify([mine, r.files, r.changed.map((f) => [f.path, f.status])]), make: () => (r.files.length ? el('ul', {}, tree(r.files).map(row)) : el('p', { className: 'soft small' }, mine === 'main' ? 'The project is still empty. Finished parts come in here one after the other.' : 'There are no files in this copy yet.')) }]);
    await read();
  });
  async function read() {
    if (!file) { keep(text, []); return; }
    const mine = `${from} ${file}`, r = await x.get(`file?from=${encodeURIComponent(from)}&path=${encodeURIComponent(file)}`).catch((e) => ({ text: '', note: e.message }));
    if (mine !== `${from} ${file}`) return;
    keep(text, [{ key: mine, sig: `${r.text.length} ${r.text.split('').reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e9, 7)}`, make: () => el('div', {}, r.note && el('p', { className: 'soft small' }, r.note), numbered(r.text)) }]);
  }
  // What the agents do not get. The user can give them what they need, one file at a time.
  const howMany = el('summary'), kept = el('ul'), trouble = el('p', { className: 'error', role: 'alert' });
  const own = el('details', { className: 'own' }, howMany, el('p', { className: 'soft small' }, 'The agents cannot see these files. What you give to the team also goes to the makers of the agents, like the rest of the project.'), kept, trouble);
  const give = (path) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    trouble.textContent = '';
    try { await x.act('share', { path }); } catch (err) { trouble.textContent = err.message; b.disabled = false; }
  };
  const mine = (f) => el('li', {}, el('b', {}, f.path), el('span', { className: 'soft small' }, f.why), f.give && el('button', { type: 'button', className: 'link', 'aria-label': `Give it to the team: ${f.path}`, onclick: give(f.path) }, 'Give it to the team'));
  const part = {
    title: 'Files', wants: /^(merge|commit|action|run|delivered|undone|kept|given)$/, node: el('div', { className: 'whole' }, el('div', { className: 'bar' }, whose, where), own, el('div', { className: 'files' }, nav, text)),
    update({ jump, opened } = {}) {
      if (jump) file = jump;
      own.hidden = !x.s.kept.length;
      set(howMany, `${count(x.s.kept.length, 'file stays', x.s.kept.some((f) => f.path.endsWith('/')) ? 'files and folders stay' : 'files stay')} with you`);
      keep(kept, x.s.kept.map((f) => ({ key: f.path, sig: f.why, make: () => mine(f) })));
      const all = [['main', 'The project, with all finished parts'], ...Object.values(x.s.agents).map((a) => [a.id, `The copy of ${a.title}, as it is right now`])], key = JSON.stringify(all);
      if (key !== shown) { shown = key; fill(whose, all.map(([v, name]) => el('option', { value: v }, name))); }
      whose.value = from;
      if (part.stale || opened || jump) { part.stale = false; load(!!opened || !!jump); }
    },
  };
  return part;
}
const numbered = (text) => { const rows = text.replace(/\n$/, '').split('\n'); return el('div', { className: 'code', style: { '--digits': String(rows.length).length } }, el('pre', { 'aria-hidden': 'true', className: 'lines' }, rows.map((_, i) => i + 1).join('\n')), el('pre', {}, text)); };

// ---- tests ----

export function tests(x) {
  const box = el('p', { className: 'soft' }), runs = el('ul', { className: 'plain checks' }), read = el('tbody'), none = el('p', { className: 'soft' }), table = el('section', {}, el('h3', {}, 'Who has read what'), el('p', { className: 'soft small' }, 'A review only counts for exactly the version that was read. When a file changes, it has to be read again.'), el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ['File', 'Version', 'Task', 'Read by', 'Result', 'When'].map((h) => el('th', { scope: 'col' }, h)))), read)));
  return {
    title: 'Tests', node: el('div', { className: 'pad' }, box, none, runs, table),
    update() {
      const { s } = x, t = x.testing, done = s.checks.filter((c) => !c.reused), rows = coverage(s);
      set(box, !t ? '' : t.ok ? 'simul ai runs the tests of the project itself, in a locked box: without your files, without your keys, and without the internet except for the official package registries. No agent can only claim that a test passed.' : `Tests cannot run on this computer, because ${t.why}. What was not tested is always marked.`);
      set(none, done.length ? '' : 'No test has run yet. They run by themselves as soon as a part is built.');
      keep(runs, [...done].reverse().map((c) => ({ key: `${c.at} ${c.commit}`, make: () => { const e = entry({ type: 'check', ...c }, s); return el('li', {}, el('time', { className: 'soft small' }, hour(c.at)), sign(e.tone), el('div', {}, el('p', {}, e.title), c.ms > 0 && el('p', { className: 'soft small' }, `${c.command ? `${short(c.command, 80)}, ` : ''}${span(c.ms)}`), c.output && el('details', {}, el('summary', {}, 'What came out'), el('pre', {}, c.output)))); } })));
      table.hidden = !rows.length;
      const WORD = { approved: ['good', 'Approved'], changes: ['bad', 'A change is wanted'], unread: ['wait', 'Not read yet'] };
      keep(read, rows.map((r) => ({ key: r.path, sig: JSON.stringify(r), make: () => el('tr', {}, el('th', { scope: 'row' }, r.path), el('td', {}, el('code', {}, r.version.slice(0, 8))), el('td', {}, x.part(r.task) || r.task), el('td', {}, names(s, r.by)), el('td', {}, sign(WORD[r.state][0]), ' ', WORD[r.state][1], r.open > 0 && `, ${count(r.open, 'problem')} open`), el('td', {}, r.at ? hour(r.at) : '')) })));
    },
  };
}

// ---- the shared memory ----

const NOTES = [['requirement', 'What you asked for in the meantime'], ['decision', 'Decisions'], ['lesson', 'What they learned from mistakes'], ['fact', 'What they found out']];
export function memory(x) {
  const body = el('div');
  return {
    title: 'Memory', node: el('div', { className: 'pad' }, el('p', { className: 'soft' }, 'What the team knows together. Each agent only gets what matters for its task, and can look up the rest. That is why nobody has to be told everything.'), body),
    update() {
      const { s } = x, notes = Object.values(s.notes), faces = Object.values(s.interfaces);
      const about = (n) => [n.title && el('strong', {}, `${n.title}. `), n.text.replace(/([^.!?:])$/, '$1.'), n.reason && el('span', { className: 'soft' }, ` ${n.reason}`), el('span', { className: 'soft small' }, ` ${nameOf(s, n.by)}, ${day(n.at)}${n.status === 'open' ? ', still open, because it is against an older decision' : ''}`)];
      const old = notes.filter((n) => n.old || n.status === 'dropped');
      keep(body, [...faces.map((i) => ({ key: `i ${i.name}`, sig: `${i.version} ${JSON.stringify(i.readers)}`, make: () => el('section', {}, el('h3', {}, `Interface "${i.name}"`), el('p', { className: 'soft small' }, `Version ${i.version}, by ${nameOf(s, i.by)}. ${names(s, Object.keys(i.readers).filter((a) => a !== i.by && i.readers[a] === i.version)) || 'Nobody'} ${Object.keys(i.readers).filter((a) => a !== i.by && i.readers[a] === i.version).length > 1 ? 'have' : 'has'} read this version.`), el('pre', { className: 'sheet' }, i.text)) })),
        ...NOTES.map(([kind, title]) => [title, notes.filter((n) => n.kind === kind && !old.includes(n))]).filter(([, l]) => l.length).map(([title, l]) => ({ key: title, sig: JSON.stringify(l.map((n) => [n.id, n.status])), make: () => el('section', {}, el('h3', {}, title), list(l.map(about), { className: 'plain notes' })) })),
        ...(old.length ? [{ key: 'old', sig: `${old.length}`, make: () => el('details', {}, el('summary', {}, `${count(old.length, 'note')} that no longer ${old.length > 1 ? 'count' : 'counts'}`), list(old.map(about), { className: 'plain notes' })) }] : []),
        ...(!faces.length && !notes.length ? [{ key: 'none', make: () => el('p', { className: 'soft' }, 'Nothing is written down yet.') }] : [])]);
    },
  };
}

// ---- numbers ----

const STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].map((x) => x * 1000);
export function numbers(x) {
  const time = el('p', { className: 'lead' }), chart = el('div', { className: 'chart' }), tip = el('div', { className: 'tip', role: 'status', hidden: true }), rows = el('tbody'), mail = el('div'), turns = el('tbody'), costs = el('p', { className: 'soft small' });
  const saved = el('section', { hidden: true }), shares = el('tbody'), rest = el('p', { className: 'soft small' }), budget = el('section', { hidden: true });
  const table = (heads, body) => el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))), body));
  budget.append(el('h3', {}, 'The budget'), table(['Kind of work', 'Tokens used', 'Its share', 'Turns'], shares), rest);
  const node = el('div', { className: 'pad' }, saved, time, chart, tip, el('details', {}, el('summary', {}, 'Every turn as a table'), table(['Agent', 'Where', 'What', 'Began', 'Took', 'Tokens'], turns)),
    el('h3', {}, 'Each agent'), table(['Agent', 'Turns', 'At work', 'Tasks finished', 'Reviews', 'Messages sent', 'Messages received', 'Tokens', 'of that from memory'], rows), costs, budget, el('h3', {}, 'Messages between the agents'), mail);

  const where = { work: 'at its workplace', desk: 'at its desk' };
  function show(e, h, now) {
    const { s } = x, r = e.currentTarget.getBoundingClientRect(), p = node.getBoundingClientRect();
    fill(tip, el('strong', {}, `${nameOf(s, h.agent)}, ${where[h.seat]}`), el('br'), `${h.what[0]?.toUpperCase() || ''}${h.what.slice(1)}${h.task && !h.what.includes(h.task) ? ` ${taskName(s, h.task)}` : ''}`, el('br'), `${clock((h.to || now) - h.from)}${h.tokens ? `, ${much(h.tokens)} tokens` : ''}${h.to ? '' : ', still going on'}`);
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(r.left - p.left, 0), p.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${r.top - p.top - tip.offsetHeight - 6}px`;
  }

  // One row for each agent with two lanes: what it builds, and what it does for the others at the same time.
  function drawChart() {
    const { run, agents } = x.s, from = run.started, now = Math.max(run.ended || Date.now(), from + 5000), all = now - from, step = STEPS.find((g) => all / g <= 7) || STEPS.at(-1), pct = (t) => `${(100 * t) / all}%`;
    const lane = (id, seat) => el('div', { className: `lane ${seat === 'desk' ? 'beside' : ''}` }, run.history.filter((h) => h.agent === id && h.seat === seat).map((h) => { const to = h.to || now; return el('button', { type: 'button', className: h.status === 'failed' ? 'bad' : '', 'aria-label': `${nameOf(x.s, id)}, ${h.what} ${h.task || ''}, ${clock(to - h.from)}`, style: { left: pct(h.from - from), width: `max(4px, calc(${pct(to - h.from)} - 2px))` }, onpointerenter: (e) => show(e, h, now), onpointerleave: () => { tip.hidden = true; }, onfocus: (e) => show(e, h, now), onblur: () => { tip.hidden = true; }, onclick: () => h.task && x.s.tasks[h.task] && x.open('tasks', h.task) }); }));
    const ticks = Array.from({ length: Math.floor(all / step) + 1 }, (_, i) => i * step);
    fill(chart, el('div', { className: 'rows' }, el('div', { className: 'grid', 'aria-hidden': 'true' }, ticks.map((t) => el('i', { style: { left: pct(t) } }, el('span', {}, clock(t))))), Object.keys(agents).map((id) => el('div', { className: 'seat', style: seatOf(x, id) }, el('div', { className: 'who' }, el('strong', { className: 'name' }, nameOf(x.s, id)), el('span', { className: 'soft small' }, 'builds'), el('span', { className: 'soft small' }, 'helps, checks')), el('div', { className: 'lanes' }, lane(id, 'work'), lane(id, 'desk'))))));
  }

  // What the team left when it had to stop, and how it goes on.
  const STAND = (p) => (p.merged ? 'finished and brought together' : p.built ? `built, ${p.reviewed ? 'reviewed' : 'not reviewed yet'}, tests: ${p.tests}` : p.files.length ? 'only partly built' : 'not begun');
  function drawSaved({ parts, trial: t, todo, budget: b, id }) {
    keep(saved, [{ key: 'saved', sig: `${id}`, make: () => el('div', {}, el('h3', {}, 'What is there so far'), table(['Part', 'Agent', 'How far it is', 'Files'], el('tbody', {}, parts.map((p) => el('tr', {}, el('th', { scope: 'row' }, `${p.id} ${p.title}`), el('td', {}, nameOf(x.s, p.owner)), el('td', {}, STAND(p)), el('td', {}, p.files.map((f) => f.path).join(', ') || 'none'))))),
      t && el('p', {}, `For trying it out, ${names(x.s, t.joined)} ${t.joined.length > 1 ? 'lie together' : 'lies'} in this folder: `, el('code', {}, t.dir), `. ${!t.check ? 'Its tests did not run.' : t.check.skipped ? `Its tests did not run: ${t.check.why}` : `Its tests ${t.check.ok ? 'passed' : 'failed'}: ${t.check.summary || t.check.command}.`} None of this is in your project yet, because not everything is finished and reviewed.`),
      ...(t?.clashes || []).map((c) => el('p', {}, `${c.path} was made in ${c.kept} and in ${c.id}. The one of ${c.kept} is in the folder.`)),
      el('h3', {}, 'What is still missing'), list(todo), el('p', { className: 'soft small' }, `The rest is likely to need about ${b.forecast.tokens.toLocaleString('en-US')} tokens in ${count(b.forecast.turns, 'turn')}, without corrections. It goes on only when you say so.`)) }]);
  }
  const WORK = { planning: 'Planning', building: 'Building', talking: 'Questions and answers', reviewing: 'Reviews', joining: 'Bringing together', final: 'Last check' };
  function drawBudget(run) {
    const all = divided(run), step = run.steps.findLast((b) => b.key.startsWith(`${run.budget?.tokens}/`));
    budget.hidden = !all.length;
    keep(shares, all.map((b) => ({ key: b.phase, sig: `${b.used} ${b.share} ${b.turns}`, make: () => el('tr', {}, el('th', { scope: 'row' }, WORK[b.phase]), el('td', {}, b.used.toLocaleString('en-US')), el('td', {}, b.share.toLocaleString('en-US')), el('td', {}, b.turns)) })));
    set(rest, `${run.fresh.toLocaleString('en-US')} of ${(run.budget?.tokens || 0).toLocaleString('en-US')} tokens are used. New text and answers count, text from memory does not. A share that is not used up stays for the others.${step ? ` At ${step.percent}% the rest was likely to need about ${step.forecast.tokens.toLocaleString('en-US')} tokens.` : ''} An agent decides by itself how much it reads and thinks, so the limit can be passed a little by a turn that already runs.`);
  }

  function update({ jump } = {}) {
    const { s } = x, { run } = s, now = run.ended || Date.now(), sum = busyTogether(run.history, now), added = run.history.reduce((n, h) => n + (h.to || now) - h.from, 0), t = traffic(s), ids = Object.keys(s.agents);
    set(time, `${clock(now - run.started)} from the start${run.ended ? ' to the end' : ' until now'}. All turns one after the other would take ${clock(added)}. ${ids.length > 1 ? `At least two agents worked in the same moment for ${clock(sum.two)}${ids.length > 2 ? `, all ${ids.length} for ${clock(sum.all)}` : ''}.` : ''}`);
    drawChart();
    drawBudget(run);
    saved.hidden = !run.saved || run.saved.light || /running|done/.test(run.state);
    if (!saved.hidden) drawSaved(run.saved);
    if (jump === 'saved') saved.scrollIntoView({ block: 'start' });
    const mine = (id) => Object.values(s.tasks).filter((k) => k.owner === id && k.merged).length;
    keep(rows, ids.map((id) => { const a = s.agents[id], u = a.usage, cells = [a.turns, span(a.ms), mine(id), s.reviews.filter((r) => r.by === id && !r.carried && !r.accepted).length, t.sent[id] || 0, t.got[id] || 0, u.total ? much(u.total) : a.practice ? 'none' : 'not reported', u.total ? much(u.cached) : '']; return { key: id, sig: cells.join('|'), make: () => el('tr', {}, el('th', { scope: 'row' }, x.who(id)), cells.map((c) => el('td', {}, c))) }; }));
    const cost = ids.map((id) => [id, s.agents[id].usage.cost]).filter(([, c]) => c > 0);
    set(costs, ids.every((id) => s.agents[id].practice) ? 'A practice run asks no AI, so there are no tokens.' : `Tokens are what the programs report themselves. ${cost.length ? `${cost.map(([id, c]) => `${nameOf(s, id)} reports $${c.toFixed(2)}`).join(', ')} at the prices of the API. With a plan you do not pay this.` : 'None of them reports a price, so none is shown.'}`);
    const pairs = Object.entries(t.pairs), n = Object.values(t.ways).reduce((a, b) => a + b, 0), part = (k, text) => t.ways[k] > 0 && `${t.ways[k]} ${text}`;
    keep(mail, [{ key: 'mail', sig: JSON.stringify(t), make: () => (n ? el('div', {}, el('p', {}, `${[part('live', 'arrived in the middle of the work of the other one'), part('tool', 'with its next step'), part('turn', 'at the start of its turn'), part('waiting', 'not read yet')].filter(Boolean).join(', ')}.`), table(['From', ...ids.map((id) => `to ${nameOf(s, id)}`)], el('tbody', {}, ids.map((a) => el('tr', {}, el('th', { scope: 'row' }, x.who(a)), ids.map((b) => el('td', {}, a === b ? '' : t.pairs[`${a} ${b}`] || 0))))))) : el('p', { className: 'soft' }, pairs.length ? '' : 'There are no messages yet.')) }]);
    keep(turns, run.history.map((h, i) => ({ key: i, sig: `${h.to}`, make: () => el('tr', {}, el('th', { scope: 'row' }, nameOf(s, h.agent)), el('td', {}, where[h.seat]), el('td', {}, `${h.what} ${h.task && !h.what.includes(h.task) ? h.task : ''}`), el('td', {}, clock(h.from - run.started)), el('td', {}, h.to ? clock(h.to - h.from) : 'still going on'), el('td', {}, h.tokens ? much(h.tokens) : '')) })));
  }
  return { title: 'Numbers', node, update, beat: () => { if (tip.hidden) update(); } };
}

// ---- the page that the team built ----

export function preview(x, changed) {
  const frame = el('iframe', { title: 'The page that the team built', sandbox: 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups' });
  const part = {
    title: 'Preview', there: '', node: el('div', { className: 'view' }, el('div', { className: 'bar' }, el('button', { className: 'btn slim', type: 'button', onclick: () => { frame.src = part.there; } }, 'Load it again'), el('span', { className: 'soft small' }, 'This is only the page itself, from your folder. What needs a server of its own does not work in here.')), frame),
    look: () => x.get('files').then((r) => { if (r.view !== part.there) { part.there = r.view; changed(); } }, () => {}),
    update({ opened } = {}) { if (opened && part.there) frame.src = part.there; },
    leave() { frame.removeAttribute('src'); },
  };
  return part;
}

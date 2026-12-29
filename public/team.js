// The workspace: a team at work on one project. Everything on this page is worked out from the events that the server
// sends, so nothing moves, counts or lights up without something real behind it.
import { drawing } from './board.js';
import { monitor, report } from './options.js';
import { final } from './report.js';
import { empty, reduce } from './state.mjs';
import { allowance, amount, arrived, count, deeds, ending, entry, line, nameOf, names, overview, parts as work, phases, progress, RUN, short, taskName, taskTone, taskWord, to, verdict, WAY } from './story.js';
import { api, clock, day, el, fill, follow, hour, keep, limit, long, mark, much, pick, set, sign, span, tint } from './ui.js';
import { changes, files, memory, numbers, preview, tasks, tests } from './views.js';

const DOING = /^(say|action|refused|turn|turn-end|retry|message)$/;
const SHOWN = 300;

export async function workspace(app, id) {
  let s = empty(), about = {}, story = [], doings = [], live = {}, tab = 'talk', page2 = 'links', stages = [], testing = null, over = false, soon = 0, shown = SHOWN, only = '', sender = '', ready;
  const first = new Promise((ok, no) => { ready = { ok, no }; }), $ = {}, parts = {};
  const working = () => /running|paused/.test(s.run?.state);

  // What the parts of the page need to know, and how one part shows something in another one.
  const x = {
    id, get s() { return s; }, get about() { return about; }, get testing() { return testing; }, get working() { return working(); }, get stages() { return stages; },
    get: (what) => api(`team/${id}/${what}`), act: (what, body = {}) => api(`team/${id}/${what}`, body), open,
    who: (a) => el('strong', { className: 'name', style: tint(a, Object.keys(s.agents).indexOf(a)) }, nameOf(s, a)),
    part: (t) => t && s.tasks[t] && el('button', { className: 'chip-task', type: 'button', title: 'Show this task', onclick: () => open('tasks', t) }, taskName(s, t)),
  };
  const seat = (a) => Object.keys(s.agents).indexOf(a), linked = (a, b) => [a, b].sort().join(' ');

  // ---- the head of the page, and how the run goes ----

  // It stands on the page and in the options, because one of them is always covered or closed.
  const fail = (text) => { for (const n of [$.error, $.error2, $.error3]) set(n, text); };
  const act = (what, body) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    fail('');
    try { await x.act(what, body); } catch (err) { fail(err.message); }
    b.disabled = false;
  };
  function controls() {
    const { state, why, over } = s.run, kept = Object.values(s.agents).some((a) => a.kept), tokens = allowance(s, about.settings?.tokens || 1e6), b = (name, what, body) => el('button', { className: 'btn chalk', type: 'button', onclick: act(what, body) }, sign({ pause: 'pause', stop: 'stop' }[what] || 'play', 15), name);
    if (state === 'running') return [b('Pause', 'pause'), b('Stop', 'stop')];
    if (state === 'paused') return [why !== 'budget' ? kept && why === 'limit' ? b('Use the share I kept back too', 'allow', { reserve: 0 }) : b('Continue', 'resume') : over === 'tokens' ? b(`Allow ${amount(tokens)} more`, 'allow', { tokens }) : b('Allow 50 more turns', 'allow', { turns: 50 }), b('Stop', 'stop')];
    return state === 'done' ? [] : [b('Continue', 'resume')];
  }

  function top() {
    const { run } = s, way = run.way?.name || run.mode;
    set($.title, about.title);
    set($.way, `${WAY[way]}${run.mode === 'auto' && run.way ? ', chosen automatically' : ''}`);
    set($.request, short(run.request, 400));
    $.badge.hidden = !about.practice;
    $.live.className = `dot ${{ running: 'on', paused: 'wait', done: ending(s)?.tone === 'good' ? 'on' : 'wait' }[run.state] || 'no'}`;
    // While everything goes well, the controls are in the options. When the team waits for the user, they are here.
    const calls = !/running|done/.test(run.state);
    $.notice.hidden = !calls;
    set($.said, calls ? run.text || `${RUN[run.state]}.` : '');
    keep($.calls, calls ? [{ key: 'b', sig: `${run.state} ${run.why} ${run.over} ${run.saves}`, make: () => el('div', { className: 'row' }, controls(), run.saved && !run.saved.light && el('button', { className: 'btn chalk', type: 'button', onclick: () => open('numbers', 'saved') }, 'What is there and what is missing')) }] : []);
  }

  function runPage() {
    const { run } = s, word = (t) => taskWord(t, !working()), list = work(s), way = run.way?.name || run.mode;
    keep($.controls, [{ key: 'b', sig: `${run.state} ${run.why} ${run.over} ${run.saves}`, make: () => el('div', { className: 'row' }, controls()) }]);
    const steps = phases(run);
    keep($.stages, steps.map((p, i) => ({ key: p.id, sig: `${p.at} ${i}`, make: () => el('li', { className: { past: 'past-stage', now: 'now', next: '' }[p.at], 'aria-current': p.at === 'now' ? 'step' : null }, el('span', { className: 'stage-no' }, p.at === 'past' ? sign('good', 12) : `${i + 1}`), p.title) })));
    keep($.tasks, list.map((t) => ({ key: t.id, sig: [word(t), verdict(t, s)?.word, t.owner, t.title, progress(t)].join('|'), make: () => el('li', {}, el('button', { type: 'button', className: `task ${taskTone(t, !working())}`, onclick: () => { box.close(); open('tasks', t.id); } },
      el('span', { className: 'name' }, t.title || t.id),
      el('span', { className: 'line' }, el('b', { style: tint(t.owner, seat(t.owner)) }, nameOf(s, t.owner)), t.kind && t.kind !== 'other' ? `, ${t.kind}` : '', verdict(t, s) && `. ${verdict(t, s).word}`), el('span', { className: 'st' }, word(t)),
      el('span', { className: 'steps', title: 'Built, tested, reviewed, part of the project' }, [0, 1, 2, 3].map((i) => el('i', { className: i < progress(t) ? 'full' : '' }))))) })));
    $.noTasks.hidden = list.length > 0;
    set($.noTasks, /debate|direct/.test(way) ? 'Nothing is built in parts in this way of working.' : 'The parts stand here as soon as the team has a plan.');
    const { reviewers = [], strict } = about.settings || {};
    set($.rule, [reviewers.length ? `${names(s, reviewers)} ${reviewers.length > 1 ? 'have' : 'has'} to approve everything that is not their own work.` : '', strict ? 'A part without all its reviews does not get into the project.' : ''].filter(Boolean).join(' '));
    const max = run.budget?.turns || 0;
    $.gauge.hidden = !max;
    $.gauge.firstChild.style.width = `${Math.min(100, (100 * run.turns) / (max || 1))}%`;
    for (const [k, v] of [['valuemax', max], ['valuenow', Math.min(run.turns, max)]]) $.gauge.setAttribute(`aria-${k}`, v);
  }

  // Which agents talked with each other, and which pairs the user has separated.
  const flip = (a, b, on) => async (e) => { const box = e.currentTarget; await act('link', { a, b, on })(e); if (s.cut.includes(linked(a, b)) === on) box.checked = !on; };
  function linksPage() {
    const ids = Object.keys(s.agents), n = {}, mail = Object.values(s.messages).filter((m) => m.at >= s.run.started && s.agents[m.from]);
    for (const m of mail) for (const t of m.to) if (s.agents[t]) { const k = linked(m.from, t); n[k] = (n[k] || 0) + 1; }
    const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]));
    set($.active, `${pairs.filter(([a, b]) => !s.cut.includes(linked(a, b))).length} active`);
    keep($.pairs, pairs.map(([a, b]) => { const k = linked(a, b), on = !s.cut.includes(k); return { key: k, sig: `${n[k]} ${on}`, make: () => {
      const name = el('span', {}, el('strong', {}, `${nameOf(s, a)} ↔ ${nameOf(s, b)}`), el('span', { className: 'soft' }, n[k] ? count(n[k], 'message') : 'no messages yet'));
      return el('li', {}, el('label', {}, name, el('input', { type: 'checkbox', className: 'switch', role: 'switch', checked: on, onchange: flip(a, b, !on) })));
    } }; }));
    $.draw.update(s);
  }

  // ---- one panel for each agent ----

  function panel(id, i) {
    const n = { state: el('span'), model: el('span'), used: el('span'), now: el('div', { className: 'doing' }), facts: el('dl', { className: 'facts' }), limits: el('div', { className: 'limits' }), trouble: el('p', { className: 'small no' }) };
    const go = (...to) => { box.close(); open(...to); }, name = el('button', { type: 'button', className: 'link', title: 'Show its work step by step', onclick: () => go(id) }, nameOf(s, id));
    const node = el('article', { className: 'panel', style: tint(id, i) }, el('header', {}, mark(id, i, nameOf(s, id)), el('div', {}, el('h3', {}, name), el('p', { className: 'soft small' }, n.model)), el('p', { className: 'state dot' }, n.state)), n.now, n.facts, n.trouble, n.limits);
    // Every line is always there, so that nothing on the page jumps while the team works.
    const fact = (label, value, go, sig = value) => ({ key: label, sig: `${sig}`, make: () => el('div', { className: n.facts.kept ? 'fresh' : '' }, el('dt', {}, label), el('dd', { title: value || null }, !value ? el('span', { className: 'soft' }, 'nothing yet') : el('button', { type: 'button', className: 'link', onclick: go }, value))) });
    const talk = (label, m) => fact(label, m.id && `${[].concat(m.who).map((w) => (w === 'user' ? 'you' : nameOf(s, w))).join(', ')}: ${m.text}`, () => go('talk', m.id), m.id);
    function update() {
      const now = Date.now(), p = overview(s, id, now), words = live[`${id} work`] || live[`${id} desk`] || doings.findLast((e) => e.type === 'say' && e.agent === id && !/^\s*(```json\s*)?\{/.test(e.text))?.text || '';
      node.className = `panel ${p.tone}`;
      set(n.state, `${p.state}${p.until > now && !p.kept ? ` until ${day(p.until)}` : ''}`);
      set(n.model, p.practice ? 'a script, not an AI' : p.model ? `set to ${p.model}` : 'its own default model');
      set(n.used, !p.turns && !p.now.length ? 'no turns yet' : [count(p.turns, 'turn'), span(p.ms), p.tokens ? `${much(p.tokens)} tokens` : ''].filter(Boolean).join(', '));
      const ready = Object.values(s.agents).some((a) => a.state === 'ready'), rows = p.now.map((d) => ({ key: d.seat, sig: d.text, make: () => el('p', { className: d.seat === 'desk' ? 'beside' : '' }, sign(d.sign), el('span', { className: 'what', title: d.text }, d.text), el('time')) }));
      if (!rows.length) rows.push({ key: 'idle', sig: `${p.tone}${working()}${ready}`, make: () => el('p', { className: 'idle' }, p.tone === 'bad' ? (ready ? 'The others go on without it' : 'Nobody can work now') : working() ? 'Waits for the next thing to do' : 'At rest') });
      if (rows.length < 2 && words) rows.push({ key: 'words', sig: words.slice(-160), make: () => el('p', { className: 'words', title: short(words, 600) }, `“${short(live[`${id} work`] || live[`${id} desk`] ? words.slice(-120) : words, 160)}”`) });
      keep(n.now, rows);
      p.now.forEach((d, k) => set(n.now.children[k].lastChild, clock(now - d.since)));
      keep(n.facts, [fact('Task', p.duty, () => go('tasks', Object.values(s.tasks).find((t) => t.owner === id)?.id)), fact('Files', p.files.join(', '), () => go('changes', id)), talk('Heard from', p.in), talk('Told', p.out), fact('Checks', p.checked, () => go('tests')), ...(p.practice ? [] : [fact('Answered by', p.answered, () => go(id))]), fact('Used', n.used.textContent, () => go('numbers'))]);
      set(n.trouble, `${p.trouble}${p.kept && p.until > now ? ` It starts again: ${day(p.until)}.` : ''}`);
      keep(n.limits, p.limits.slice(0, 3).map((w) => ({ key: w.name, sig: `${w.used}`, make: () => limit(w) })));
    }
    return { node, update };
  }

  // ---- the conversation of all ----

  const talkBox = el('div', { className: 'talk' }), below = el('button', { className: 'btn below', type: 'button', hidden: true, onclick: () => { $.pane.scrollTop = $.pane.scrollHeight; } }, 'New messages below');
  const filters = el('select', { className: 'field', 'aria-label': 'What to show', onchange: (e) => { only = e.target.value; update(); } }), senders = el('select', { className: 'bare', 'aria-label': 'Whose messages', onchange: (e) => { sender = e.target.value; update(); } }), tally = el('p', { className: 'tally-line', 'aria-live': 'off' });
  const watch = () => el('button', { className: 'btn', type: 'button', 'aria-haspopup': 'dialog', onclick: () => options('monitor') }, sign('bars', 16), 'Monitor');
  // The threads of the messages in this run. Those about one part of the project belong together.
  const threadOf = (m) => m.task || m.thread;
  function threads() {
    const all = new Map();
    for (const m of Object.values(s.messages)) if (m.at >= s.run.started && m.from !== 'simul' && threadOf(m)) { const k = threadOf(m), t = all.get(k) || { id: k, name: s.tasks[k] ? taskName(s, k) : line(m.text, 40), n: 0 }; t.n++; all.set(k, t); }
    return [...all.values()];
  }
  function choices() {
    const all = threads(), key = JSON.stringify([all.map((t) => [t.id, t.name]), Object.keys(s.agents)]);
    if (filters.shown === key) return;
    filters.shown = key;
    fill(filters, [['', 'Everything'], ['message', 'Only the messages'], ['result', 'Tests, reviews and results']].map(([v, name]) => el('option', { value: v }, name)), all.length > 0 && el('optgroup', { label: 'Threads' }, all.map((t) => el('option', { value: `t:${t.id}` }, t.name))));
    fill(senders, el('option', { value: '' }, 'All senders'), [...Object.keys(s.agents), 'user', 'simul'].map((a) => el('option', { value: a }, nameOf(s, a))));
    if (only.startsWith('t:') && !all.some((t) => `t:${t.id}` === only)) only = '';
    filters.value = only; senders.value = sender;
  }
  const chosen = (e) => (!sender || e.from === sender) && (!only || (only.startsWith('t:') ? e.run === s.runs && (e.message ? threadOf(s.messages[e.message] || {}) : e.task) === only.slice(2) : only === 'message' ? /message|ask/.test(e.kind) : /test|review|end|ask/.test(e.kind) || e.merged));
  parts.talk = {
    title: 'Conversation', node: el('div', { className: 'group' }, el('div', { className: 'bar talk-bar' }, tally, filters, el('label', { className: 'with-sign' }, sign('filter', 15), senders), watch()), talkBox, below),
    update({ jump } = {}) {
      choices();
      // A review that wants a change is also the message to the author.
      const all = story.filter(chosen), list = all.slice(-shown), end = atEnd(), mail = all.filter((e) => e.from !== 'simul' && (e.kind === 'message' || (e.kind === 'review' && e.tone === 'bad'))).length;
      set(tally, count(mail, 'message'));
      keep(talkBox, [...(all.length > list.length ? [{ key: 'more', sig: `${all.length - list.length}`, make: () => el('button', { className: 'link', type: 'button', onclick: () => { shown += SHOWN; update(); } }, `Show ${all.length - list.length} earlier entries`) }] : []),
        ...list.map((e, i) => { const old = list[i - 1], how = e.message && s.messages[e.message] ? arrived(s.messages[e.message], s) : ''; return { key: e.id, sig: `${how}|${only}|${e.kind === 'end' ? `${e.run === s.runs} ${!!s.delivered?.undone} ${s.run.state} ${!!parts.view.there}` : ''}`, make: () => item(e, { how, time: true, old }) }; }),
        ...(all.length ? [] : [{ key: 'none', make: () => el('div', { className: 'nothing' }, sign('chat', 22), el('strong', {}, 'Nothing matches this view.'), el('p', {}, 'Try another sender or thread.')) }])]);
      if (jump) { const n = talkBox.kept.get(story.find((e) => e.message === jump)?.id)?.node; if (n) { n.scrollIntoView({ block: 'center' }); n.classList.add('found'); setTimeout(() => n.classList.remove('found'), 1800); } } else if (end) $.pane.scrollTop = $.pane.scrollHeight;
      below.hidden = atEnd();
    },
  };
  const atEnd = () => tab !== 'talk' || $.pane.scrollHeight - $.pane.scrollTop - $.pane.clientHeight < 90;

  const more = (d) => el('details', {}, el('summary', {}, d.label), d.kind === 'list' ? el('ul', {}, d.value.map((v) => el('li', {}, v))) : d.kind === 'code' ? el('pre', {}, d.value) : el('p', {}, d.value));
  function item(e, { how, time, old }) {
    const at = el('time', { dateTime: new Date(e.at).toISOString(), title: new Date(e.at).toLocaleString() }, !time ? '' : e.run === s.runs ? clock(e.at - s.run.started) : hour(e.at));
    if (e.kind === 'phase') return el('section', { className: 'item phase' }, el('div', { className: 'top-line' }, el('h3', {}, e.title), at), e.text && el('p', { className: 'soft' }, e.text));
    if (e.kind === 'ask') return el('section', { className: 'item ask' }, mark('user'), el('div', {}, el('div', { className: 'top-line' }, el('p', { className: 'head' }, x.who('user'), ' gave the task'), at), el('div', { className: 'card' }, long(e.text, { className: 'body' }), el('p', { className: 'small soft' }, `Way of working: ${e.way}`))));
    if (e.kind === 'end') return el('section', { className: `item end ${e.tone}` }, result(e));
    // What simul ai reports is often a whole sentence. Then its name in front of it would only be in the way.
    const whole = e.from === 'simul' && /^[^\p{Ll}]/u.test(e.title || ''), tone = { good: 'good', bad: 'bad', wait: 'wait' }[e.tone];
    const head = el('p', { className: 'head' }, tone && e.kind !== 'message' && sign(tone), whole ? el('span', {}, e.title) : [x.who(e.from), ' ', e.kind === 'message' ? [e.verb, ' ', [].concat(e.to).map((t, i, l) => [i ? (i === l.length - 1 ? ' and ' : ', ') : '', t === 'all' || t === 'user' ? el('strong', {}, t === 'user' ? 'you' : 'everyone') : x.who(t)]), e.after && ` ${e.after}`] : e.title], e.kind === 'message' && ' ', e.kind === 'message' && x.part(e.run === s.runs && e.task));
    const inside = [e.quote && old?.message !== s.messages[e.message]?.reply_to && el('p', { className: 'quote small' }, e.quote), e.text && long(e.text, { className: 'body' }), (e.more || []).map(more), how && el('p', { className: 'soft small' }, `${how}.`)].filter((n) => n && (!Array.isArray(n) || n.length));
    return el('section', { className: `item ${e.kind} ${e.tone || ''} ${e.from === 'simul' ? 'house' : ''}`, style: tint(e.from, seat(e.from)) }, e.from === 'simul' ? null : mark(e.from, seat(e.from), nameOf(s, e.from)), el('div', {}, el('div', { className: 'top-line' }, head, at), inside.length > 0 && el('div', { className: 'card' }, inside)));
  }

  // How it ended, and everything that the user can do with it.
  function result(e) {
    const now = e.run === s.runs && !working(), r = now ? s.run.result : null, d = now ? s.delivered : null;
    const list = (title, items) => items?.length > 0 && [el('h4', {}, title), el('ul', { className: 'plain' }, items.map((i) => el('li', {}, i)))];
    const yes = { yes: 'good', no: 'bad', unknown: 'wait' };
    return el('div', {}, el('h3', {}, sign({ good: 'good', bad: 'bad', wait: 'wait' }[e.tone]), ' ', e.title), long(e.text, { className: 'body', lines: 30, chars: 4000 }),
      now && e.open?.length > 0 && [el('h4', {}, 'What stands between finished and verified'), el('ul', { className: 'plain' }, e.open.map((o) => el('li', {}, sign('wait'), el('span', {}, o))))],
      r?.how_to_use && el('p', {}, r.how_to_use),
      d && el('div', { className: 'row' }, el('button', { className: 'btn main slim', type: 'button', onclick: act('open') }, 'Open the folder'), parts.view.there && el('button', { className: 'btn', type: 'button', onclick: () => open('view') }, 'Look at the page'), s.run.state === 'done' && (d.undone ? el('button', { className: 'btn', type: 'button', onclick: act('deliver') }, 'Put it there again') : el('button', { className: 'btn', type: 'button', onclick: act('undo') }, 'Take it back')), el('span', { className: 'soft small path' }, d.undone ? 'The result was taken back out of the folder.' : about.folder)),
      now && el('p', {}, el('button', { className: 'link', type: 'button', onclick: () => open('final') }, 'Read the whole report')),
      r?.requirements?.length > 0 && [el('h4', {}, `What you asked for, checked by ${nameOf(s, r.by)}`), el('ul', { className: 'plain' }, r.requirements.map((q) => el('li', {}, sign(yes[q.met]), el('span', {}, q.text, q.proof && el('span', { className: 'soft small' }, ` ${q.proof}`)))))],
      list('Reasons', r?.reasons), list('Still open', r?.open), r?.next && el('p', {}, `Next: ${r.next}`),
      r?.places && list('The solutions', r.places.map((p, i) => `${i + 1}. ${nameOf(s, p.id)}, ${p.marks} of 10 points`)),
      list('Small things that could be better', r?.issues?.map((i) => `${i.file ? `${i.file}: ` : ''}${i.description}`)), list('Nobody could check this', r?.notChecked),
      d?.files?.length > 0 && el('details', {}, el('summary', {}, count(d.files.length, 'file')), el('ul', { className: 'plain small' }, d.files.map((f) => el('li', {}, f)))),
      now && !/done/.test(s.run.state) && !/You can continue/.test(e.text) && el('p', {}, 'You can continue, or say below what should be different.'));
  }

  // ---- the conversation of one agent ----

  function agentPart(a) {
    const log = el('div', { className: 'log' }), words = el('div', { className: 'log' }), top = el('p', { className: 'soft small' }), sum = el('p', { className: 'tally-line' });
    const step = (d) => {
      if (d.kind === 'message') return item({ ...d, run: s.runs }, { how: arrived(s.messages[d.message], s), time: false });
      const at = d.seat === 'desk' ? 'beside' : '';
      if (d.kind === 'turn') return el('h3', { className: at }, d.title, el('time', { className: 'soft small' }, hour(d.at)));
      if (d.kind === 'say') return d.data ? el('details', { className: `data ${at}` }, el('summary', {}, 'Its answer, in the form that simul ai reads'), el('pre', {}, d.text)) : long(d.text, { className: `said ${at}` });
      if (d.kind === 'refused') return el('p', { className: `no ${at}` }, sign('bad'), ' ', d.title, d.text && el('span', { className: 'soft' }, ` ${d.text}`));
      const line = [sign(d.sign), el('code', {}, short(d.title, 200)), d.status === 'started' ? el('span', { className: 'soft small' }, 'running') : d.status === 'failed' && el('span', { className: 'no small' }, d.code != null ? `failed with code ${d.code}` : 'did not work')];
      return d.output ? el('details', { className: `deed ${at}` }, el('summary', {}, line), el('pre', {}, d.output)) : el('p', { className: `deed ${at}` }, line);
    };
    return {
      title: nameOf(s, a), node: el('div', { style: tint(a, seat(a)) }, el('div', { className: 'bar talk-bar' }, sum, watch()), el('div', { className: 'one' }, top, log, words)),
      update() {
        const p = overview(s, a, Date.now()), end = atBottom(), list = deeds(doings, a, s).slice(-400);
        set(sum, count(list.filter((d) => d.kind === 'message').length, 'message'));
        set(top, `${p.state}. ${p.practice ? 'It follows a script.' : `${p.model ? `It is set to ${p.model}. ` : ''}${p.answered ? `Answered by: ${p.answered.replace(/^Not/, 'not')}.` : ''}`} What stands further in happened at its desk, beside its own task.`.replace(/ +/g, ' '));
        keep(log, list.map((d) => ({ key: `${d.kind} ${d.id || d.n}`, sig: `${d.status || ''} ${(d.output || '').length} ${d.message ? arrived(s.messages[d.message], s) : ''}`, make: () => step(d) })));
        keep(words, ['work', 'desk'].filter((k) => live[`${a} ${k}`]).map((k) => ({ key: k, sig: `${live[`${a} ${k}`].length}`, make: () => el('p', { className: `said writing ${k === 'desk' ? 'beside' : ''}` }, live[`${a} ${k}`].slice(-1500)) })));
        if (end) $.pane.scrollTop = $.pane.scrollHeight;
      },
    };
  }
  const atBottom = () => $.pane.scrollHeight - $.pane.scrollTop - $.pane.clientHeight < 90;

  // ---- tabs ----

  function tabs() {
    const ids = Object.keys(s.agents);
    for (const a of ids) parts[a] ||= agentPart(a);
    const order = ['talk', ...ids, 'tasks', 'changes', 'files', 'tests', 'memory', 'numbers', ...(parts.view.there ? ['view'] : []), ...(working() ? [] : ['final'])];
    keep($.tabs, order.map((k) => ({ key: k, sig: `${k === tab}`, make: () => el('button', { type: 'button', role: 'tab', id: `tab-${k}`, 'aria-selected': String(k === tab), 'aria-controls': 'pane', tabIndex: k === tab ? 0 : -1, className: k === 'tasks' ? 'first-report' : '', style: s.agents[k] ? tint(k, seat(k)) : {}, onclick: () => open(k) }, k === 'talk' ? sign('chat', 15) : s.agents[k] && el('span', { className: 'bead', 'aria-hidden': 'true' }), parts[k].title) })));
  }
  function arrows(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], all = [...$.tabs.children];
    if (!step) return;
    const k = [...$.tabs.kept.keys()][(all.indexOf(document.activeElement) + step + all.length) % all.length];
    open(k);
    document.getElementById(`tab-${k}`).focus();
  }

  function open(k, what) {
    if (!parts[k]) return;
    const other = tab !== k;
    if (other) parts[tab].leave?.();
    tab = k;
    if (other) { $.pane.replaceChildren(parts[k].node); $.pane.setAttribute('aria-labelledby', `tab-${k}`); $.pane.scrollTop = 0; }
    if (k === 'talk' && what) { only = sender = filters.value = senders.value = ''; }
    tabs();
    parts[k].update({ jump: what, opened: other });
    if (other && !what && (k === 'talk' || s.agents[k])) $.pane.scrollTop = $.pane.scrollHeight;
    if (s.agents[k] && [...$.to.options].some((o) => o.value === k)) $.to.value = k;
    speakAs();
    if (innerWidth <= 860 && what) $.pane.scrollIntoView({ block: 'nearest' });
  }

  // ---- the line in which the user speaks ----

  function speakAs() {
    const busy = working(), a = $.to.value;
    $.line.hidden = !!about.practice;
    set($.foot, about.practice ? 'Practice run. The three developers follow a script, and no AI is asked. The messages, the files, the tests and the locked box are real.' : busy ? 'They read it in the middle of their work, or with their next step.' : '');
    $.mode.hidden = busy || a !== 'all';
    $.text.placeholder = busy ? (a === 'all' ? 'Tell the team what should be different, or what is still missing' : `Ask ${nameOf(s, a)} something, or tell it what you want`) : a === 'all' ? 'What should they do next?' : `What should ${nameOf(s, a)} do next?`;
    $.send.title = busy ? 'Send' : 'Start';
    $.send.setAttribute('aria-label', $.send.title);
  }
  async function speak(e) {
    e.preventDefault();
    const text = $.text.value.trim();
    if (!text) return;
    $.send.disabled = true;
    fill($.speakError);
    try { await x.act('say', { to: $.to.value, text, ...($.mode.hidden ? {} : { mode: $.mode.value }) }); $.text.value = ''; if (tab !== 'talk') open('talk'); $.pane.scrollTop = $.pane.scrollHeight; } catch (err) { fill($.speakError, err.message); }
    $.send.disabled = false;
  }

  // ---- everything together ----

  $.draw = drawing();
  for (const [k, tag, props] of [['title', 'h1'], ['way', 'span'], ['live', 'span'], ['request', 'p', { className: 'request' }], ['notice', 'div', { className: 'notice', hidden: true }], ['calls', 'div'], ['said', 'p'], ['error', 'p', { className: 'error', role: 'alert' }], ['error2', 'p', { className: 'error', role: 'alert' }], ['error3', 'p', { className: 'error', role: 'alert' }], ['badge', 'p', { className: 'badge', hidden: true }],
    ['state', 'strong', { className: 'dot on' }], ['clock', 'span', { className: 'clock' }], ['used', 'span'], ['fresh', 'span'], ['controls', 'div'], ['stages', 'ol', { className: 'steps-list' }], ['tasks', 'ul', { className: 'tasks' }], ['noTasks', 'p', { className: 'soft' }], ['rule', 'p', { className: 'soft after' }], ['active', 'span', { className: 'tally' }], ['pairs', 'ul', { className: 'pairs' }],
    ['panels', 'div', { className: 'panels' }], ['tabs', 'div', { className: 'tabs', role: 'tablist', 'aria-label': 'Parts of the project', onkeydown: arrows }], ['pane', 'div', { className: 'pane', id: 'pane', role: 'tabpanel', tabIndex: 0, onscroll: () => { below.hidden = atEnd(); } }], ['speakError', 'p', { className: 'error', role: 'alert' }], ['foot', 'p', { className: 'foot soft' }], ['cut', 'p', { className: 'cut', role: 'status', hidden: true }]]) $[k] = el(tag, props);
  set($.cut, 'The connection to simul ai is interrupted. This page goes on by itself as soon as it is back.');
  set($.badge, 'Practice run');
  $.live.append($.stateTop = el('span'), ' ', $.clockTop = el('span', { className: 'clock' }));
  $.gauge = el('div', { className: 'gauge', role: 'progressbar', 'aria-label': 'Turns used', 'aria-valuemin': 0 }, el('span'));
  $.notice.append($.said, $.calls);
  $.to = el('select', { className: 'bare', 'aria-label': 'To whom', onchange: speakAs });
  $.mode = pick('auto', Object.entries(WAY).filter(([k]) => k !== 'direct'), () => {}, { 'aria-label': 'How they work', className: 'bare' });
  $.text = el('input', { 'aria-label': 'Your message', autocomplete: 'off' });
  $.send = el('button', { className: 'send' }, sign('send', 17));
  $.line = el('div', { className: 'line-in' }, $.to, $.mode, $.text, $.send);
  $.speak = el('form', { className: 'speak', onsubmit: speak }, $.line, $.speakError, $.foot);
  Object.assign(parts, { tasks: tasks(x), changes: changes(x), files: files(x), tests: tests(x), memory: memory(x), numbers: numbers(x), final: final(x), view: preview(x, () => { if (page.isConnected) update(); }) });

  // ---- the options: who talks with whom, the run, the agents, and the messages in numbers ----

  const watched = monitor(x, threads), told = report(x, (k) => { box.close(); open(k); }), part = (icon, title, side) => el('header', {}, sign(icon, 17), el('h3', {}, title), side);
  const sheets = {
    links: ['Agent connections', el('div', {}, part('links', 'Agent connections', $.active), el('p', { className: 'soft' }, 'Choose which agents can share messages in this task. An arrow points to who got the last one.'), el('div', { className: 'map' }, $.draw.node), $.pairs, $.error3, el('p', { className: 'soft after' }, 'When a switch is off, the two do not write to each other, ask each other or call each other for help. Reviews, reported mistakes, shared interfaces, decisions of the team, and answers to earlier questions still go through.')), linksPage],
    run: ['Run controls', el('div', {}, el('div', { className: 'halves' },
      el('section', {}, part('clock', 'Run status'), el('div', { className: 'run-card' }, el('p', { className: 'ends' }, $.state, $.clock), el('p', { className: 'ends' }, el('strong', {}, 'Turns used'), $.used), $.gauge, $.fresh, $.controls), $.error2),
      el('section', {}, part('layers', 'Stages'), $.stages)), el('section', { className: 'ruled' }, part('parts', 'Project parts'), $.tasks, $.noTasks, $.rule)), runPage],
    agents: ['Activity', el('div', {}, $.panels, told.node), () => { for (const p of panels) p.update(); told.update(); }],
    monitor: ['Thread monitor', watched.node, watched.update],
  };
  const sheet = el('div', { className: 'sheet-body', id: 'sheet', role: 'tabpanel', tabIndex: 0 }), under = el('p');
  const heads = Object.entries(sheets).map(([k, [title]]) => el('button', { type: 'button', role: 'tab', id: `sheet-${k}`, 'aria-controls': 'sheet', onclick: () => turn(k), onkeydown: (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], all = Object.keys(sheets);
    if (step) { const to = all[(all.indexOf(k) + step + all.length) % all.length]; turn(to); heads[all.indexOf(to)].focus(); }
  } }, title));
  const box = el('dialog', { className: 'sheet-box task-options', 'aria-labelledby': 'options-title' },
    el('div', { className: 'box-head dark' }, el('div', {}, el('h2', { id: 'options-title' }, 'Task options'), under), el('button', { className: 'btn icon', type: 'button', 'aria-label': 'Close', onclick: () => box.close() }, sign('close', 18))),
    el('div', { className: 'sheet-tabs', role: 'tablist', 'aria-label': 'Options' }, heads), sheet);
  function turn(k) {
    page2 = k;
    heads.forEach((h, i) => { const on = Object.keys(sheets)[i] === k; h.setAttribute('aria-selected', String(on)); h.tabIndex = on ? 0 : -1; });
    sheet.setAttribute('aria-labelledby', `sheet-${k}`);
    sheet.replaceChildren(sheets[k][1]);
    sheet.scrollTop = 0;
    sheets[k][2]();
    tick();
  }
  function options(k) { set(under, about.title); if (!box.open) box.showModal(); turn(k); }

  const page = el('main', { className: 'space' },
    el('div', { className: 'bar-top' }, el('a', { className: 'btn', href: '#' }, sign('back', 17), 'Back to Home'), $.badge),
    el('section', { className: 'masthead' }, el('div', {}, el('p', { className: 'eyebrow' }, $.way, el('span', { 'aria-hidden': 'true' }, ' / '), $.live), $.title, $.request), el('button', { className: 'btn', type: 'button', 'aria-haspopup': 'dialog', onclick: () => options('links') }, sign('options', 17), 'Options')),
    el('div', { className: 'shelf' }, $.tabs), $.cut, $.notice, $.error, $.pane, $.speak, box);
  let panels = [];

  // Many events can arrive at once. The page is drawn once for all of them.
  function update() { if (!soon) soon = requestAnimationFrame(draw); }
  function draw() {
    soon = 0;
    if (over || !s.run) return;
    top();
    if (box.open) sheets[page2][2]();
    // The work goes on again, so the report of the end is no longer true.
    if (tab === 'final' && working()) open('talk');
    tabs();
    parts[tab].update({});
    speakAs();
    tick();
  }
  function tick() {
    const { run } = s;
    if (!run) return;
    for (const n of [$.state, $.stateTop]) set(n, working() ? RUN[run.state] : `${{ verified: 'Verified, finished', finished: 'Not fully verified, finished' }[run.proof] || RUN[run.state]} after`);
    $.state.className = $.live.className;
    for (const n of [$.clock, $.clockTop]) set(n, clock((run.ended || Date.now()) - run.started));
    const { turns, tokens } = run.budget || {};
    set($.used, turns ? `${run.turns} / ${turns}` : `${run.turns}`);
    set($.fresh, tokens ? `${much(run.fresh)} of ${much(tokens)} tokens` : run.fresh ? `${much(run.fresh)} tokens` : '');
    document.title = `${working() ? `${RUN[run.state]}: ` : ''}${about.title} - simul ai`;
  }
  const beat = setInterval(() => { if (working() && !document.hidden) { tick(); if (box.open && page2 === 'agents') for (const p of panels) p.update(); parts[tab].beat?.(); } }, 1000);

  // When each phase of this run began.
  function stage(e) { if (e.type === 'run') stages = []; else if (e.type === 'phase') stages.push({ id: e.name, at: e.at }); }
  function tell(e, state) { const y = entry(e, state); if (y) story.push({ ...y, run: state.runs }); }
  function event(e) {
    if (e.type === 'hello') {
      const { feed, doings: d, state, ...rest } = e, then = empty(), first = !page.isConnected, whom = $.to.value;
      about = rest;
      story = [];
      live = {};
      stages = [];
      for (const f of feed) { reduce(then, f); stage(f); tell(f, then); }
      s = state;
      doings = [...d, ...feed.filter((f) => f.type === 'message' && f.n >= (d[0]?.n || 0))].sort((a, b) => a.n - b.n);
      const ids = Object.keys(s.agents);
      panels = ids.map(panel);
      fill($.panels, panels.map((p) => p.node));
      fill($.to, el('option', { value: 'all' }, 'The whole team'), ids.map((a) => el('option', { value: a }, nameOf(s, a))));
      if (whom === 'all' || ids.includes(whom)) $.to.value = whom;
      filters.shown = '';
      if (first) { fill(app, page); $.pane.replaceChildren(parts.talk.node); }
      for (const p of Object.values(parts)) p.stale = true;
      parts.view.look();
      draw();
      // After a lost connection everything comes again, and the reader stays where they were.
      if (first) $.pane.scrollTop = $.pane.scrollHeight;
      ready.ok();
      return;
    }
    if (e.type === 'text') { const k = `${e.agent} ${e.seat}`; live[k] = (live[k] || '') + e.text; if (box.open) $.draw.pulse(e.agent); update(); return; }
    if (!e.n) return;
    reduce(s, e);
    stage(e);
    if (/^(say|turn-end)$/.test(e.type)) delete live[`${e.agent} ${e.seat}`];
    if (DOING.test(e.type)) { doings.push(e); if (doings.length > 1500) doings.splice(0, 500); }
    tell(e, s);
    if (box.open && page2 === 'links') $.draw.happen(e, s);
    for (const p of Object.values(parts)) if (p.wants?.test(e.type)) p.stale = true;
    if (/^(delivered|undone)$/.test(e.type)) parts.view.look();
    update();
  }

  const end = follow(`team/${id}/live`, { event, link: (on) => { $.cut.hidden = on; }, error: (e) => { ready.no(e); if (page.isConnected) fail(e.message); } });
  api('setup').then((r) => { testing = r.testing; update(); }, () => {});
  const leave = () => { over = true; end(); clearInterval(beat); cancelAnimationFrame(soon); for (const p of Object.values(parts)) p.leave?.(); };
  await first.catch((e) => { leave(); throw e; });
  return leave;
}

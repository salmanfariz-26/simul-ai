// The classroom: AIs that are reached with API keys. Its own start page, and the room in which they work.
import { api, el, follow } from './ui.js';

const COLORS = [['#854923', '#e3b08d'], ['#74505e', '#d9b1c0'], ['#3c5862', '#a9c3cd'], ['#574a78', '#c3b8e0'], ['#75551a', '#d8b490'], ['#4c5c33', '#b9c298']];
const STAGES = [['ideas', 'Ideas'], ['plan', 'Plan'], ['parts', 'Debate and build'], ['check', 'Check'], ['fix', 'Fix'], ['finish', 'Finish']];
const BUSY = { debate: 'Being debated', building: 'Being built', testing: 'Being tested', review: 'Being checked', fixing: 'Being fixed' };
const ENDED = { verified: 'Finished', failed: 'Did not pass', blocked: 'Not started', done: 'Done' };
const LEVEL_NOTES = {
  auto: 'The first AI looks at how big the job is and picks one of the other three.',
  fast: 'For one clear change. One AI plans and builds, another one tests and checks.',
  balanced: 'For most projects. Two AIs debate each part, the best idea is built, and another AI checks it.',
  deep: 'For difficult projects, and it uses the most calls. Everybody debates every part, close calls are built twice, and everybody reads the result.',
};
const DOING = {
  size: 'Looking at how big the job is', ideas: 'Thinking up an approach', plan: 'Writing the plan', 'plan-review': 'Checking the plan', 'final-plan': 'Improving the plan', 'fix-plan': 'Correcting the plan',
  propose: 'Debating', rate: 'Weighing ideas for', work: 'Building', tests: 'Writing tests for', 'whole-tests': 'Writing tests for the whole project', review: 'Checking', fix: 'Fixing', settle: 'Settling a disputed test',
  'final-check': 'Reading the whole project', finish: 'Writing the summary', run: 'Running tests for',
};
const TAGS = { size: 'about how big the job is', idea: 'own idea for the project', propose: 'idea for this part', rate: 'compares the ideas', tests: 'wrote tests', 'whole-tests': 'wrote tests for the whole project', work: 'built it', fix: 'fixed it', settle: 'about a disputed test' };

let app, setup, seats, stream;
const liveModels = {};
const draft = { request: '', folder: '', maxCalls: 150, mode: 'auto' };

// Shows the start page of the classroom, or one of its rooms. Gives back how to leave it.
export async function classroom(place, id) {
  app = place;
  setup = await api('classroom');
  if (id) room(id); else startPage();
  return () => { stream?.(); stream = null; };
}
const again = () => dispatchEvent(new HashChangeEvent('hashchange'));

const provider = (id) => setup.providers.find((p) => p.id === id);
const colors = (i) => ({ '--seat': COLORS[i % COLORS.length][0], '--chalk-seat': COLORS[i % COLORS.length][1] });

// ---- choosing who is in the class (used on the start screen and for follow-up work) ----

function firstSeats() {
  try {
    const old = JSON.parse(localStorage.getItem('seats')).filter((s) => provider(s.provider));
    if (old.length) return old;
  } catch {}
  const ready = setup.providers.filter((p) => p.key);
  return (ready.length ? ready : [provider('claude'), provider('openai')]).map((p) => ({ provider: p.id, model: p.model }));
}

async function loadModels(id, key) {
  const r = await api('key', { provider: id, key });
  liveModels[id] = r.models;
  provider(id).key = r.key;
  for (const s of seats) if (s.provider === id && !r.models.includes(s.model)) s.model = r.models.find((m) => provider(id).models.includes(m)) || r.models[0];
}

function people(redraw) {
  const box = el('ul', { className: 'people' });
  seats.forEach((s, i) => {
    const p = provider(s.provider);
    const note = el('p', { className: 'error small', role: 'alert' });
    const models = [...new Set([s.model, ...(liveModels[p.id] || p.models)])].filter(Boolean);
    const row = el('div', { className: 'row' });
    if (p.needsKey && !p.key) {
      // A local model has an address in the place of a key, and that is no secret.
      const input = p.address ? el('input', { className: 'field', value: p.address, autocomplete: 'off', spellcheck: false, 'aria-label': `Address of the ${p.label.toLowerCase()}` })
        : el('input', { className: 'field', type: 'password', placeholder: `Paste your ${p.label} API key`, autocomplete: 'off', 'aria-label': `${p.label} API key` });
      const save = el('button', { className: 'btn' }, p.address ? 'Connect' : 'Save key');
      const form = el('form', { className: 'row', onsubmit: async (e) => {
        e.preventDefault();
        if (!input.value.trim()) { note.textContent = p.address ? 'Say where it runs first.' : 'Paste a key first.'; return; }
        save.disabled = true; note.textContent = '';
        try { await loadModels(p.id, input.value); redraw(); } catch (err) { note.textContent = err.message; save.disabled = false; }
      } }, input, save);
      row.append(form, el('a', { href: p.keyUrl, target: '_blank', rel: 'noreferrer', className: 'small' }, p.address ? 'Get Ollama' : 'Get a key'));
    } else {
      row.append(el('select', { className: 'field', 'aria-label': `Model for ${p.label}`, onchange: (e) => { s.model = e.target.value; } },
        models.map((m) => el('option', { value: m, selected: m === s.model }, m))));
      if (p.needsKey) {
        row.append(el('span', { className: 'soft small' }, p.address ? `at ${p.key}` : `Key ${p.key}`));
        if (!p.fromEnv) row.append(el('button', { className: 'link small', onclick: async () => { await api('key', { provider: p.id, remove: true }); setup = await api('classroom'); redraw(); } }, p.address ? 'Change' : 'Remove key'));
      }
      if (!liveModels[p.id]) {
        liveModels[p.id] = p.models;
        loadModels(p.id).then(redraw, (err) => { note.textContent = err.message; });
      }
    }
    box.append(el('li', { className: 'person', style: colors(i) },
      el('div', {}, el('strong', {}, p.label), ' ', el('span', { className: 'soft small' }, p.sub)),
      el('button', { className: 'link small', 'aria-label': `Remove ${p.label}`, onclick: () => { seats.splice(i, 1); redraw(); } }, 'Remove'),
      row, note));
  });
  const adds = el('div', { className: 'adds' }, seats.length < 6 && setup.providers.map((p) =>
    el('button', { className: 'btn', onclick: () => { seats.push({ provider: p.id, model: p.model }); redraw(); } }, p.id === 'claude-plan' ? 'Add Claude subscription' : p.address ? 'Add a local model' : `Add ${p.label}`)));
  return el('div', {}, box, adds);
}

function redrawable() {
  const holder = el('div');
  const draw = () => { if (holder.childElementCount && !holder.isConnected) return; holder.replaceChildren(people(draw)); };
  draw();
  return holder;
}

async function begin(extra) {
  localStorage.setItem('seats', JSON.stringify(seats));
  const { id } = await api('start', { seats, maxCalls: draft.maxCalls, mode: draft.mode, ...extra });
  if (location.hash.slice(1) === id) again(); else location.hash = id;
}

const starter = (error, extra) => async (e) => {
  const b = e.currentTarget;
  b.disabled = true; error.textContent = '';
  try { await begin(extra()); } catch (err) { error.textContent = err.message; b.disabled = false; }
};

const limitField = () => el('label', { className: 'small' }, 'Stop after ',
  el('input', { className: 'field limit', type: 'number', min: 10, max: 500, value: draft.maxCalls, onchange: (e) => { draft.maxCalls = e.target.value; } }), ' AI calls');

function levelField() {
  const note = el('p', { className: 'soft small', 'aria-live': 'polite' }, LEVEL_NOTES[draft.mode]);
  return el('fieldset', { className: 'levels' }, el('legend', {}, 'How much teamwork'),
    el('div', {}, Object.entries(setup.levels).map(([k, name]) => el('label', {},
      el('input', { type: 'radio', name: 'mode', checked: draft.mode === k, onchange: () => { draft.mode = k; note.textContent = LEVEL_NOTES[k]; } }), ` ${name}`))), note);
}

function testingNote() {
  const t = setup.testing;
  const text = t.code && t.page ? 'The class runs and tests the code on this computer, in a sealed-off temporary copy without network access. Web pages are tested in a separate, empty Chrome window you do not see.'
    : t.page ? `Web pages are tested in a separate, empty Chrome window you do not see. Other code is only read, not run, because ${t.why}.`
      : t.code ? 'The class runs and tests code in a sealed-off temporary copy. Web pages are only read, because Chrome was not found.'
        : `The class can only read the code here, not run it, because ${t.why} and Chrome was not found. Expect more mistakes.`;
  return el('p', { className: 'soft small', title: t.detail || '' }, text);
}

// What each AI has really achieved on this person's projects.
function recordTable() {
  const { kinds, rows } = setup.record;
  if (!rows.length) return null;
  const used = Object.keys(kinds).filter((k) => rows.some((r) => r.kinds[k]));
  return el('div', {}, el('h2', {}, 'Who is good at what'),
    el('p', { className: 'soft' }, 'From your own projects: parts that passed their tests and check at the first try. The class uses this once an AI has three results for that kind of work.'),
    el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Model'), used.map((k) => el('th', { scope: 'col' }, kinds[k])))),
      el('tbody', {}, rows.map((r) => el('tr', {}, el('th', { scope: 'row' }, r.who), used.map((k) => el('td', {}, r.kinds[k]?.parts ? `${r.kinds[k].first} of ${r.kinds[k].parts}` : ''))))))));
}

function startPage() {
  document.title = 'Classroom | simul ai';
  seats ||= firstSeats();
  const error = el('p', { className: 'error', role: 'alert' });
  app.replaceChildren(el('main', { className: 'start' },
    el('section', { className: 'board' },
      el('p', { className: 'brand' }, el('a', { href: '#' }, 'simul ai')),
      el('h1', {}, 'What should the class build?'),
      el('textarea', { 'aria-label': 'Your project', value: draft.request, placeholder: 'Describe your project. Say who it is for and what it must do.', oninput: (e) => { draft.request = e.target.value; } }),
      el('details', { open: !!draft.folder }, el('summary', {}, 'Continue a project you already have'),
        el('input', { className: 'field', 'aria-label': 'Folder path', placeholder: '/Users/you/my-project', value: draft.folder, oninput: (e) => { draft.folder = e.target.value; } }),
        el('p', { className: 'soft small' }, 'The class works on a copy, so your folder is not changed. Hidden files such as .env are left out.')),
      el('p', { className: 'soft' }, 'The AIs plan it together and debate every part. The one with the best idea builds it while the others move on to the next debate. Then they test the result. You can watch, or come back when it is done.')),
    el('section', { className: 'side' },
      el('div', {}, el('h2', {}, 'Who is in the class'),
        el('p', { className: 'soft' }, 'Different AIs catch each other\'s mistakes, so two different ones, such as Claude and ChatGPT, usually do better than the same one twice.'), redrawable()),
      el('div', {}, levelField(),
        el('div', { className: 'go' }, el('button', { className: 'btn main', onclick: starter(error, () => ({ request: draft.request, folder: draft.folder })) }, 'Start the class'), limitField()),
        error, testingNote(),
        el('p', { className: 'soft small' }, 'Each call is billed by the AI service to your key. Keys stay in a private file on this computer and go only to the service they belong to. A local model costs nothing, and what it reads stays in your own network.')),
      el('div', {}, el('h2', {}, 'Try it without a key'),
        el('p', { className: 'soft' }, 'A practice run plays a fixed script with three pretend AIs. It costs nothing and shows how the class works.'),
        el('p', {}, el('button', { className: 'btn', onclick: starter(error, () => ({ practice: true })) }, 'Start a practice run'))),
      recordTable(),
      el('p', { className: 'soft small' }, el('a', { href: '#' }, 'Back to your team and your projects')))));
}

// ---- the classroom ----

function room(id) {
  let info = { seats: {}, order: [], parts: [], files: new Map(), stage: '', status: '', level: '', why: '', calls: 0, tokens: 0, cached: 0, practice: false };
  let only = 0, tab = 'talk', openFile = '', title = '';
  const live = {};

  const h1 = el('h1');
  const stages = el('div', { className: 'stages' });
  const level = el('p', { className: 'soft small' });
  const tasks = el('div', { className: 'tasks' });
  const totals = el('div', { className: 'totals soft small' });
  const desks = el('div', { className: 'desks' });
  const tabs = el('div', { className: 'tabs', role: 'tablist' });
  const talk = el('div', { className: 'talk', 'aria-live': 'polite' });
  const liveBox = el('div', { style: { display: 'contents' }, 'aria-live': 'off' });
  const pane = el('div', { className: 'pane', tabIndex: 0 });
  const speak = el('div');
  const boardTop = el('div', { className: 'top' }, el('button', { className: 'link', onclick: () => { location.hash = ''; } }, 'All projects'));
  const stopBtn = el('button', { className: 'link', onclick: () => { stopBtn.disabled = true; api(`stop/${id}`, {}).catch(() => {}); } }, 'Stop the class');
  boardTop.append(stopBtn);
  const chip = el('p', { className: 'chip small', hidden: true }, '', el('button', { className: 'link', onclick: () => { only = 0; filter(); drawBoard(); } }, 'Show everything'));
  talk.append(liveBox);
  app.replaceChildren(el('main', { className: 'room' },
    el('section', { className: 'board' }, boardTop, h1, stages, level, tasks, totals),
    el('section', { className: 'floor' }, desks, tabs, pane, speak)));

  const seatOf = (sid) => info.seats[sid];

  function drawBoard() {
    const running = info.status === 'running';
    stopBtn.hidden = !running;
    const at = STAGES.findIndex(([k]) => k === info.stage);
    const all = info.status === 'done';
    const debates = info.level !== 'fast' && info.order.length > 1;
    stages.replaceChildren(...STAGES.filter(([k]) => (k !== 'fix' || info.fixed) && (k !== 'ideas' || debates)).map(([k, name]) => {
      const i = STAGES.findIndex(([x]) => x === k);
      return el('span', { className: k === info.stage && running ? 'now' : i < at || all ? 'past-stage' : '', 'aria-current': k === info.stage && running ? 'step' : null }, name);
    }));
    level.hidden = !info.level;
    level.textContent = `Teamwork: ${setup.levels[info.level] || info.level}${info.why ? `. ${info.why}` : ''}`;
    tasks.replaceChildren(...(info.parts.length ? info.parts.map((p) => {
      const b = seatOf(p.builder), r = seatOf(p.rival);
      const busy = running && BUSY[p.status], ended = ENDED[p.status];
      const status = ended || (!running ? 'Not finished' : p.status === 'building' && r ? 'Being built twice' : busy || (p.status === 'built' ? 'Built' : b ? 'Up next' : 'Waiting'));
      const t = p.tests;
      return el('button', { className: `task ${busy ? 'busy' : ''} ${['failed', 'blocked'].includes(p.status) ? 'bad' : ''}`, 'aria-pressed': String(only === p.id), title: only === p.id ? 'Show the whole discussion' : 'Show only this part of the discussion', onclick: () => { only = only === p.id ? 0 : p.id; filter(); drawBoard(); show('talk'); } },
        el('span', { className: 'name' }, p.title), el('span', { className: 'st' }, status),
        b && el('span', { className: 'line' }, el('b', { style: b.style }, b.name), r ? [' and ', el('b', { style: r.style }, r.name)] : '', p.why ? `, ${p.why}` : ''),
        el('span', { className: 'line' }, p.files.join(', '), t && t.passed + t.failed > 0 ? `. ${t.passed} of ${t.passed + t.failed} tests pass` : ''));
    }) : [el('p', { className: 'soft' }, running ? 'The parts appear here once the class has a plan.' : 'There is no plan.')]));
    totals.textContent = info.practice ? 'Practice run. Scripted, no AI is used.'
      : `${info.calls} AI calls, ${info.tokens.toLocaleString()} tokens${info.cached ? `, ${info.cached.toLocaleString()} of them repeated text that costs less` : ''}`;
  }

  const turnsOf = (sid) => Object.values(live).filter((l) => l.seat === sid);
  function doing(l) {
    if (l.waiting) return l.waiting;
    if (l.file && (l.step === 'work' || l.step === 'fix')) return `Writing ${l.file}`;
    return (DOING[l.step] || 'Thinking') + (l.label && !/project|plan|test$|summary/.test(DOING[l.step] || '') ? ` ${l.label}` : '');
  }

  function drawDesks() {
    const tests = turnsOf('room');
    desks.replaceChildren(...info.order.map((sid) => {
      const s = seatOf(sid), now = s.away ? [] : turnsOf(sid);
      const lines = s.away ? [`Left: ${s.away}`] : now.length ? [...new Set(now.map(doing))] : [info.status === 'running' ? 'Listening' : s.model];
      return el('div', { className: `desk ${now.length ? 'on' : ''} ${s.away ? 'away' : ''}`, style: s.style, title: s.model }, el('strong', {}, s.name), lines.map((x) => el('p', {}, x)));
    }), ...(tests.length ? [el('div', { className: 'desk on' }, el('strong', {}, 'Tests'), tests.map((l) => el('p', {}, doing(l))))] : []));
  }

  function filter() {
    for (const n of talk.children) if (n !== liveBox) n.hidden = !!only && n.dataset.part !== String(only);
    drawLive();
    chip.hidden = !only;
    chip.firstChild.textContent = `Showing only "${info.parts.find((p) => p.id === only)?.title}". `;
  }

  function message(e) {
    const s = seatOf(e.from);
    const who = s?.name || (e.from === 'you' ? 'You' : 'Classroom');
    const state = e.state || (e.ok ? 'approved' : 'changes');
    const good = (texts) => el('span', { className: `small ${state === 'approved' ? 'ok' : 'no'}` }, texts[state]);
    const maker = seatOf(e.to)?.name;
    const tag = e.kind === 'review' ? good({ approved: `approves ${maker}'s work`, changes: `asks ${maker} for changes`, failed: `could not check ${maker}'s work` })
      : e.kind === 'final-review' ? good({ approved: 'found no problems', changes: 'found problems', failed: 'could not check it' })
        : e.kind === 'plan-review' ? good({ approved: 'agrees with the plan', changes: 'wants to change the plan' })
          : TAGS[e.kind] && el('span', { className: 'soft small' }, e.kind === 'fix' && !e.files?.length ? 'changed nothing' : TAGS[e.kind]);
    const part = e.part && info.parts.find((p) => p.id === e.part);
    const files = e.kind !== 'finish' && e.files?.length ? el('div', { className: 'extra small' }, e.files.map((f) => el('button', { className: 'link', onclick: () => { openFile = f; show('files'); } }, f))) : null;
    const scores = e.scores && el('div', { className: 'extra small' }, Object.entries(e.scores).map(([id, n]) => el('span', {}, `${seatOf(id)?.name} ${n}`)));
    const t = e.tests, count = (list) => `${list.length} known problem${list.length > 1 ? 's' : ''}`;
    const result = t && el('p', { className: 'result' }, el('strong', {}, t.passed + t.failed ? `${t.passed} of ${t.passed + t.failed} tests pass. ` : 'Nothing was tested. '),
      t.pages.length ? `${t.pages.join(', ')} opened without errors. ` : '', t.skipped.length ? `Not tested: ${t.skipped.join('; ')}. ` : t.off ? `Not tested: ${t.off}. ` : '',
      e.open.length ? `${count(e.open)} left.` : 'No known problems left.', e.old?.length ? ` ${count(e.old)} from before this class ${e.old.length > 1 ? 'were' : 'was'} left alone.` : '');
    const left = e.open?.length || e.old?.length ? el('details', { className: 'small' }, el('summary', {}, 'Show the known problems'), el('pre', {}, [...e.open, ...(e.old || []).map((x) => `From before this class: ${x}`)].join('\n\n'))) : null;
    const n = el('article', { className: `msg ${e.from === 'you' ? 'you' : ''} ${['problem', 'note', 'finish', 'decision', 'test'].includes(e.kind) ? e.kind : ''} ${e.open?.length ? 'open' : ''}`, style: s?.style },
      el('div', { className: 'who' }, el('strong', {}, who), tag, part && el('span', { className: 'part small' }, part.title)), el('div', { className: 'body' }, e.text), scores, files, result, left,
      e.detail && el('details', { className: 'small' }, el('summary', {}, 'Show what went wrong'), el('pre', {}, e.detail)));
    if (e.part) n.dataset.part = e.part;
    n.hidden = !!only && e.part !== only;
    return n;
  }

  const nearEnd = () => pane.scrollHeight - pane.scrollTop - pane.clientHeight < 140;
  // Follows new messages until the reader scrolls up, and again once they scroll back down.
  let following = true;
  const leave = () => { if (pane.scrollHeight > pane.clientHeight) following = false; };
  pane.addEventListener('wheel', (e) => { if (e.deltaY < 0) leave(); }, { passive: true });
  pane.addEventListener('touchmove', leave, { passive: true });
  pane.addEventListener('pointerdown', (e) => { if (e.target === pane) leave(); });
  pane.addEventListener('keydown', (e) => { if (['PageUp', 'ArrowUp', 'Home'].includes(e.key)) leave(); });
  pane.addEventListener('scroll', () => { if (tab === 'talk' && nearEnd()) following = true; });
  const toEnd = () => { if (tab === 'talk') pane.scrollTop = pane.scrollHeight; };

  function drawLive() {
    liveBox.replaceChildren(...Object.values(live).filter((l) => l.text && seatOf(l.seat) && !seatOf(l.seat).away && (!only || l.part === only)).map((l) => {
      const s = seatOf(l.seat);
      const text = l.text.replace(/```(?:json)?[\s\S]*$/, '').replace(/^\W*(VERDICT|PLAN|SIZE|NEED):.*\n?/i, '').trim();
      return text && el('article', { className: 'msg live', style: s.style }, el('div', { className: 'who' }, el('strong', {}, s.name), l.part && el('span', { className: 'part small' }, l.label)), el('div', { className: 'body' }, text));
    }).filter(Boolean));
  }

  function apply(e) {
    if (e.type === 'seats') {
      info.order = e.seats.map((s) => s.id);
      info.practice = e.seats.every((s) => s.provider === 'practice');
      e.seats.forEach((s, i) => { info.seats[s.id] = { ...s, style: colors(i) }; });
    } else if (e.type === 'status') {
      info.status = e.status;
      if (e.status === 'running') { Object.assign(info, { parts: [], calls: 0, tokens: 0, cached: 0, fixed: false, stage: '', level: '', why: '' }); } else for (const k in live) delete live[k];
    } else if (e.type === 'phase') { info.stage = e.name; if (e.name === 'fix') info.fixed = true; }
    else if (e.type === 'level') Object.assign(info, { level: e.level, why: e.why });
    else if (e.type === 'plan') info.parts = (e.parts || []).map((p) => ({ ...p }));
    else if (e.type === 'part') { const p = info.parts.find((x) => x.id === e.id); if (p) Object.assign(p, { builder: undefined, rival: undefined }, e); }
    else if (e.type === 'usage') { info.calls = e.calls; info.tokens += e.input + e.output; info.cached += e.cached || 0; }
    else if (e.type === 'away') info.seats[e.seat].away = e.reason;
    else if (e.type === 'file') info.files.set(e.path, e);
    else if (e.type === 'msg') talk.insertBefore(message(e), liveBox);
    else if (e.type === 'live') { if (e.idle) delete live[e.turn]; else live[e.turn] = e; }
  }

  function drawTabs() {
    const list = [['talk', 'Discussion'], ['files', info.files.size ? `Files (${info.files.size})` : 'Files'], ['view', 'Preview']];
    tabs.replaceChildren(...list.map(([k, n]) => el('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: () => show(k) }, n)));
  }

  async function show(k) {
    tab = k;
    drawTabs();
    if (k === 'talk') { pane.replaceChildren(chip, talk); following = true; toEnd(); }
    if (k === 'files') await showFiles();
    if (k === 'view') {
      const { view: src } = await api(`files/${id}`);
      if (!src) { pane.replaceChildren(el('p', { className: 'empty' }, 'There is no web page to show. If the project is a different kind of program, its README says how to run it.')); return; }
      const frame = el('iframe', { title: 'Project preview', src });
      pane.replaceChildren(el('div', { className: 'view' }, el('div', { className: 'bar small' },
        el('button', { className: 'link', onclick: () => { frame.src = src; } }, 'Reload'),
        el('a', { href: src, target: '_blank', rel: 'noreferrer' }, 'Open in a new tab')), frame));
    }
  }

  async function showFiles() {
    const { files, dir } = await api(`files/${id}`);
    if (tab !== 'files') return;
    if (!files.length) { pane.replaceChildren(el('p', { className: 'empty' }, 'No files yet. They appear here as the class saves them.')); return; }
    if (!files.some((f) => f.path === openFile)) openFile = files[0].path;
    const code = el('pre', { tabIndex: 0 });
    const nav = el('nav', { 'aria-label': 'Project files' });
    const pick = async (p) => {
      openFile = p;
      nav.querySelectorAll('button[data-p]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.p === p)));
      code.textContent = await api(`file/${id}?path=${encodeURIComponent(p)}`).then((r) => r.text, (err) => err.message);
    };
    nav.append(...files.map((f) => el('button', { 'data-p': f.path, onclick: () => pick(f.path) }, f.path)),
      el('button', { onclick: () => api(`open/${id}`, {}), title: dir }, el('u', {}, 'Open the folder')));
    pane.replaceChildren(el('div', { className: 'files' }, nav, code));
    pick(openFile);
  }

  let speakMode;
  function drawSpeak() {
    const mode = info.status === 'running' ? 'run' : 'rest';
    if (mode === speakMode) return;
    speakMode = mode;
    const error = el('p', { className: 'error small', role: 'alert' });
    const input = el('input', { className: 'field', 'aria-label': 'Message', placeholder: mode === 'run' ? 'Say something to the class (optional)' : 'Ask the class for a change to this project' });
    if (mode === 'run') {
      speak.replaceChildren(info.practice ? '' : el('form', { className: 'speak', onsubmit: async (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        try { await api(`say/${id}`, { text: input.value }); input.value = ''; error.textContent = ''; } catch (err) { error.textContent = err.message; }
      } }, input, el('button', { className: 'btn' }, 'Send'), error));
      return;
    }
    if (info.practice) {
      speak.replaceChildren(el('div', { className: 'speak' }, el('span', { className: 'soft' }, 'This was a practice run.'), el('button', { className: 'btn', onclick: () => { location.hash = ''; } }, 'Start your own project')));
      return;
    }
    seats ||= firstSeats();
    speak.replaceChildren(el('div', { className: 'speak' }, input,
      el('button', { className: 'btn', onclick: starter(error, () => ({ id, request: input.value })) }, 'Start again with this'),
      el('details', { className: 'small' }, el('summary', {}, 'Who is in the class'), redrawable(), levelField()), error));
  }

  let queued = false;
  function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      drawBoard(); drawDesks(); drawLive(); drawTabs(); drawSpeak();
      if (following) toEnd();
    });
  }

  stream = follow(`room/${id}`, { event: (e, stop) => {
    if (e.type === 'hello') {
      info = { ...info, seats: {}, order: [], parts: [], files: new Map() };
      talk.replaceChildren(liveBox);
      title = e.title;
      h1.textContent = title;
      document.title = `${title} | simul ai`;
      e.history.forEach(apply);
      if (!e.running) {
        if (info.status === 'running') info.status = 'stopped';
        stop();
      }
      show(tab).then(toEnd);
      drawBoard(); drawDesks(); drawLive(); drawTabs(); drawSpeak();
      return;
    }
    apply(e);
    if (e.type === 'file' && tab === 'files') showFiles();
    if (e.type === 'status' && e.status !== 'running') stop();
    redraw();
  }, link: (on) => { if (!on) totals.textContent = 'Lost the connection to simul ai. Is it still running?'; }, error: (e) => { app.replaceChildren(el('p', { className: 'empty error' }, e.message)); } });
}

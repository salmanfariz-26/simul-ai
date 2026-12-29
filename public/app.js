// The first page: say what you want, see who is here to do it, and start. It also decides which page is shown.
import { BUDGET } from './budget.mjs';
import { classroom } from './classroom.js';
import { computers } from './computers.js';
import { models, needs } from './models.js';
import { abilities, achieved, answeredBy, awayWord, count, names, short } from './story.js';
import { workspace } from './team.js';
import { api, clock, copy, day, el, fill, follow, keep, limit, mark, pick, set, sign, span, tint } from './ui.js';

const app = document.getElementById('app');
const TITLES = [['antigravity', 'Antigravity'], ['claude-code', 'Claude Code'], ['codex', 'Codex']];
const KINDS = { frontend: 'Pages and screens', design: 'Design', backend: 'Server and logic', data: 'Data and storage', tests: 'Tests', docs: 'Documentation', setup: 'Setup' };
const DEPTHS = { auto: 'As much as the work needs', fast: 'Little: fewer discussions, one reviewer', deep: 'A lot: more discussions, two reviewers' };
const KEEP = [[0, 'nothing'], [10, '10%'], [20, '20%'], [30, '30%'], [50, 'half']];
const END = { running: 'Working', paused: 'Paused', done: 'Finished', incomplete: 'Not finished', stopped: 'Stopped', failed: 'Did not work' };
const BUDGET_WORK = { planning: 'planning', building: 'building', talking: 'questions and answers', reviewing: 'reviews', joining: 'bringing together', final: 'the last check' };
const STEP = { look: 'add up whether the rest fits', save: 'leave out optional discussions', needed: 'do only what is needed', end: 'save everything and come to an end' };
const draft = { title: '', request: '', folder: '', mode: 'auto', to: '', turns: 150, tokens: '', shares: { ...BUDGET.shares }, steps: { ...BUDGET.steps }, reserve: 0, depth: 'auto', roles: {}, reviewers: [], strict: false, strictModels: false };
let leave = () => {}, visit = 0;

addEventListener('hashchange', route);
route();

async function route() {
  leave();
  leave = () => {};
  const mine = ++visit, way = decodeURIComponent(location.hash.slice(1)), [, id] = way.match(/^team\/(.+)$/) || [];
  try {
    const out = id ? await workspace(app, id) : way === 'classroom' ? await classroom(app) : way ? await classroom(app, way) : await startPage();
    if (mine === visit) leave = out || leave; else out?.();
  } catch (e) { if (mine === visit) trouble(e); }
}

function trouble(e) {
  const box = (title, ...kids) => fill(app, el('main', { className: 'alone board' }, el('p', { className: 'brand' }, 'simul ai'), el('h1', {}, title), kids));
  if (e.status === 401) return box('Open simul ai from its own window', el('p', {}, 'The Terminal window in which simul ai runs shows its whole address. It ends with a private code, so that no other website and no other program can give orders to your team.'), el('p', { className: 'soft' }, 'Open that address once in this browser. After that, this page works by itself.'));
  if (e.gone) { const t = setTimeout(route, 2000); leave = () => clearTimeout(t); return box('simul ai is not running', el('p', {}, 'Start it again. This page goes on by itself as soon as it is there.')); }
  return box('This did not work', el('p', {}, e.message), el('p', {}, el('a', { href: '#' }, 'Back to the first page')));
}

const mask = (mail) => mail.replace(/^(.)[^@]*(?=@)/, '$1…');

async function startPage() {
  const setup = await api('setup');
  document.title = 'simul ai';
  let agents = setup.agents, found = [], over = false;
  const others = computers(), cut = el('p', { className: 'error', role: 'alert' });
  const error = el('p', { className: 'error', role: 'alert' }), mates = el('ul', { className: 'mates' }), ready = el('p', { className: 'soft', 'aria-live': 'polite' }), badge = el('p', { className: 'badge' }), tally = el('span', { className: 'tally' }), roles = el('div', { className: 'roles' }), must = el('fieldset', { className: 'must' }), said = new Map(), lives = new Map(), opened = new Set();
  const usable = () => (agents || found).filter((a) => a.state === 'ready' && a.use);

  // ---- the team ----

  const change = async (id, what) => { const { agent } = await api('choose', { id, ...what }); agents = agents?.map((a) => (a.id === id ? agent : a)); };
  // What it finds comes with the news below.
  const look = (id) => api('look', { id });

  // What changes with every turn: how the last contact went, and which model answered. It is written into the card that is
  // there, so that nothing that is open or being typed goes away.
  function live(a) {
    const { health: h, answered: m } = a, n = lives.get(a.id), good = a.state === 'ready', on = good && a.use, bad = on && h && !h.ok;
    if (!n) return;
    n.dot.className = `dot ${bad ? 'wait' : on ? 'on' : good ? '' : 'no'}`;
    set(n.dot, bad ? 'Connected, but the last contact failed' : on ? 'Connected' : good ? 'Ready, but takes no part' : awayWord(a.state));
    set(n.trouble, bad ? `${day(h.at)}: ${h.why || 'It gave no reason.'}` : '');
    set(n.contact, !h ? 'No contact yet since simul ai was opened' : h.ok ? `Went well, ${day(h.at)}` : `Failed, ${day(h.at)}`);
    set(n.answered, m ? `${answeredBy(m)}. ${day(m.at)}` : 'Nothing yet since simul ai was opened');
  }

  function mate(a) {
    if (!said.has(a.id)) said.set(a.id, el('p', { className: 'small say', 'aria-live': 'polite' }));
    const n = { dot: el('p'), trouble: el('p', { className: 'small warned' }), contact: el('dd'), answered: el('dd') };
    lives.set(a.id, n);
    const say = said.get(a.id), wrong = (err) => fill(say, el('span', { className: 'error' }, err.message));
    const again = (f) => async (e) => { const b = e.currentTarget; b.disabled = true; fill(say); try { await f(b); draw(); } catch (err) { wrong(err); } b.disabled = false; };
    const good = a.state === 'ready', on = good && a.use, able = abilities(a.capabilities), btn = (name, f, label) => el('button', { className: 'btn', type: 'button', 'aria-label': `${label || name}: ${a.title}`, onclick: f }, name);
    const about = [a.maker && `made by ${a.maker}`, a.plan && a.pays === 'plan' && `${a.plan[0].toUpperCase()}${a.plan.slice(1)} plan`, a.pays === 'key' && 'paid with an API key', a.version && `version ${a.version}`].filter(Boolean).join(', ');
    const test = (talk) => async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      fill(say, talk ? 'It is thinking about a short answer…' : 'Starting it and checking the lock on its folder…');
      try {
        const r = await api('test', { id: a.id, talk }), bad = r.steps.find((s) => !s.ok);
        fill(say, sign(r.ok ? 'good' : 'bad'), ' ', bad ? el('span', { className: 'error' }, bad.why || 'It did not answer.') : talk ? `“${r.answer}”` : 'It starts, and it is locked into its folder. No question was asked, so nothing was used.', ' ', r.ok && !talk && el('button', { className: 'link', type: 'button', onclick: test(true) }, 'Ask it one short question too'), r.ok && !talk && el('span', { className: 'soft' }, ' (uses a little of your plan)'), r.ok && talk && r.model && el('span', { className: 'soft' }, ` Answered by: ${answeredBy(r.model).replace(/^Not/, 'not')}.`), (r.notes || []).map((x) => el('span', { className: 'soft note' }, x)));
      } catch (err) { wrong(err); }
      b.disabled = false;
    };
    const signin = again(async () => { await api('signin', { id: a.id }); fill(say, 'A window has opened for it. This page notices when you are done there.'); });
    // What is left of the plan is what the fullest of its limits leaves.
    const windows = (a.usage?.windows || []).filter((w) => w.used != null), full = windows.reduce((x, w) => (!x || w.used > x.used ? w : x), null), left = full && Math.max(0, Math.round(100 - full.used));
    const link = a.hint?.match(/https:\/\/\S+$/)?.[0], id = `mate-${a.id}`;
    return el('li', { className: `mate ${on ? '' : 'not'}`, style: tint(a.id) },
      mark(a.id, 0, a.title), el('div', { className: 'who' }, el('h3', { id }, a.title), n.dot),
      good ? (a.use ? btn('Disconnect', again(() => change(a.id, { use: false })), 'Leave it out of new tasks') : btn('Connect', again(() => change(a.id, { use: true })))) : a.command ? btn(a.state === 'old' ? 'Update' : 'Connect', signin) : btn('Look again', again(() => look(a.id))),
      full && el('div', { className: 'left-over', title: `${full.name}${full.until ? `, starts again: ${day(full.until)}` : ''}` }, el('span', { className: 'meter', role: 'meter', 'aria-label': `Left of the plan of ${a.title}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': left }, el('span', { style: { width: `${left}%` } })), el('span', {}, `${left}% remaining`)),
      !good && el('div', { className: 'help small' }, a.hint && el('p', {}, link ? [a.hint.slice(0, -link.length), el('a', { href: link, target: '_blank', rel: 'noreferrer' }, link.replace('https://', ''))] : a.hint),
        a.command && el('p', { className: 'row' }, el('span', { className: 'soft' }, 'Or in a Terminal'), el('code', {}, a.command), copy(a.command), el('button', { className: 'link', type: 'button', onclick: again(() => look(a.id)) }, 'Look again')),
        a.state === 'paid' && el('p', {}, el('button', { className: 'btn slim', type: 'button', onclick: again(() => change(a.id, { paid: true })) }, 'Use it, and pay for every use'))),
      n.trouble, say,
      (good || !a.computer) && el('details', { className: 'small more', open: opened.has(a.id), ontoggle: (e) => { if (e.target.open) opened.add(a.id); else opened.delete(a.id); } }, el('summary', {}, 'Model and details'),
        (about || a.account) && el('p', { className: 'soft' }, about, a.account && [about && ', ', el('span', { title: a.account }, mask(a.account))]),
        (good || able.can) && el('dl', { className: 'facts' }, [
          good && ['Model you chose', [a.model, a.effort && `effort ${a.effort}`].filter(Boolean).join(', ') || 'none, so its own default'], good && ['Model that answered', n.answered], good && ['Last contact', n.contact],
          able.can && ['It can', able.can], able.not && ['It cannot', able.not]].filter(Boolean).map(([k, v]) => el('div', {}, el('dt', {}, k), v.nodeType ? v : el('dd', {}, v)))),
        windows.length > 0 && el('div', {}, el('p', { className: 'soft' }, 'Used of each limit'), el('div', { className: 'limits' }, windows.slice(0, 4).map((w) => limit(w)))),
        good && el('div', { className: 'row' }, models(a, async (which, what) => { try { await change(which, what); draw(); } catch (err) { wrong(err); } }, wrong), el('button', { className: 'btn slim', type: 'button', onclick: test(false) }, 'Test the connection')),
        good && needs(a, async (what) => { try { await change(a.id, what); draw(); } catch (err) { wrong(err); } }),
        good && a.model && el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: a.instead, onchange: again((e) => change(a.id, { instead: e.checked })) }), el('span', {}, 'When this model cannot be used, go on with the usual one. Otherwise the agent stays out and says why.')),
        !a.computer && ways(a, again)));
  }

  // Everything that most people never need: another place of the program, and an API key instead of the plan.
  function ways(a, again) {
    const file = el('input', { className: 'field', value: a.path || '', placeholder: `/path/to/${a.program}`, 'aria-label': `Where the program of ${a.title} is` }), key = el('input', { className: 'field', type: 'password', autocomplete: 'off', placeholder: 'API key', 'aria-label': `API key for ${a.title}` });
    const service = { antigravity: 'gemini', 'claude-code': 'claude', codex: 'openai' }[a.id];
    return el('div', { className: 'ways-in' }, el('h4', {}, 'Other ways to connect'),
      el('div', { className: 'row' }, file, el('button', { className: 'btn slim', type: 'button', onclick: again(async () => { await change(a.id, { path: file.value }); }) }, 'Use this program')),
      a.pays === 'key' && a.state !== 'paid' ? el('p', {}, 'It is paid with your API key, and every use costs money. ', el('button', { className: 'link', type: 'button', onclick: again(() => change(a.id, { pay: 'plan' })) }, 'Go back to your plan'))
        : [el('p', { className: 'soft' }, 'With your own API key every use costs money. simul ai only does this when you choose it here, and never switches to it by itself.'),
          el('div', { className: 'row' }, key, el('button', { className: 'btn slim', type: 'button', onclick: again(async () => { if (key.value.trim()) await api('key', { provider: service, key: key.value }); await change(a.id, { pay: 'key' }); }) }, 'Pay with this key'))]);
  }

  // ---- drawing it ----

  function draw() {
    if (over) return;
    const list = agents || TITLES.map(([id, title]) => found.find((a) => a.id === id) || { id, title });
    // Who did not change stays as it is on the page, with everything that is open or written there.
    keep(mates, list.map((a) => ({ key: a.id, sig: JSON.stringify({ ...a, health: null, answered: null }), make: () => (a.state ? mate(a) : el('li', { className: 'mate', style: tint(a.id) }, mark(a.id, 0, a.title), el('div', { className: 'who' }, el('h3', {}, a.title), el('p', { className: 'soft' }, 'Looking for it…')))) })));
    for (const a of agents || found) live(a);
    const on = usable();
    advise();
    ready.textContent = !agents ? 'simul ai looks for your agents.' : on.length ? `${names({ agents: Object.fromEntries(on.map((a) => [a.id, a])) }, on.map((a) => a.id))} ${on.length > 1 ? 'are' : 'is'} ready.` : 'Nobody is ready yet. The list of your team says what is missing.';
    set(tally, agents ? `${on.length} of ${list.length} connected` : 'Looking…');
    set(badge, !agents ? 'Looking for agents' : on.length ? `${count(on.length, 'agent')} ready` : 'No agent ready');
    badge.classList.toggle('on', on.length > 0);
    fill(roles, Object.entries(KINDS).map(([k, name]) => el('label', {}, el('span', {}, name), pick(draft.roles[k] || '', [['', 'They decide'], ...on.map((a) => [a.id, a.title])], (v) => { if (v) draft.roles[k] = v; else delete draft.roles[k]; }))));
    draft.reviewers = draft.reviewers.filter((id) => on.some((a) => a.id === id));
    fill(must, el('legend', {}, 'Reviewers you require'), on.map((a) => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: draft.reviewers.includes(a.id), onchange: (e) => { draft.reviewers = [...draft.reviewers.filter((id) => id !== a.id), ...(e.target.checked ? [a.id] : [])]; } }), ` ${a.title}`)), el('p', { className: 'soft' }, 'They have to approve everything that is not their own work.'));
    fill(whom, on.map((a) => el('option', { value: a.id, selected: a.id === draft.to }, a.title)));
    if (!on.some((a) => a.id === draft.to)) draft.to = on[0]?.id || '';
  }

  const start = (extra) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    error.textContent = '';
    try { const what = extra(), { id } = await api('team', what); if (!what.practice) Object.assign(draft, { title: '', request: '', folder: '' }); location.hash = `team/${id}`; } catch (err) { error.textContent = err.message; b.disabled = false; }
  };
  const about = el('p', { className: 'soft small', 'aria-live': 'polite' }), whom = el('select', { className: 'field', 'aria-label': 'Which agent', onchange: (e) => { draft.to = e.target.value; } });
  const mode = () => { about.textContent = setup.modes.find((m) => m.id === draft.mode).text; whom.hidden = !/^(direct|pair)$/.test(draft.mode); };
  // What simul ai would do with this task. It only reads what is known already, so nobody is asked and nothing is paid.
  const hint = el('div', { className: 'advice', 'aria-live': 'polite', hidden: true });
  let wait = 0, asked = 0;
  const advise = () => {
    clearTimeout(wait);
    wait = setTimeout(async () => {
      const request = draft.request.trim(), n = ++asked;
      if (request.length < 12 || !usable().length) { hint.hidden = true; return; }
      const a = await api('advice', { request, folder: draft.folder, agents: usable().map((x) => x.id), roles: draft.roles, reserve: draft.reserve, depth: draft.depth }).catch(() => null);
      if (n !== asked) return;
      hint.hidden = !a;
      if (!a) return;
      const e = a.estimates.find((x) => x.name === a.name), own = draft.mode !== 'auto' && draft.mode !== a.name;
      fill(hint, el('p', {}, el('strong', {}, `${draft.mode === 'auto' ? 'simul ai will take' : 'Recommended'}: ${a.title}. `), a.why, own ? ' Your own choice counts.' : ''),
        a.agents.length > 0 && el('ul', {}, a.agents.map((x) => el('li', {}, el('strong', {}, `${x.title} ${x.role}${x.part ? ` ${x.part}` : ''}. `), el('span', { className: 'soft' }, x.why.replace(`${x.title}: `, '').replace(/^./, (c) => c.toUpperCase()))))),
        e && el('p', { className: 'soft small' }, `${e.turns[0] === e.turns[1] ? e.turns[0] : `${e.turns[0]} to ${e.turns[1]}`} turns of all agents together${e.seconds === null ? '' : `, about ${clock(e.seconds * 1000)}`}. ${a.note}`));
    }, 400);
  };
  mode();

  // Only the desktop app can show the folders of the computer. A browser never tells a page where a folder is.
  const desk = window.simulApp, folder = el('input', { className: 'field', 'aria-label': 'Folder', placeholder: '/Users/you/my-project', value: draft.folder, oninput: (e) => { draft.folder = e.target.value; } });

  const old = setup.projects.map((p, i) => el('li', {}, el('a', { href: `#${p.kind === 'team' ? `team/${p.id}` : p.id}` }, el('span', { className: 'no-of', 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')),
    el('span', { className: 'what' }, el('strong', {}, p.title), el('span', { className: 'soft' }, [[p.practice ? 'Practice run' : p.kind === 'classroom' ? 'Classroom' : '', END[p.state], p.at ? day(p.at) : ''].filter(Boolean).join(', '), p.text && short(p.text, 110)].filter(Boolean).join('. '))), el('span', { className: 'round', 'aria-hidden': 'true' }, sign('next', 17)))));
  const head = (icon, title, text, side) => el('header', {}, el('span', { className: 'square', 'aria-hidden': 'true' }, sign(icon, 19)), el('div', {}, el('h2', {}, title), el('p', { className: 'soft' }, text)), side);
  const closing = () => dialog.close(), label = (name, more, field) => el('label', {}, el('span', {}, el('strong', {}, name), more && el('span', { className: 'soft' }, ` ${more}`)), field);
  const sum = el('p', { className: 'soft small', 'aria-live': 'polite' }), added = () => { const n = Object.values(draft.shares).reduce((a, b) => a + b, 0); set(sum, `Together ${n}%${n === 100 ? '' : '. They have to add up to 100%'}`); };
  const divide = (what, words, between) => el('div', { className: 'portions' }, Object.entries(words).map(([k, name]) => el('label', { className: 'line' }, el('input', { className: 'field limit', type: 'number', min: what === 'steps' ? 1 : 0, max: 100, value: draft[what][k], oninput: (e) => { draft[what][k] = +e.target.value; added(); } }), `${between}${name}`)));
  added();
  const go = start(() => ({ title: draft.title.trim(), request: draft.request.trim() || draft.title, folder: draft.folder, mode: draft.mode, to: draft.to, turns: draft.turns, tokens: draft.tokens * 1e6, budget: { shares: draft.shares, steps: draft.steps }, reserve: draft.reserve, depth: draft.depth, reviewers: draft.reviewers, strict: draft.strict, strictModels: draft.strictModels, roles: draft.roles, agents: usable().map((a) => a.id) }));
  const dialog = el('dialog', { className: 'sheet-box new', 'aria-labelledby': 'new-task' },
    el('div', { className: 'box-head' }, el('h2', { id: 'new-task' }, 'New task'), el('button', { className: 'btn icon', type: 'button', 'aria-label': 'Close', onclick: closing }, sign('close', 18))),
    label('Task name', '', el('input', { className: 'field', maxLength: 80, value: draft.title, placeholder: 'For example: Bill splitter', oninput: (e) => { draft.title = e.target.value; } })),
    label('What should your team build?', '', el('textarea', { className: 'field', value: draft.request, placeholder: 'Say it in your own words: what it is, who it is for, and what it must do.', oninput: (e) => { draft.request = e.target.value; advise(); } })),
    el('div', { className: 'ways' }, el('label', { htmlFor: 'mode' }, el('strong', {}, 'How they work')), pick(draft.mode, setup.modes.map((m) => [m.id, m.title]), (v) => { draft.mode = v; mode(); advise(); }, { id: 'mode' }), whom), about, hint,
    el('details', { open: !!draft.folder }, el('summary', {}, 'Work in a folder I already have'),
      el('div', { className: 'row' }, folder, desk?.folder && el('button', { className: 'btn slim', type: 'button', onclick: async () => { const dir = await desk.folder(); if (dir) folder.value = draft.folder = dir; } }, 'Choose…')),
      el('p', { className: 'soft small' }, 'Each agent works in a copy of its own. Your folder only changes at the end, and you can take that back. The task gets the name of the folder.')),
    el('details', {}, el('summary', {}, 'Limits and roles'),
      el('label', { className: 'line' }, 'Stop and ask me after ', el('input', { className: 'field limit', type: 'number', min: 5, max: 1000, value: draft.turns, onchange: (e) => { draft.turns = e.target.value; } }), ' turns of all agents together'),
      el('label', { className: 'line' }, 'Also after ', el('input', { className: 'field limit', type: 'number', min: 0.01, max: 10000, step: 'any', placeholder: 'no limit', value: draft.tokens, onchange: (e) => { draft.tokens = e.target.value; } }), ' million tokens, as the programs count them'),
      el('details', { className: 'divide' }, el('summary', {}, 'How the tokens are divided'), el('p', { className: 'soft small' }, 'What a kind of work does not need stays for the others. A required review or a test is never left out to save tokens.'),
        divide('shares', BUDGET_WORK, '% for '), sum, divide('steps', STEP, '% used: ')),
      el('label', { className: 'line' }, 'Keep back ', pick(`${draft.reserve}`, KEEP.map(([v, name]) => [`${v}`, name]), (v) => { draft.reserve = +v; }), ' of each plan for my own work'),
      el('label', { className: 'line' }, 'Discussing and checking ', pick(draft.depth, Object.entries(DEPTHS), (v) => { draft.depth = v; })), must,
      el('label', { className: 'line' }, 'When a review is missing ', pick(draft.strict ? 'stop' : 'on', [['on', 'Go on and tell me'], ['stop', 'Stop: the part stays out of the project']], (v) => { draft.strict = v === 'stop'; })),
      el('label', { className: 'line' }, 'When a model is not what it must be ', pick(draft.strictModels ? 'stop' : 'on', [['on', 'Go on and tell me'], ['stop', 'The agent gets no work, also when nobody can tell']], (v) => { draft.strictModels = v === 'stop'; })), roles),
    ready, error,
    el('div', { className: 'box-end' }, el('button', { className: 'btn', type: 'button', onclick: closing }, 'Cancel'), el('button', { className: 'btn main', type: 'button', onclick: go }, 'Create task')));
  const playError = el('p', { className: 'error', role: 'alert' });
  const play = async (e) => { await start(() => ({ practice: true }))(e); set(playError, error.textContent); };
  const good = results(setup.results, agents);
  fill(app, el('main', { className: 'home' },
    el('div', { className: 'bar-top' }, el('p', { className: 'brand' }, 'simul ai'), badge),
    el('section', { className: 'hero', 'aria-labelledby': 'workspace' }, el('div', { className: 'art', 'aria-hidden': 'true' }), el('div', { className: 'hero-text' },
      el('p', { className: 'eyebrow' }, 'Agent workspace'), el('h1', { id: 'workspace' }, 'Workspace.'), el('p', { className: 'lead' }, 'Open a task, work with its agents, or manage their connections.'),
      el('button', { className: 'new-task', type: 'button', onclick: () => { error.textContent = ''; dialog.showModal(); } }, el('span', {}, 'New task'), el('span', { className: 'round' }, sign('plus', 18))))),
    cut,
    el('div', { className: 'plate' },
      el('section', { 'aria-label': 'Tasks' }, head('layers', 'Tasks', 'Open a task to chat with its agents.', el('span', { className: 'tally mono' }, String(old.length).padStart(2, '0'))),
        el('ul', { className: 'past' }, old),
        el('div', { className: 'practice-offer' }, el('h3', {}, old.length ? 'Watch a practice run' : 'No tasks yet. Watch a practice run first'), el('p', { className: 'soft' }, 'Three developers build a small task manager. They follow a script, so no AI is asked and it costs nothing. The messages, the files, the tests and the mistake they find are real.'), el('button', { className: 'btn', type: 'button', onclick: play }, 'Start the practice run'), playError)),
      el('section', { 'aria-label': 'Agent connections' }, head('bars', 'Agent connections', 'Access and usage limits of your own plans.', tally), mates,
        el('p', { className: 'foot soft' }, 'Each program works with your own sign-in. simul ai starts them, and never sees a password.'))),
    el('div', { className: 'plate second' },
      el('section', {}, others.node),
      el('section', {}, good, el('div', {}, el('h2', {}, 'Without these programs'), el('p', { className: 'soft' }, 'In the classroom, AIs that you reach with API keys discuss and build a project. ', el('a', { href: '#classroom' }, 'Open the classroom'))),
        setup.testing && !setup.testing.ok && el('p', { className: 'small warned' }, `Tests cannot run on this computer, because ${setup.testing.why}. The team can still build and review, and says what was not tested.`))),
    dialog));
  others.update(setup.link);
  draw();
  if (!agents) look().catch((e) => { if (!over) error.textContent = e.message; });
  // Agents and computers come and go while this page is open.
  const stop = follow('live', { event: (e) => { others.update(e.link); if (e.agents || e.found?.length) { agents = e.agents; found = e.found || []; draw(); } }, link: (on) => set(cut, on ? '' : 'simul ai is not running. Start it again, then this page goes on by itself.') });
  return () => { over = true; stop(); };
}

// What each agent has really achieved on this person's projects.
function results(rows, agents) {
  const table = achieved(rows, Object.keys({ ...KINDS, plan: 0, other: 0 })), title = (id) => (agents || []).find((a) => a.id === id)?.title || TITLES.find(([x]) => x === id)?.[1] || id;
  if (!table.rows.length) return null;
  return el('div', {}, el('h2', {}, 'Who is good at what'), el('p', { className: 'soft' }, 'From your own projects: work that passed its tests and its review at the first try, and how long a part took. The team uses this once there are three results.'),
    el('div', { className: 'scroll results' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Agent'), table.kinds.map((k) => el('th', { scope: 'col' }, KINDS[k] || { plan: 'Plans', other: 'Other' }[k])))),
      el('tbody', {}, table.rows.map((r) => el('tr', { className: r.model ? 'model' : '' }, el('th', { scope: 'row' }, r.model === 'usual' ? 'its usual model' : r.model || title(r.id)), r.cells.map((c) => el('td', {}, c && [`${c.first} of ${count(c.parts, 'part')}`, c.ms > 0 && el('span', { className: 'soft small' }, `${c.ms < 6e4 ? span(c.ms) : `${Math.round(c.ms / 6e4)} min`} each`)]))))))));
}

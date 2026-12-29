// Which model an agent uses: its usual one, and another one for small and for hard parts when the user wants that.
import { FAMILIES, MAKERS, NEEDS, needText } from './agents/models.mjs';
import { api, el, fill, pick } from './ui.js';

const ROWS = [['', 'Usually', 'Its own default model'], ['small', 'Small parts', 'The same model'], ['hard', 'Hard parts', 'The same model']];
const known = new Map(), opened = new Set(); // what the programs said about their models, and whose choice is open
const has = (m) => !!(m?.model || m?.effort);
const name = (m) => [m.model, m.effort && `effort ${m.effort}`].filter(Boolean).join(', ');

// change: keeps what was chosen and draws the agent again. fail: says why something did not work.
export function models(a, change, fail) {
  const box = el('div', { className: 'choice' }), of = (key) => (key ? a[key] : a) || {};

  function closed(button = 'Change') {
    fill(box, el('span', {}, 'Model: ', name(a) || 'its own default', has(a.small) && `, for small parts: ${name(a.small)}`, has(a.hard) && `, for hard parts: ${name(a.hard)}`),
      el('button', { className: 'link', type: 'button', onclick: async (e) => {
        e.currentTarget.disabled = true;
        e.currentTarget.textContent = 'Asking for its models…';
        try {
          if (!known.has(a.id)) known.set(a.id, (await api(`models/${a.id}`)).models);
          opened.add(a.id);
          open();
        } catch (err) { fail(err); closed(); }
      } }, button));
  }

  function row([key, title, same]) {
    const now = of(key), list = known.get(a.id), main = list.find((x) => x.main), usual = list.find((x) => x.id === a.model) || main, m = now.model ? list.find((x) => x.id === now.model) : usual;
    const save = (what) => change(a.id, key ? { [key]: { model: now.model, effort: now.effort, ...what } } : what);
    const first = key || !main ? same : `${same} (${main.name || main.id})`;
    return [el('span', {}, title), pick(now.model || '', [['', first], ...list.map((x) => [x.id, x.name || x.id])], (v) => save({ model: v, effort: '' }), { 'aria-label': `${title}: model of ${a.title}` }),
      m?.efforts?.length ? pick(now.effort || '', [['', key && !now.model ? 'The same effort' : 'Its usual effort'], ...m.efforts.map((x) => [x, `Effort: ${x}`])], (v) => save({ effort: v }), { 'aria-label': `${title}: effort of ${a.title}` }) : el('span')];
  }

  function open() {
    if (!known.get(a.id).length) { opened.delete(a.id); return fill(box, 'It does not tell which models it has.'); }
    return fill(box, el('div', { className: 'models' }, ROWS.map(row)), el('p', { className: 'soft small' }, 'The plan of the team says which parts are small and which are hard. When the model for small parts does not get one right, the usual one takes over.'),
      el('button', { className: 'link', type: 'button', onclick: () => { opened.delete(a.id); closed(); } }, 'Close'));
  }

  if (opened.has(a.id)) open(); else closed();
  return box;
}

// What the model of an agent has to be. It is checked for every turn. What happens when it is something else is decided
// for each task: go on and tell, or no work for this agent.
const REAL = (o) => Object.entries(o).filter(([k]) => !/^(other|unknown)$/.test(k));
export function needs(a, change) {
  const now = a.need, kind = !now ? 'usual' : now.model !== undefined ? 'model' : now.families?.length ? 'families' : now.maker ? 'maker' : 'any', box = el('div', { className: 'need' }), part = el('div', { className: 'row' });
  const save = (need) => change({ need });
  function show(k) {
    const name = el('input', { className: 'field', value: now?.model || a.model || '', placeholder: 'The name of the model', 'aria-label': `Exact model of ${a.title}` });
    fill(part, k === 'maker' && pick(now?.maker || '', [['', 'Choose one'], ...REAL(MAKERS)], (v) => v && save({ maker: v }), { 'aria-label': `Manufacturer for ${a.title}` }),
      k === 'families' && REAL(FAMILIES).map(([id, f]) => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: !!now?.families?.includes(id), onchange: (e) => { const list = [...(kind === 'families' ? now.families : []).filter((x) => x !== id), ...(e.target.checked ? [id] : [])]; if (list.length) save({ families: list }); else e.target.checked = true; } }), el('span', {}, f.title))),
      k === 'model' && [name, el('button', { className: 'btn slim', type: 'button', onclick: () => name.value.trim() && save({ model: name.value.trim() }) }, 'Use this name')]);
  }
  fill(box, el('label', { className: 'line' }, 'Its model must be ', pick(kind, [['usual', `The usual: ${needText(NEEDS[a.family || a.id] || {})}`], ['any', 'Any model'], ['maker', 'From one manufacturer'], ['families', 'From certain families'], ['model', 'Exactly one model']], (v) => { if (v === 'usual') save(null); else if (v === 'any') save({}); else show(v); }, { 'aria-label': `What the model of ${a.title} must be` })), part);
  show(kind);
  return box;
}

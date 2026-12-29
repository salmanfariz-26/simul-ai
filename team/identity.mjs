// Which model worked, as far as it is known, for each turn and for a whole run. Different things are kept apart:
//   requested   the user or simul ai asked for it, and nothing more is known
//   configured  the program itself says that it is set to it
//   called      the program named it for each call, but it does not notice when the service answers with another one
//   reported    the program says that this turn used it
//   observed    the service named it in the answer of this turn
//   fallback    another one than the one that was asked for did the work
//   unknown     nobody said anything
// What an agent says about itself in a text is never used.
import { FAMILIES, identify, MAKERS, meets, NEEDS, needText, sameModel, unclear } from '../agents/models.mjs';

export const KNOWN = {
  observed: 'named by the service in its answers', reported: 'told by its program for each turn', called: 'named by its program for each call, but not who answered', configured: 'the program says it is set to it, but not which one answered',
  requested: 'only asked for, not confirmed by anybody', fallback: 'another model than the one that was asked for', unknown: 'not known',
};
const BY = { answer: 'observed', program: 'reported', call: 'called' }, SURE = { observed: 'high', reported: 'medium', called: 'low', configured: 'low', requested: 'low', unknown: 'none' };
export const CONFIDENCE = { high: 'high, the service named it', medium: 'medium, its program tells it for each turn', low: 'low, nobody named the model that answered', none: 'none, no model was named' };

// What a model has to be. The choice of the user counts most. Who chose a model by its name does not need the usual rule.
export const needOf = ({ program, need, wanted }) => need || (wanted && wanted !== 'default' ? {} : NEEDS[program] || {});

// One turn. model: { id, from, set, ids, helpers } as the session gives it. ids: all models of a turn that had more than
// one. helpers: those of helpers that the program started by itself. They have to be what is needed too.
// told: whether the program itself named its setting. Gives, among others:
//   met        whether it is what was needed: true, false, or null when nobody can tell
//   open       why the name that was told does not settle whether it is the one that was asked for, or ''
//   verified   true only when the maker, the family and the use in this turn are established. false: a wrong model.
//              null: not known, which is neither right nor wrong
export function turnModel({ program = '', wanted = '', configured = '', told = false, model = null, need: asked = null }) {
  const id = model?.id || (told ? configured : '') || '', ids = model?.ids?.length ? model.ids : id ? [id] : [], need = needOf({ program, need: asked, wanted }), basis = !id ? 'unknown' : BY[model?.from] || (told ? 'configured' : 'requested');
  const other = ids.some((x) => [wanted, model?.set, ids.length > 1 && configured].some((w) => w && sameModel(w, x) === false)), helpers = model?.helpers || [], each = [...ids, ...helpers].map((x) => ({ ...identify(x), met: meets(need, x) }));
  const all = (k) => { const l = [...new Set(each.map((x) => x[k]))]; return l.length === 1 ? l[0] : l.length ? '' : 'unknown'; }, met = !each.length ? null : each.some((x) => x.met === false) ? false : each.some((x) => x.met === null) ? null : true;
  // A certain release was asked for, and the name that was told does not say which one it is.
  const exact = need.model || wanted, vague = exact && ids.find((x) => sameModel(exact, x) === null), open = vague ? unclear(exact, vague) : '';
  const known = !open && /^(observed|reported)$/.test(basis) && each.every((x) => x.maker !== 'unknown' && x.family !== 'unknown');
  return { id, ids, helpers, maker: all('maker'), family: all('family'), wanted: wanted || model?.set || (ids.length > 1 ? configured : ''), state: other ? 'fallback' : basis, basis, sure: SURE[basis], need, met, open, verified: other || met === false ? false : known && met ? true : null };
}

// Why a turn may not count when only the right model may work, or ''. before: nothing was asked yet, so a program that
// only names its model with its first sign of life may still begin.
export function unsure({ title, before = false, ...x }) {
  const t = turnModel(x), need = needText(t.need), did = before ? 'is set to' : 'the work was done by', names = (t.state === 'fallback' ? t.ids : [...t.ids, ...t.helpers]).map((i) => `"${i}"`).join(' and '), only = 'You allowed only the model that was asked for.';
  if (t.state === 'fallback') return `${title} should use "${t.wanted}", but ${did} ${names}. ${only}`;
  if (t.met === false) return `${title} should use ${need}, but ${did} ${names}. ${only}`;
  if (t.open && t.id) return `${title} should use ${need === 'any model' ? `"${t.wanted}"` : need}, but ${t.open} So nobody can tell. ${only}`;
  if (t.met === null && t.id) return `${title} should use ${need}, but ${did} ${names}. It is not known what kind of model that is, so nobody can tell. ${only}`;
  if (before || /^(observed|reported|called|configured)$/.test(t.state)) return '';
  return `${title} did not say which model it uses, so nobody can tell whether it was ${need}. You allowed only models that are known.`;
}

const uniq = (list) => [...new Set(list.filter(Boolean))], worst = (list) => (!list.length || list.includes(null) ? (list.includes(false) ? false : null) : !list.includes(false));
// A turn that failed or was stopped before any model answered says nothing about models.
const silent = (h) => h.status !== 'done' && !h.tokens && !/^(answer|program|call)$/.test(h.model?.from);
export function identities(s) {
  const turns = (s.run?.history || []).filter((h) => h.to);
  const agents = Object.values(s.agents).map((a) => {
    const program = a.family || a.id, mine = turns.filter((h) => h.agent === a.id && !silent(h)).map((h, i) => ({ h, turn: i + 1, t: turnModel({ program, wanted: h.wanted, configured: h.configured, told: h.told, model: h.model, need: h.need }) })), last = mine.findLast((x) => x.t.id)?.t;
    const count = {}, models = new Map(), one = (k) => { const l = uniq([...models.values()].map((m) => m[k])); return l.length === 1 ? l[0] : l.length ? '' : 'unknown'; }, from = (k) => uniq(mine.flatMap((x) => (x.h.model?.from === k ? x.t.ids : [])));
    for (const { t } of mine) {
      count[t.state] = (count[t.state] || 0) + 1;
      for (const id of new Set([...t.ids, ...t.helpers])) { const m = models.get(id) || { id, ...identify(id), turns: 0, states: [] }; m.turns++; m.states.push(t.ids.length + t.helpers.length > 1 ? turnModel({ program, need: t.need, model: { id, from: { observed: 'answer', reported: 'program' }[t.basis] || 'call' } }).verified : t.verified); models.set(id, m); }
    }
    return {
      id: a.id, title: a.title, requested: uniq(mine.map((x) => x.h.wanted)).join(', '), configured: uniq(mine.map((x) => x.h.told && x.h.configured)).join(', '), called: from('call'), reported: from('program'), observed: from('answer'),
      state: ['fallback', 'unknown', 'requested', 'configured', 'called', 'reported', 'observed'].find((k) => count[k]) || 'unknown', turns: count, maker: one('maker'), family: one('family'), last: last?.maker || '',
      need: uniq(mine.map((x) => needText(x.t.need))).join(', then ') || needText(needOf({ program })), sure: ['none', 'low', 'medium', 'high'].find((k) => mine.some((x) => x.t.sure === k)) || 'none',
      met: worst(mine.map((x) => x.t.met)), verified: worst(mine.map((x) => x.t.verified)), models: [...models.values()].map(({ states, ...m }) => ({ ...m, verified: worst(states) })),
      wrong: mine.filter((x) => x.t.verified === false).map((x) => ({ turn: x.turn, task: x.h.task || '', what: x.h.what || '', id: uniq([...x.t.ids, ...x.t.helpers]).join(', '), need: x.t.wanted && x.t.state === 'fallback' ? `the model "${x.t.wanted}"` : needText(x.t.need) })),
    };
  });
  const by = {};
  for (const a of agents) if (/^(google|anthropic|openai)$/.test(a.last)) (by[a.last] ||= []).push(a.id);
  return { agents, same: Object.entries(by).filter(([, ids]) => ids.length > 1).map(([maker, ids]) => ({ maker, agents: ids })), fallbacks: s.run?.fallbacks || [] };
}

const makerText = (a) => (a.maker ? MAKERS[a.maker] : uniq(a.models.map((m) => MAKERS[m.maker])).join(' and '));
const familyText = (a) => (a.family ? FAMILIES[a.family].title : uniq(a.models.map((m) => FAMILIES[m.family].title)).join(' and '));

// Everything that is known about the model of one agent, for the page, the report and the evidence of a trial: a list of
// { name, value, tone }. Each way of knowing has a row of its own, and a row in which nobody said anything says so.
export function factsOf(a, fallbacks = []) {
  const all = Object.values(a.turns).reduce((n, x) => n + x, 0), told = (list) => list.join(', ') || 'not told', mine = fallbacks.filter((f) => f.agent === a.id), rest = a.wrong.length - 5;
  const bad = `no, in ${a.wrong.length} of ${all} turn${all === 1 ? '' : 's'}: ${a.wrong.slice(0, 5).map((w) => `turn ${w.turn}${w.what || w.task ? ` (${[w.what, w.what.includes(w.task) ? '' : w.task].filter(Boolean).join(' ')})` : ''}, ${w.id} instead of ${w.need}`).join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`;
  const [checked, tone] = !all ? ['it did not work', ''] : a.verified === true ? ['yes, in every turn', 'good'] : a.verified === false ? [bad, 'bad'] : ['could not be checked', 'wait'];
  return [
    ['Must be', a.need], ['Asked for', a.requested || 'its own default'], ['Set to', a.configured || 'not told'], ['Named for its calls', told(a.called)], ['Told by its program', told(a.reported)], ['Named in the answers', told(a.observed)],
    ['Family', familyText(a)], ['Manufacturer', makerText(a)], ['How sure', CONFIDENCE[a.sure]], ['Changes', mine.map((f) => `${f.to} instead of ${f.from}, decided by ${f.by === 'simul' ? 'simul ai' : 'the service'}`).join('; ') || (a.models.length > 1 ? `nobody told one, but ${a.models.length} models worked` : 'none seen')], ['Checked', checked, tone],
  ].map(([name, value, t = '']) => ({ name, value, tone: t }));
}

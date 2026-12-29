// The end of a project: what it came to, what stands between finished and verified, and who did what. The server works
// all of it out from the events, see team/report.mjs. What nobody told stands here as unknown, and never as a number.
import { MAKERS } from './agents/models.mjs';
import { factsOf } from './identity.mjs';
import { count, list as both, proofWord } from './story.js';
import { el, fill, keep, sign, span, tint } from './ui.js';

const REVIEW = { independent: ['good', 'Read by somebody else'], partly: ['wait', 'Only checked in part'], self: ['wait', 'Only checked by its author'], none: ['bad', 'Not reviewed'] };
const MET = { yes: ['good', ''], no: ['bad', 'Not there. '] };
// What came of the messages between the agents, see team/measure.mjs.
const LED = { dependency: 'gave somebody what they needed', decision: 'settled something', change: 'changed what was built', defect: 'found a mistake that was corrected', correction: 'led to a correction after a review' };
const time = (sec) => (sec == null ? 'never' : span(sec * 1000));
const plain = (items) => el('ul', { className: 'plain' }, items.map((i) => el('li', {}, i)));
const table = (head, rows) => el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows.map(([first, ...rest]) => el('tr', {}, el('th', { scope: 'row' }, first), rest.map((c) => el('td', {}, c)))))));

export function final(x) {
  const body = el('div', { className: 'pad report-page' }), said = el('p', { className: 'error', role: 'alert' }), save = el('button', { className: 'btn', type: 'button', disabled: true, onclick: () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), a = el('a', { href: url, download: `${(shown.title || 'Report').replace(/[^\p{L}\d ._-]+/gu, ' ').trim() || 'Report'} report.md` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } }, 'Save report');
  let shown = null, text = '', asked = 0;

  async function load() {
    const mine = ++asked;
    try {
      const r = await x.get('report');
      if (mine !== asked) return;
      ({ report: shown, text } = r);
      save.disabled = !text;
      fill(said);
      keep(body, [shown ? { key: 'report', sig: JSON.stringify(shown), make: () => draw(shown) } : { key: 'none', make: () => el('p', { className: 'empty' }, 'There is no report yet.') }]);
    } catch (e) { if (mine === asked) { part.stale = true; fill(said, e.message); } }
  }

  function draw(r) {
    const name = (id) => r.names[id] || id, who = (id) => { const i = r.agents.findIndex((a) => a.id === id); return i < 0 ? name(id) : el('strong', { className: 'name', style: tint(id, i) }, name(id)); };
    const n = r.numbers, m = n.messages, t = r.tests, section = (title, ...kids) => el('section', {}, el('h3', {}, title), kids), { word, tone } = r.state === 'done' ? proofWord(r.proof, r.files.length > 0) : { word: 'Not finished', tone: 'bad' };
    const real = r.identity.agents.filter((a) => !r.agents.find((x) => x.id === a.id)?.practice), facts = real.map((a) => factsOf(a, r.identity.fallbacks));
    const led = Object.entries(LED).filter(([k]) => m.outcomes[k]).map(([k, words]) => `${m.outcomes[k]} ${words}`);
    return el('div', {},
      el('div', { className: `verdict ${tone}` }, sign(tone), el('div', {}, el('h3', {}, word), r.agents.some((a) => a.practice) && el('p', {}, 'This was a practice run. The agents followed a script, and no AI was asked.'), r.summary && el('p', {}, r.summary), r.start && el('p', {}, r.start))),
      r.open.length > 0 && section(r.state === 'done' ? 'What stands between finished and verified' : 'What is open', plain(r.open.map((o) => [sign('wait'), el('span', {}, o)]))),
      section('What you asked for', r.requirements.length ? plain(r.requirements.map((q) => { const [icon, before] = MET[q.met] || ['wait', 'Not checked. ']; return [sign(icon), el('span', {}, before, q.text, q.proof && el('span', { className: 'soft' }, ` ${q.proof}`))]; })) : el('p', { className: 'body' }, r.request)),
      section('Who did what', table(['Agent', 'Built', 'Files', 'Reviews', 'Problems found', 'Messages', 'Turns', 'Time', 'Tokens'], r.agents.map((a) => [who(a.id), a.parts.join(', ') || 'nothing', a.files, a.reviews, a.found, a.messages, a.turns, time(a.seconds), a.tokens == null ? 'not told' : a.tokens.toLocaleString()].map((c) => (typeof c === 'number' ? `${c}` : c)))),
        plain(r.agents.filter((a) => !a.practice && a.plan.length).map((a) => el('span', {}, 'Used of the plan of ', who(a.id), `: ${a.plan.map((w) => `${Math.round(w.used)}% (${w.name})`).join(', ')}.`)))),
      real.length > 0 && section('Which models worked', table(['', ...real.map((a) => who(a.id))], facts[0].map((f, i) => [f.name, ...facts.map((l) => [l[i].tone && [sign(l[i].tone), ' '], l[i].value])])), r.identity.same.length > 0 && plain(r.identity.same.map((x) => `${both(x.agents.map(name))} worked with models of the same maker (${MAKERS[x.maker]}).`))),
      section('Who talked to whom', r.talks.length ? table(['From', 'To', 'Messages', 'About'], r.talks.map((k) => [who(k.from), who(k.to), `${k.n}`, Object.entries(k.kinds).map(([kind, c]) => `${c} ${kind.toLowerCase().replaceAll('_', ' ')}`).join(', ')])) : el('p', {}, 'Nobody wrote to anybody.'),
        m.between > 0 && el('p', {}, `${count(m.between, 'message')} between the agents, without the requests for a review. ${m.useful} of them led to something that can be seen afterwards${led.length ? `: ${both(led)}` : ''}.`)),
      section('Files', r.files.length ? table(['File', 'Lines', 'By', 'Review'], r.files.map((f) => { const [icon, words] = REVIEW[f.review] || ['wait', 'Not known']; return [f.path, `${f.status}, +${f.add} −${f.del}`, f.by.map((id, i) => [i ? ', ' : '', who(id)]), [sign(icon), ` ${words}`, f.reviewers.length ? `: ${both(f.reviewers.map(name))}` : '']]; })) : el('p', {}, 'No file was changed.')),
      section('Tests', el('p', {}, t.final && sign(t.final.ok ? 'good' : 'bad'), t.final ? ` On the last version they ${t.final.ok ? 'passed' : 'failed'}${t.final.known ? ', as they did before the team began' : ''}. ` : 'No tests ran on the last version. ', t.final?.summary, t.final?.command && [' ', el('code', {}, t.final.command)]), t.ran > 0 && el('p', { className: 'soft' }, `${count(t.ran, 'test run')} in all: ${t.passed} passed, ${t.failed} failed.`)),
      r.untested.length > 0 && section('What could not be tested', plain(r.untested)), r.problems.length > 0 && section('Known problems', plain(r.problems)),
      section('Numbers', el('dl', { className: 'facts' }, [
        ['Time', `${time(n.seconds)} from the start to the end`], ['First useful result', n.firstUseful == null ? 'none' : `after ${time(n.firstUseful)}`], ['First finished part', n.firstDone == null ? 'none' : `after ${time(n.firstDone)}`],
        ['Turns', `${n.turns}`], ['Used for', ['planning', 'talking', 'building', 'reviewing', 'testing'].map((k) => `${k} ${time(n.time[k].sum)}`).join(', ')],
        ['Side by side', `at least two agents for ${time(n.together)}, nobody for ${time(n.idle)}`], ['Right at first try', `${n.firstTry} of ${count(n.parts, 'part')}`], ['Corrections', `${n.corrections}`], ['Conflicts', `${n.conflicts}`],
        ['Tokens', n.tokens ? `${n.tokens.total.toLocaleString()}, as the programs told${n.silent.length ? `. Without ${both(n.silent.map(name))}, which did not tell` : ''}` : r.agents.every((a) => a.practice) ? 'none, because no AI was asked' : 'the programs did not tell'],
      ].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))))));
  }

  // It is there when a run is over, and it changes when the result is taken back or put into the folder again.
  const part = {
    title: 'Report', wants: /^(run|run-state|delivered|undone)$/, node: el('div', {}, el('div', { className: 'bar' }, el('p', { className: 'soft' }, 'Worked out from what really happened in this project.'), save, said), body),
    update({ opened } = {}) { if (part.stale || opened || !shown) { part.stale = false; load(); } },
  };
  return part;
}

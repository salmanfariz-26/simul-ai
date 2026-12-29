// The map of the team. Every line and arrow in it stands for something that really happened: a turn that runs, a message
// that was sent, a part that was finished. Nothing moves by itself.
import { CAPTION, awayWord, doing, low, nameOf, parts, short } from './story.js';
import { fill, ink, markPath, set, shape } from './ui.js';

const W = 360, H = 212, HALF = 19;
const ROWS = { 1: [[180], []], 2: [[86, 274], []], 3: [[86, 274], [180]], 4: [[86, 274], [86, 274]], 5: [[62, 180, 298], [110, 250]], 6: [[62, 180, 298], [62, 180, 298]] };
const places = (n) => (ROWS[n] ? ROWS[n].flatMap((xs, row) => xs.map((x) => [x, n < 3 ? 84 : row ? 154 : 34])) : Array.from({ length: n }, (_, i) => { const a = Math.PI * (2 * i / n - 0.75); return [180 + 138 * Math.cos(a), 94 + 64 * Math.sin(a)]; }));
const YOU = [32, 178];
const between = (a, b) => [a, b].sort().join(' ');

// The way between two places, a little bent and always the same, and not into the signs or their names.
function way(a, b) {
  const [x, y] = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(x, y) || 1, [ux, uy] = [x / l, y / l], flat = Math.abs(uy) < 0.2, turn = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? 1 : -1, bend = flat ? 0 : 9;
  // Under each sign stands its name, so a line that leaves downwards begins later.
  const ra = flat ? 32 : uy > 0 ? 58 : 30, rb = flat ? 32 : uy > 0 ? 30 : 58;
  const from = [a[0] + ux * ra, a[1] + uy * ra], to = [b[0] - ux * rb, b[1] - uy * rb], out = [(from[0] + to[0]) / 2 + uy * bend * turn, (from[1] + to[1]) / 2 - ux * bend * turn];
  return { d: `M${from.map((v) => v.toFixed(1))}Q${out.map((v) => v.toFixed(1))} ${to.map((v) => v.toFixed(1))}`, mid: [(from[0] + to[0]) / 4 + out[0] / 2, (from[1] + to[1]) / 4 + out[1] / 2], end: Math.atan2(to[1] - out[1], to[0] - out[0]), to, flat };
}
const head = (w, name) => shape('path', { d: 'M-7 -4.5L0 0L-7 4.5', class: name, transform: `translate(${w.to.map((v) => v.toFixed(1))}) rotate(${((w.end * 180) / Math.PI).toFixed(1)})` });

export function drawing() {
  const lines = shape('g'), flights = shape('g'), people = shape('g'), pile = shape('text', { x: 180, y: 78, class: 'state' }), you = shape('g', { visibility: 'hidden' });
  const node = shape('svg', { viewBox: `0 0 ${W} ${H}`, class: 'drawing', role: 'img', 'aria-label': 'The team' }, lines, pile, people, you, flights);
  const seats = new Map();
  let shown = '', drawn = '';
  const spot = (id) => (id === 'user' ? YOU : id === 'project' ? [180, 74] : seats.get(id)?.at);

  you.append(shape('rect', { x: YOU[0] - 15, y: YOU[1] - 15, width: 30, height: 30, class: 'seat you' }), shape('text', { x: YOU[0], y: YOU[1] + 4, class: 'name you' }, 'You'));

  function place(ids) {
    if (shown === ids.join()) return;
    shown = ids.join();
    seats.clear();
    drawn = '';
    fill(people);
    places(ids.length).forEach((at, i) => {
      const id = ids[i], [x, y] = at, [dark, , ground, line] = ink(id, i), path = markPath(id);
      const part = { at, name: shape('text', { x, y: y + 34, class: 'name' }), state: shape('text', { x, y: y + 47, class: 'state' }), again: shape('rect', { x: x - HALF - 4, y: y - HALF - 4, width: HALF * 2 + 8, height: HALF * 2 + 8, class: 'again' }) };
      const g = shape('g', { style: `--seat:${dark};--tint:${ground};--seat-line:${line}` }, part.again, shape('rect', { x: x - HALF, y: y - HALF, width: HALF * 2, height: HALF * 2, class: 'seat' }), path ? shape('path', { d: path, class: 'glyph', transform: `translate(${x - 11} ${y - 11}) scale(.92)` }) : shape('text', { x, y: y + 5, class: 'name' }, id[0].toUpperCase()), part.name, part.state);
      seats.set(id, { ...part, g });
      people.append(g);
    });
  }

  function update(s) {
    const agents = Object.values(s.agents), open = /running|paused/.test(s.run?.state);
    place(agents.map((a) => a.id));
    for (const a of agents) {
      const p = seats.get(a.id), away = !/^(ready|)$/.test(a.state || ''), work = a.doing?.work && doing(a.doing.work, s), desk = a.doing?.desk && doing(a.doing.desk, s), main = work || desk;
      const where = a.computer ? ` on ${a.computer}` : '', now = away ? awayWord(a.state, a.kept) : main ? (work && desk ? 'two things at once' : 'working') : open ? 'free' : '';
      set(p.name, where && a.title.endsWith(where) ? a.title.slice(0, -where.length) : a.title);
      set(p.state, short(low(now) || where.trim(), agents.length > 4 ? 18 : 28));
      p.g.setAttribute('class', `who ${away ? 'away' : main ? 'busy' : 'free'}`);
    }
    // Who wrote to whom in this run: a whole line with an arrow to the one who got the last message, else a broken one.
    const last = {}, ids = agents.map((a) => a.id), cut = s.cut || [];
    for (const m of Object.values(s.messages || {})) if (m.from !== 'simul' && m.at >= (s.run?.started || 0)) for (const t of m.to) last[between(m.from, t)] = [m.from, t];
    const all = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => between(a, b))), key = JSON.stringify([shown, all, last, cut]);
    if (key !== drawn) {
      drawn = key;
      fill(lines, [...new Set([...all, ...Object.keys(last)])].map((k) => {
        const [from, to] = last[k] || k.split(' ');
        if (!spot(from) || !spot(to)) return null;
        const w = way(spot(from), spot(to)), live = last[k] && !cut.includes(k);
        return shape('g', {}, shape('path', { d: w.d, class: live ? 'link' : 'link none' }), live && head(w, 'link'));
      }));
    }
    you.setAttribute('visibility', Object.keys(last).some((k) => k.split(' ').includes('user')) ? 'visible' : 'hidden');
    const work = parts(s).filter((t) => !/CANCELLED|SKIPPED/.test(t.state));
    set(pile, work.length && (agents.length === 3 || agents.length === 4) ? `${work.filter((t) => t.merged).length} of ${work.length} ${work.length === 1 ? 'part' : 'parts'}` : '');
    node.setAttribute('aria-label', agents.map((a) => `${a.title}: ${awayWord(a.state, a.kept) === 'Ready' ? Object.values(a.doing || {}).map((d) => doing(d, s).text).join(', ') || 'free' : awayWord(a.state, a.kept)}`).join('. '));
  }

  // A line is drawn from one to the other, with an arrow at its end, and fades after a while.
  function fly(from, to, caption) {
    if (!spot(from) || !spot(to) || document.hidden) return;
    const w = way(spot(from), spot(to)), calm = matchMedia('(prefers-reduced-motion: reduce)').matches, taken = [...flights.children].some((g) => g.dataset.way === between(from, to));
    const line = shape('path', { d: w.d, pathLength: 1, class: 'flight' }), tip = head(w, 'flight'), wide = caption.length * 5.6;
    const text = shape('text', { x: Math.min(W - wide / 2 - 4, Math.max(wide / 2 + 4, w.mid[0])), y: w.mid[1] - (w.flat ? 8 : 0), class: 'caption' }, taken ? '' : caption), g = shape('g', { style: `--seat:${ink(from)[0]}`, 'data-way': between(from, to) }, line, tip, text);
    flights.append(g);
    if (!calm) {
      line.animate([{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { duration: 520, easing: 'ease-out', fill: 'backwards' });
      for (const x of [tip, text]) x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 420, fill: 'backwards' });
    }
    g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 1 : 700, delay: 2400, fill: 'forwards' }).onfinish = () => g.remove();
  }

  // e: an event that just happened. s: the state after it.
  function happen(e, s) {
    if (e.type === 'message' && e.from !== 'simul') for (const t of e.to) fly(e.from, t, CAPTION[e.kind] || '');
    if (e.type === 'message' && e.from === 'simul') for (const t of e.to) if (spot(t) && /FIX_REQUEST|DECISION/.test(e.kind)) fly('project', t, CAPTION[e.kind]);
    if (e.type === 'merge' && e.ok && e.files?.length) fly(e.by, 'project', e.task || nameOf(s, e.by));
  }

  // A piece of a sentence arrived from this agent just now.
  function pulse(id) {
    const p = seats.get(id);
    if (!p || p.soon || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    p.soon = true;
    p.again.animate([{ opacity: 0.9 }, { opacity: 0.2 }], { duration: 600, easing: 'ease-out' }).onfinish = () => { p.soon = false; };
  }

  return { node, update, happen, pulse };
}

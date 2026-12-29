// Small helpers for all parts of the page.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat(Infinity).filter((x) => x != null && x !== false && x !== ''));
  return n;
}
export function shape(tag, attrs = {}, ...kids) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) n.setAttribute(k, v);
  n.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return n;
}
// Writes only when something changed, so that nothing on the page moves or flickers without a reason.
export const set = (n, text) => { text = String(text ?? ''); if (n.textContent !== text) n.textContent = text; return n; };
export const fill = (n, ...kids) => { n.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false && x !== '')); return n; };

// Brings the children of n to what they should be now: [{ key, sig, make }]. A child with the same sig stays as it is, so
// that nobody loses a marked text, an opened part or the place where they read.
export function keep(n, items) {
  const old = n.kept || new Map(), now = new Map();
  for (const { key, sig = '', make } of items) {
    const x = old.get(key);
    if (x && x.sig === sig) { now.set(key, x); continue; }
    const node = make(), open = x ? [...x.node.querySelectorAll('details')].map((d) => d.open) : [];
    [...node.querySelectorAll('details')].forEach((d, i) => { if (open[i]) d.open = true; });
    now.set(key, { sig, node });
  }
  for (const [key, x] of old) if (now.get(key) !== x) x.node.remove();
  let at = n.firstChild;
  for (const { node } of now.values()) if (node === at) at = at.nextSibling; else n.insertBefore(node, at);
  n.kept = now;
  return n;
}

// Long texts begin small. Nothing is left out without a way to see it.
export function long(text, { lines = 14, chars = 1100, tag = 'p', ...props } = {}) {
  const rows = String(text).split('\n'), cut = rows.length > lines + 3 || text.length > chars + 200, box = el(tag, props, cut ? `${rows.slice(0, lines).join('\n').slice(0, chars).trimEnd()}…` : text);
  if (!cut) return box;
  const more = el('button', { className: 'link small', type: 'button', onclick: () => { box.textContent = text; more.remove(); } }, 'Show all');
  return el('div', {}, box, more);
}
export const pick = (value, options, change, more = {}) => el('select', { className: 'field', onchange: (e) => change(e.target.value), ...more }, options.map(([v, name]) => el('option', { value: v, selected: v === value }, name)));
export const limit = (w) => el('div', { className: `limit-bar ${w.used >= 80 ? 'high' : ''}`, title: w.until ? `Starts again: ${day(w.until)}` : '' }, el('span', {}, w.name), el('span', { className: 'track' }, el('span', { style: { width: `${Math.min(100, w.used)}%` } })), el('span', {}, `${Math.round(w.used)}%`));

// ---- the way to the server ----

// simul ai opens the page with a pass word behind the # of the address. The browser keeps it for this address only and
// never sends it by itself, so other websites and programs cannot use it.
let pass = '';
const door = location.hash.match(/^#open=([\w-]+)$/);
if (door) { [, pass] = door; try { localStorage.setItem('simul', pass); } catch { /* then it holds until the page is closed */ } history.replaceState(null, '', location.pathname); }
try { pass ||= localStorage.getItem('simul') || ''; } catch { /* the page then asks for the address */ }

const gone = () => { throw Object.assign(new Error('simul ai is not running. Start it again, then this page goes on by itself.'), { gone: true }); };
async function call(path, options = {}) {
  const res = await fetch(`/api/${path}`, { ...options, headers: { 'x-simul': pass } }).catch((e) => { if (options.signal?.aborted) throw e; return gone(); });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || 'Something went wrong.'), { status: res.status });
  return res;
}
export const api = async (path, body) => (await call(path, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();

// Follows something that goes on. When the connection breaks it connects again, and the first event says everything anew.
export function follow(path, { event, link = () => {}, error = () => {} }) {
  let over = false, ctl;
  const stop = () => { over = true; ctl?.abort(); };
  (async () => {
    for (let wait = 400; !over; wait = Math.min(wait * 2, 5000)) {
      ctl = new AbortController();
      try {
        const { body } = await call(path, { signal: ctl.signal }), reader = body.pipeThrough(new TextDecoderStream()).getReader();
        link(true);
        wait = 400;
        for (let rest = ''; !over;) {
          const { value, done } = await reader.read();
          if (done) break;
          const lines = (rest + value).split('\n');
          rest = lines.pop();
          for (const l of lines) if (l && !over) event(JSON.parse(l), stop);
        }
      } catch (e) {
        if (over) return;
        if (e.status) { error(e); return; }
        if (!e.gone && e.name !== 'TypeError' && e.name !== 'AbortError') console.error(e);
      }
      if (over) return;
      link(false);
      await new Promise((r) => { setTimeout(r, wait); });
    }
  })();
  return stop;
}

// ---- people, times and small signs ----

// Each colour as it stands on light, on dark, as the ground of its sign, and as a line.
const INKS = { antigravity: ['#3c5862', '#a9c3cd', '#e3e9e8', '#658390'], 'claude-code': ['#854923', '#e3b08d', '#f0dfca', '#ac704a'], codex: ['#74505e', '#d9b1c0', '#efe3e5', '#a07585'] };
const MORE = [['#4c5c33', '#b9c298', '#e6ead8', '#74854f'], ['#574a78', '#c3b8e0', '#e7e3ef', '#8375a8'], ['#75551a', '#d8b490', '#efe4c8', '#a5813a']];
const YOU = ['#70492e', '#f9f5ed', '#e6ddcf', '#70492e'], HOUSE = ['#28231e', '#f9f5ed', '#e6ddcf', '#615548'];
// An agent on another computer has the colour of its program, and lines of its own kind.
const FAR = /^(.+?)-on-./, family = (id) => id.match(FAR)?.[1] || id;
export const ink = (id, i = 0) => INKS[family(id)] || (id === 'user' ? YOU : id === 'simul' ? HOUSE : MORE[Math.max(0, i) % MORE.length]);
export const tint = (id, i) => { const [a, b, c, d] = ink(id, i); return { '--seat': a, '--chalk-seat': b, '--tint': c, '--seat-line': d, '--edge': FAR.test(id) ? 'dashed' : 'solid' }; };

// The sign of each agent, as one drawn line in a square.
const MARKS = { antigravity: 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2Z', 'claude-code': 'M12 2v20M2 12h20M5 5l14 14M19 5 5 19m3-13 8 16M4 16 20 8', codex: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18', simul: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5' };
export const markPath = (id) => MARKS[family(id)] || '';
export const mark = (id, i, name = '') => el('span', { className: 'mark', style: tint(id, i), 'aria-hidden': 'true' }, markPath(id) ? shape('svg', { viewBox: '0 0 24 24', class: 'sign' }, shape('path', { d: markPath(id) })) : id === 'user' ? 'Y' : (name || id)[0].toUpperCase());

export const clock = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`; };
export const span = (ms) => { const t = Math.round(ms / 1000); return ms < 950 ? `${(ms / 1000).toFixed(1)} s` : t < 60 ? `${t} s` : t < 3600 ? `${Math.floor(t / 60)} min${t % 60 && t < 600 ? ` ${t % 60} s` : ''}` : `${Math.floor(t / 3600)} h ${Math.round(t / 60) % 60} min`; };
export const hour = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const day = (t) => { const d = new Date(t), today = new Date(); return d.toDateString() === today.toDateString() ? hour(t) : d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) }); };
export const much = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : (n || 0).toLocaleString());

// Drawn like the rest of the page, with one line and round ends.
const SIGNS = {
  edit: 'M4 20l1-5L16 4l4 4L9 19z M13.5 6.5l4 4', command: 'M4 7l5 5-5 5 M12 18h8', read: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6', search: 'M10.5 4a6.5 6.5 0 1 0 .01 0z M15.5 15.5L20.5 20.5',
  tool: 'M4 5h16v11H10l-5 4v-4H4z', think: 'M5 12h.01 M12 12h.01 M19 12h.01', good: 'M4.5 12.5l5 5L19.5 6.5', bad: 'M6 6l12 12 M18 6L6 18', wait: 'M12 3.5a8.5 8.5 0 1 0 .01 0z M12 7.5v5l3.5 2', step: 'M5 12h13 M13 7l5 5-5 5',
  back: 'M19 12H5m7 7-7-7 7-7', close: 'm6 6 12 12M18 6 6 18', links: 'M8 8l8 8m0-8-8 8 M4 4h4v4H4z M16 4h4v4h-4z M4 16h4v4H4z M16 16h4v4h-4z', options: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4v4m6 2v4m-6 2v4', chat: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 1-2Z',
  filter: 'M3 6h18M6 12h12m-9 6h6', bars: 'M4 20V10m5 10V6m6 14v-7m5 7V4', send: 'M12 19V5m-6 6 6-6 6 6', clock: 'M12 8v5l3 2m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', pause: 'M9 5v14m6-14v14', stop: 'M6 6h12v12H6z', play: 'M7 5l11 7-11 7z', layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5', parts: 'M4 4h16v16H4z M8 8h8m-8 4h8m-8 4h4', plus: 'M12 5v14M5 12h14', next: 'm9 18 6-6-6-6',
};
export const sign = (name, size = 16) => shape('svg', { viewBox: '0 0 24 24', width: size, height: size, class: `sign ${name}`, 'aria-hidden': 'true' }, SIGNS[name].split(' M').map((d, i) => shape('path', { d: i ? `M${d}` : d })));

export const copy = (text) => el('button', { className: 'btn slim', type: 'button', onclick: async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(text); set(b, 'Copied'); } catch { set(b, 'Select it and copy it'); } setTimeout(() => set(b, 'Copy'), 2000); } }, 'Copy');

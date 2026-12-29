// The other computers of the user: those that help this one, and the one that this one helps. Nothing is searched for in
// the network. A computer only comes in with a line of text that somebody carries from one to the other.
import { list } from './story.js';
import { api, copy, day, el, fill, hour, keep, set } from './ui.js';

const NAMES = { antigravity: 'Antigravity', 'claude-code': 'Claude Code', codex: 'Codex' };

export function computers() {
  const wrong = el('p', { className: 'error', role: 'alert' }), all = el('ul', { className: 'mates' }), door = el('div', { className: 'steps' }), helps = el('div', { className: 'steps' });
  const line = el('input', { className: 'field', autocomplete: 'off', spellcheck: false, placeholder: 'simul 4872 …', 'aria-label': 'The line that the other computer shows' });
  const give = el('details', {}, el('summary', {}, 'Let this computer help another one'), el('p', { className: 'soft' }, 'Paste the line that simul ai shows on the other computer. From then on, its projects are copied to this computer while your agents here work on them. Your sign-ins and keys stay here.'));

  // Everything the server says about it comes back as an answer, and as news for this page.
  const act = (what, body = () => ({})) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    set(wrong, '');
    try { update(await api(`computers/${what}`, body())); if (what === 'join') line.value = ''; } catch (err) { set(wrong, err.message); }
    b.disabled = false;
  };
  const button = (name, what, body, className = 'btn slim') => el('button', { className, type: 'button', onclick: act(what, body) }, name);
  give.append(el('div', { className: 'row' }, line, button('Connect', 'join', () => ({ line: line.value }))));

  function one(c) {
    const who = list(c.agents.map((id) => NAMES[id] || id));
    return el('li', { className: `mate ${c.connected ? '' : 'not'}` },
      el('div', { className: 'head' }, el('strong', {}, c.name), el('span', { className: c.connected ? 'ok' : 'no' }, c.connected ? 'Connected' : 'Not connected'), el('span', { className: 'part' }, button('Remove', 'remove', () => ({ id: c.id }), 'link'))),
      el('p', { className: 'soft small' }, c.connected ? `Lends you ${who || 'no agent, because none is installed or switched on there'}.` : `${c.seen ? `Last seen ${day(c.seen)}. ` : ''}Start simul ai there, and it connects by itself.`),
      c.connected && c.old && el('p', { className: 'small' }, 'It has another version of simul ai. Use the same one on both computers.'));
  }

  function update({ computers: there, invitation: i, helps: h, trouble }) {
    keep(all, there.map((c) => ({ key: c.id, sig: JSON.stringify(c), make: () => one(c) })));
    all.hidden = !there.length;
    keep(door, [i ? { key: 'open', sig: i.line, make: () => el('div', {},
      el('ol', {}, el('li', {}, 'Start simul ai on the other computer.'), el('li', {}, 'Open “Let this computer help another one” there, and paste this line:')),
      el('div', { className: 'row' }, el('code', {}, i.line), copy(i.line)),
      el('p', { className: 'soft small' }, `It works once, until ${hour(i.until)}. Whoever has it can connect a computer, so give it to nobody else. `, button('Take it back', 'uninvite', undefined, 'link'))) }
      : { key: 'closed', make: () => el('p', {}, button(there.length ? 'Connect one more' : 'Connect a computer', 'invite')) }]);
    const work = list([...new Set(h.working.map((w) => NAMES[w.agent] || w.agent))]);
    keep(helps, h.main ? [{ key: 'helps', sig: JSON.stringify(h), make: () => el('div', { className: 'mate' },
      el('div', { className: 'head' }, el('strong', {}, `This computer helps ${h.main}`), el('span', { className: h.connected ? 'ok' : 'no' }, h.connected ? 'Connected' : 'Not connected'), el('span', { className: 'part' }, button('Stop helping', 'leave', undefined, 'link'))),
      el('p', { className: 'soft small' }, h.connected ? (work ? `${work} ${h.working.length > 1 ? 'are' : 'is'} at work for it now.` : 'Nobody works for it right now.') : h.trouble || 'simul ai tries to reach it.')) }] : []);
    give.hidden = !!h.main;
    if (trouble) set(wrong, `Other computers cannot reach this one: ${trouble}`);
  }

  const node = el('div', { className: 'others' }, el('h2', {}, 'Other computers'),
    el('p', { className: 'soft' }, 'Agents on another computer of yours can join this team, with the sign-ins that are there. Both computers need simul ai and the same network.'), all, door, helps, give, wrong);
  return { node, update };
}

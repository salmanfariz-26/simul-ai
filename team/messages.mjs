// The post between the agents. A message is only worth something when it changes what the receiver does next, so each
// one goes one of three ways, and it is written down which one it was:
//   live   into the turn that is running right now; the agent reads it before its next step
//   tool   together with the result of the next simul ai tool that the agent uses
//   turn   at the start of its next turn
export const TYPES = ['DIRECT_MESSAGE', 'GROUP_MESSAGE', 'TASK_ASSIGNMENT', 'QUESTION', 'ANSWER', 'HELP_REQUEST', 'FILE_REQUEST', 'INTERFACE_REQUEST', 'INTERFACE', 'DESIGN_PROPOSAL', 'DESIGN_DISAGREEMENT', 'DECISION',
  'REVIEW_REQUEST', 'REVIEW_RESULT', 'BUG_REPORT', 'FIX_REQUEST', 'DEPENDENCY_READY', 'TASK_BLOCKED', 'TASK_COMPLETED', 'STATUS_UPDATE'];
const NAMES = { user: 'the user', simul: 'simul ai' };
const PAST = 40;

export class Post {
  // reach(agent, text): puts a text into the running turn of an agent, and says whether that worked.
  // longest: how many messages the agents may write in one thread before they have to decide.
  constructor({ store, reach, longest = 12 }) {
    Object.assign(this, { store, reach, longest });
    this.waiting = new Map();
    this.flying = new Set(); // on the way into a running turn right now, so that nothing arrives twice
    const { messages } = store.state;
    this.count = Object.keys(messages).length;
    this.threads = Object.values(messages).reduce((n, m) => Math.max(n, +m.thread.slice(1) || 0), 0);
  }

  get messages() { return this.store.state.messages; }
  get ids() { return Object.keys(this.store.state.agents); }
  name(id) { return NAMES[id] || this.store.state.agents[id]?.title || id; }

  // given: these receivers get the text together with their prompt, so it is not sent once more
  // hold: it waits for the prompt of this task, and does not disturb the work on another one
  // optional: a question whose answer is not needed to go on. change: something that counted before is different now.
  // about: the interface that it tells about
  async send({ from, to, type, text, task = null, thread, reply_to = null, priority = 'normal', needs = '', live = true, wait, given = '', hold = null, optional = false, change = false, about = '' }) {
    text = String(text).trim();
    if (!text) throw new Error('The message has no text.');
    const people = to === 'all' || to === 'team' ? this.ids.filter((a) => a !== from) : [].concat(to);
    if (people.includes(from)) throw new Error('This message is to yourself. Send it to a teammate.');
    const wrong = people.find((p) => p !== 'user' && !this.ids.includes(p));
    if (wrong !== undefined || !people.length) throw new Error(`There is no "${wrong ?? to}" in this team. Use one of: ${[...this.ids.filter((a) => a !== from), 'all', 'user'].join(', ')}.`);
    const agent = this.ids.includes(from) && !given, recent = Object.values(this.messages).slice(-PAST);
    if (agent) {
      const same = recent.find((m) => m.from === from && m.text === text && people.every((p) => m.to.includes(p)));
      if (same) throw new Error(`You already sent this as ${same.id}. Go on with your work, the answer comes to you by itself.`);
    }
    const old = reply_to && this.messages[reply_to];
    thread ||= old?.thread || `t${++this.threads}`;
    if (agent && type !== 'ANSWER' && Object.values(this.messages).filter((m) => m.thread === thread && this.ids.includes(m.from)).length >= this.longest) throw new Error('This discussion has gone on long enough. Decide now with what you know, save it with save_decision, and go on with your work.');
    type ||= people.length > 1 ? 'GROUP_MESSAGE' : 'DIRECT_MESSAGE';
    const id = `m${++this.count}`;
    this.store.add('message', { id, from, to: people, kind: type, text, task: task ?? old?.task ?? null, thread, reply_to, priority, needs, ...(hold ? { hold } : {}), ...(optional ? { optional } : {}), ...(change ? { change } : {}), ...(about ? { about } : {}) });
    const m = this.messages[id];
    if (!m) throw new Error('The project is closed.');
    if (given) for (const p of people) this.delivered(m, p, given);
    if (wait) this.waiting.set(id, wait);
    const waiter = old && this.waiting.get(old.id);
    if (waiter && m.answered === null && old.answered === id) { waiter(m); for (const p of people) this.delivered(m, p, 'tool'); return m; }
    if (live && !hold && priority !== 'low') await Promise.all(people.filter((p) => m.delivery[p].state === 'waiting').map(async (p) => {
      const key = `${id} ${p}`;
      this.flying.add(key);
      try { if (await this.reach(p, this.format(m, p), m)) this.delivered(m, p, 'live'); } finally { this.flying.delete(key); }
    }));
    return m;
  }

  delivered(m, agent, how) { if (m.delivery[agent]?.state === 'waiting') this.store.add('delivery', { id: m.id, agent, state: 'delivered', how }); }

  // The messages that an agent has not got yet. From now on they count as delivered.
  take(agent, how = 'tool', task = null) {
    const list = Object.values(this.messages).filter((m) => m.delivery[agent]?.state === 'waiting' && !this.flying.has(`${m.id} ${agent}`) && (!m.hold || m.hold === task));
    for (const m of list) this.delivered(m, agent, how);
    return list;
  }

  // The messages that still need something from an agent.
  open(agent) { return Object.values(this.messages).filter((m) => m.needs && !m.answered && m.to.includes(agent)); }

  answer(from, id, text, more = {}) {
    const q = this.messages[id], old = q && this.messages[q.answered];
    if (!q) return Promise.reject(new Error(`There is no message ${id}.`));
    // Who asked does not need it any more. That is written down, because an open question counts against the run.
    if (q.from === from && q.needs === 'answer' && !q.answered) { this.store.add('settled', { id, by: from }); return Promise.resolve(null); }
    if (!q.to.includes(from)) return Promise.reject(new Error(`Message ${id} was not for you.`));
    if (old?.from === from) return Promise.reject(new Error(`You already answered ${id}: "${old.text.replace(/\s+/g, ' ').slice(0, 300)}". If that was wrong, correct it with send_message.`));
    return this.send({ from, to: q.from === 'simul' ? 'user' : q.from, type: 'ANSWER', text, reply_to: id, priority: 'high', ...more });
  }

  // Asks and waits. Without an answer in time it gives null, and the answer comes later as a message.
  async ask(message, ms, also) {
    let ok;
    const answered = new Promise((r) => { ok = r; });
    const q = await this.send({ type: 'QUESTION', needs: 'answer', priority: 'high', ...message, wait: ok });
    also?.(q);
    const timer = setTimeout(() => ok(null), ms);
    const a = await answered;
    clearTimeout(timer);
    if (!a) this.store.add('expired', { id: q.id });
    this.waiting.delete(q.id);
    return a;
  }

  // Nobody will answer any more, because the project is closed.
  end() { for (const ok of this.waiting.values()) ok(null); }

  format(m, agent) {
    const old = m.reply_to && this.messages[m.reply_to];
    const head = `[${m.id} · ${m.type.toLowerCase().replaceAll('_', ' ')} from ${this.name(m.from)}${m.to.length > 1 ? ' to everyone' : ''}${m.task ? ` · task ${m.task}` : ''}${old ? ` · about ${old.id}: "${old.text.replace(/\s+/g, ' ').slice(0, 80)}"` : ''}]`;
    const foot = m.needs === 'answer' && m.to.includes(agent) ? `\n(${m.optional ? 'An answer would help them.' : 'They need an answer.'} Give it with the simul tool answer_message, id "${m.id}".)` : m.needs === 'action' ? `\n(This needs your action. When it is dealt with, say so with the simul tool answer_message, id "${m.id}".)` : '';
    return `${head}\n${m.text}${foot}`;
  }
}

// What the agents can do for each other while they work. Every one of these changes what somebody does next: it reaches
// a running turn, it starts a turn at a desk, it moves a task, or it is remembered for everyone.
import path from 'node:path';
import { parseJSON } from '../files.mjs';
import { enough, mayCorrect, repair } from './build.mjs';
import * as prompts from './prompts.mjs';
import { readReview } from './review.mjs';
import { covers, OVER } from './tasks.mjs';
import { firstLine, short } from './words.mjs';

const LONGEST = 60000, MANY = 200;

export function handlers(team) {
  const { post, memory, board, repo, settings, store } = team;
  const mate = (who, name) => {
    const id = team.agentId(name);
    if (id === who.agent) throw new Error('That is you. Ask a teammate.');
    if (!team.seats[id]) throw new Error(`There is no "${name}" in this team. Use one of: ${team.agents.filter((a) => a.id !== who.agent).map((a) => a.id).join(', ')}.`);
    return id;
  };
  // The user can keep two agents apart. Then they do not write to each other by themselves, and hear at once what to do instead.
  const apart = (who) => team.agents.map((a) => a.id).filter((id) => id !== who.agent && team.apart(who.agent, id));
  const talk = (who, name) => {
    const id = mate(who, name);
    if (team.apart(who.agent, id)) throw new Error(`The user switched off messages between you and ${team.title(id)}. Decide it yourself from the files and what the team settled, or ask someone else. A mistake in their part can still be reported with report_problem.`);
    return id;
  };
  const task = (who, name) => (team.state.tasks[name] ? name : who.task || null);
  // Whoever is free first, among those who can work now.
  const other = (who, name) => {
    if (name) { const id = talk(who, name); if (team.state.agents[id].state === 'ready') return id; }
    const load = (id) => team.seats[id].desk.jobs.length + (team.seats[id].desk.running ? 1 : 0);
    const id = team.available([who.agent, ...apart(who)]).map((a) => a.id).sort((a, b) => load(a) - load(b))[0];
    if (!id) throw new Error('Nobody else can work now. Solve it as well as you can, and say in your summary what is still open.');
    return id;
  };
  const clean = (p) => path.posix.normalize(String(p).trim().replaceAll('\\', '/').replace(/^(\.?\/)+/, ''));
  // The task that something belongs to: named directly, by one of its files, or by an interface.
  const part = (about) => {
    const id = String(about).match(/\bT\d+\b/i)?.[0].toUpperCase(), name = memory.find(about)?.name, file = clean(about);
    if (team.state.tasks[id]) return team.state.tasks[id];
    const all = board.all.filter((t) => (name ? t.provides?.includes(name) : t.changed.some((f) => f.path === file) || t.files.some((f) => covers(f, file))));
    return all.findLast((t) => !t.merged) || all.at(-1);
  };
  // How a message got to its receivers, in words.
  const way = (m) => Object.entries(m.delivery).filter(([id]) => id !== 'user').map(([id, d]) => `${team.title(id)} ${d.how === 'live' ? 'has it now, in the middle of the work' : d.state === 'delivered' ? 'has it' : 'gets it with the next step'}`).join('. ') || 'The user can see it';

  // A whole folder: only copies and their names, so that trying things together takes one step instead of many. Of a
  // teammate it is what they changed, because everything else is in the folder of whoever asks already.
  const folder = async (who, inside, { ref, id, where }) => {
    if (team.seats[who.agent].work.agent.far) throw new Error('You work on another computer, so copies would not reach you. Ask for one file at a time.');
    const all = (id ? (await repo.changed(await repo.common('main', ref), ref)).filter((f) => f.status !== 'deleted').map((f) => f.path) : await repo.files(ref)).filter((f) => f.startsWith(inside)), some = all.slice(0, MANY), odd = [];
    if (!all.length) return `Nothing in ${inside || 'the project'} is different from what you have. It comes from ${where}.`;
    if (id) await post.send({ from: who.agent, to: id, type: 'FILE_REQUEST', text: `${inside || './'} with ${some.length} ${some.length === 1 ? 'file' : 'files'} (taken from the workspace by simul ai)`, task: who.task, given: 'simul' });
    for (const f of some) { const text = await repo.read(ref, f); if (text === null || text.includes('\0')) odd.push(f); else await repo.lend(id || 'main', f, text); }
    return `Copies from ${where} are at ${path.join(repo.copies, id || 'main')}\n(Only for reading. Copy them with one command into a temporary folder, put your files beside them, and try both together there.)\n${some.filter((f) => !odd.includes(f)).join('\n')}${odd.length ? `\nNot copied, because these are no text files: ${odd.join(', ')}` : ''}${all.length > MANY ? `\n${all.length - MANY} more were left out. Ask for a smaller folder.` : ''}`;
  };

  return {
    async send_message(who, { to, text, task: about, reply_to, type, priority }) {
      const all = /^(all|team|everyone)$/i.test(to), left = all ? apart(who) : [], others = team.agents.map((a) => a.id).filter((id) => id !== who.agent && !left.includes(id));
      if (left.length && !others.length) talk(who, left[0]);
      const m = await post.send({ from: who.agent, to: left.length ? others : all ? 'all' : /^user$/i.test(to) ? 'user' : talk(who, to), text, task: task(who, about), reply_to, type, priority });
      return `Sent as ${m.id}. ${way(m)}.${left.length ? ` ${left.map((id) => team.title(id)).join(' and ')} did not get it, because the user switched off messages between you.` : ''}`;
    },

    async receive_messages(who) {
      const news = post.take(who.agent, 'tool', who.task), open = post.open(who.agent).filter((m) => !news.includes(m) && !team.asking.has(m.id));
      if (!news.length && !open.length) return 'There is nothing new for you.';
      return [...news, ...open].map((m) => post.format(m, who.agent)).join('\n\n');
    },

    // The question goes into the running work of the other one. When no answer comes from there soon, or the other one
    // is not working right now, the desk answers from the real files. The asker waits, but never forever.
    async ask_agent(who, { to, question, task: about, optional = false }) {
      const id = talk(who, to), other = team.state.agents[id];
      if (other.state !== 'ready') return `${other.title} cannot answer now: ${other.hint} Decide it yourself from the files and what the team settled, and write it down with save_decision.`;
      if (optional && team.budget.at('save')) return 'Most of the budget of this run is used, so questions that you can do without are left out. Decide it yourself from the files and what the team settled, and write it down with save_decision when it matters for others.';
      let timer;
      const atDesk = (q) => {
        if (q.answered || team.asking.has(q.id)) return;
        const own = !!team.seats[id].work.session;
        team.answerAtDesk(id, q, prompts.question({ text: post.format(q, id), own }), { commit: () => (own ? team.peek(id) : 'main') });
      };
      let asked;
      const a = await post.ask({ from: who.agent, to: id, text: question, task: task(who, about), optional }, settings.askMs, (q) => {
        asked = q;
        if (q.delivery[id].state === 'delivered') timer = team.later(settings.liveMs, () => atDesk(q)); else { post.delivered(q, id, 'turn'); atDesk(q); }
      });
      if (a) { clearTimeout(timer); return `${other.title} answers:\n${a.text}`; }
      return `${other.title} has not answered yet. The answer comes to you as a message. Go on with something that does not depend on it. If you do not need it any more, say so with answer_message, id "${asked.id}".`;
    },

    async answer_message(who, { id, text }) {
      const m = await post.answer(who.agent, id, text), q = post.messages[id];
      if (!m) return `Your question ${id} is closed.`;
      // What the desk promises, the workplace has to know.
      if (who.seat === 'desk' && team.seats[who.agent].work.session && q.type === 'QUESTION') await post.send({ from: 'simul', to: who.agent, type: 'STATUS_UPDATE', priority: 'low', task: q.task, text: `At your desk you just told ${post.name(q.from)}: "${text.slice(0, 1500)}" (The question was: "${q.text.replace(/\s+/g, ' ').slice(0, 200)}")` });
      return `${post.name(m.to[0])} has your answer.`;
    },

    async share_interface(who, { name, content, task: about }) {
      const i = memory.share({ name, text: content, by: who.agent, task: task(who, about) });
      if (i.same) return `Version ${i.version} of "${i.name}" says exactly this already.`;
      // Now it is known who builds this, also when the plan did not say it: those who use it wait for that part.
      const mine = board.all.filter((t) => t.owner === who.agent && !t.merged && !OVER.test(t.state)), maker = mine.find((t) => t.uses.includes(i.name)) || mine.find((t) => t.id === team.seats[who.agent].work.task);
      if (maker && !maker.provides?.includes(i.name)) store.add('task', { id: maker.id, provides: [...(maker.provides || []), i.name] });
      // Those who build against it get it at once: the readers of an older version, and those whose task needs it.
      const users = board.all.filter((t) => t.owner !== who.agent && !OVER.test(t.state) && t.uses.includes(i.name)).map((t) => t.owner), people = [...new Set([...i.outdated, ...users])];
      if (people.length) await post.send({ from: who.agent, to: people, type: 'INTERFACE', task: i.task, priority: 'high', about: i.name, change: i.version > 1, text: i.version > 1 ? `The interface "${i.name}" changed. Version ${i.version} is valid from now on, so check what you already built on it:\n${content}\n\nBefore it was:\n${i.before}` : `The interface "${i.name}" is settled:\n${content}` });
      for (const p of people) memory.read(i.name, p);
      return `"${i.name}" is version ${i.version} now.${people.length ? ` ${people.map((p) => team.title(p)).join(' and ')} got it.` : ''}`;
    },

    // Finished or not, the newest version comes straight out of the workspace, without a turn of anybody.
    async request_file(who, { path: file, from }) {
      const p = clean(file), t = part(p), id = from ? mate(who, from) : t && t.owner !== who.agent && !t.merged ? t.owner : null;
      const own = id && team.seats[id].work.saved, ref = own ? await team.peek(id) : 'main';
      const where = own ? `the workspace of ${team.title(id)}, as it is now` : 'the common version';
      const text = await repo.read(ref, p);
      if (text === null) {
        const all = await repo.files(ref), inside = p === '.' ? '' : `${p.replace(/\/$/, '')}/`;
        if (all.some((f) => f.startsWith(inside))) return folder(who, inside, { ref, id: own && id, where });
        const alike = all.filter((f) => path.posix.basename(f) === path.posix.basename(p));
        throw new Error(`There is no "${p}" in ${where}. ${alike.length ? `Did you mean ${alike.join(' or ')}?` : `It has: ${all.slice(0, 60).join(', ') || 'no files'}`}`);
      }
      if (id) await post.send({ from: who.agent, to: id, type: 'FILE_REQUEST', text: `${p} (taken from the workspace by simul ai)`, task: who.task, given: 'simul' });
      const seat = team.seats[who.agent][who.seat], key = `file:${p}@${(await repo.versions(ref, [p]))[p]}`;
      // It has exactly this text already. Whoever lost it asks once more and gets it.
      if (text.includes('\0')) return `${p} is not a text file (${text.length} bytes).`;
      // An agent on another computer cannot see this folder. It gets the text, like before.
      const copy = team.seats[who.agent].work.agent.far ? '' : await repo.lend(own ? id : 'main', p, text).catch(() => ''), use = copy ? `A copy to try things with is at ${copy}\n(Only for reading. Copy it with a command to where you need it, best into a temporary folder. In your own folder it would become a part of your work.)\n` : '';
      if (seat.has(key) && text.length > 400) { seat.forgets(key); return `${p} from ${where} is unchanged since you got it in this conversation. Ask once more if you need the text again.\n${use}`; }
      seat.learn(key);
      return `${use}${p} from ${where}:\n${text.length > LONGEST ? `${text.slice(0, LONGEST)}\n(The rest is left out, the file has ${text.length} characters.)` : text}`;
    },

    async get_finished_work(who) {
      const r = await repo.update(who.agent);
      if (!r.ok) return `The finished work of the others changed the same lines as you. In these files both versions stand between <<<<<<< and >>>>>>> now, yours is the upper one: ${r.conflicts.join(', ')}. Bring them together so that both still do what they were made for, and leave no markers behind.`;
      if (r.files.length) store.add('took', { agent: who.agent, files: r.files.length });
      return r.files.length ? `This came into your folder: ${r.files.join(', ')}` : 'You already have everything that is finished.';
    },

    async request_review(who, { question, files = [], to }) {
      const id = other(who, to), commit = await team.peek(who.agent), base = await repo.common('main', commit);
      const all = await repo.changed(base, commit), some = all.filter((f) => files.map(clean).some((x) => covers(x, f.path))), changed = some.length ? some : all;
      if (!changed.length) throw new Error('There is nothing to look at yet. No file in your folder is different from the common version.');
      const v = await repo.versions(commit, changed.map((f) => f.path)), list = changed.map((f) => ({ ...f, version: v[f.path] }));
      const diff = await repo.diff(base, commit, { paths: list.map((f) => f.path) }), from = team.title(who.agent), about = who.task;
      const q = await post.send({ from: who.agent, to: id, type: 'REVIEW_REQUEST', text: question, task: about, given: 'turn' });
      team.aside(async () => {
        const r = await team.desk(id, prompts.review({ t: null, author: from, commit, files: list, diff: diff.length > LONGEST ? `${diff.slice(0, LONGEST)}\n(The rest is too long. Read the files in the folder.)` : diff, question }), { commit, task: about, what: `looking at the work of ${from}`, priority: 6 });
        if (team.stopping) return;
        if (r.status !== 'done') return void await post.send({ from: 'simul', to: who.agent, text: `${team.title(id)} could not look at your work. The check at the end of your task happens anyway.`, task: about, reply_to: q.id });
        const o = readReview(r.text, list), bad = o.issues.filter((i) => i.severity !== 'minor');
        const text = o.status === 'VERIFICATION_FAILED' ? r.text : o.issues.length ? o.issues.map((i, n) => `${n + 1}. [${i.severity}] ${i.file}${i.line ? `:${i.line}` : ''} ${i.description}${i.recommendation ? ` Suggestion: ${i.recommendation}` : ''}`).join('\n') : `I found nothing wrong.${o.notChecked.length ? ` Not checked: ${o.notChecked.join('; ')}` : ''}`;
        await post.send({ from: id, to: who.agent, type: 'REVIEW_RESULT', text, task: about, reply_to: q.id, priority: 'high', needs: bad.length ? 'action' : '' });
      });
      return `${team.title(id)} looks at it now. Go on with your work, the result comes to you as a message.`;
    },

    // In an unfinished part the owner has to deal with it before the task can end. In a finished part it becomes a new
    // task, and the tests of the one who found it wait for that.
    async report_problem(who, { about, problem, severity = 'major' }) {
      const t = part(about);
      if (!t) throw new Error(`"${about}" belongs to nobody. These are the parts: ${board.all.map((x) => `${x.id} ${x.title} (${x.files.join(', ') || 'no files named'})`).join('; ') || 'none yet'}.`);
      const mine = team.state.tasks[who.task], from = team.title(who.agent);
      if (t.owner === who.agent && !t.merged) throw new Error(`${t.id} is your own part. Fix it there.`);
      if (!t.merged) {
        const m = await post.send({ from: who.agent, to: t.owner, type: 'BUG_REPORT', text: `Problem in ${t.id} ${t.title} (${severity}): ${problem}`, task: t.id, needs: 'action', priority: 'high' });
        return `${team.title(t.owner)} ${m.delivery[t.owner].how === 'live' ? 'has it now' : 'gets it with the next step'}, and has to deal with it before ${t.id} counts as finished.`;
      }
      if (!mayCorrect(team, t)) { team.tell(`${from} found a problem in ${t.id} ${t.title}, and it stays open: ${firstLine(problem, 200)}`, { agent: who.agent, level: 'warn' }); throw new Error(`${enough(team)} ${t.id} had that, so this stays open and the user is told. Go on without it.`); }
      const id = await repair(team, { task: t, from: who.agent, problem, severity, waiting: who.seat === 'work' ? mine : null });
      return `${t.id} is finished already, so ${team.title(t.owner)} gets this as the new task ${id}. ${mine && who.seat === 'work' ? 'Your part is tested again when that is done, so do not work around it.' : ''}`.trim();
    },

    async request_assistance(who, { problem, tried, to }) {
      const id = other(who, to), from = team.title(who.agent);
      const a = await post.ask({ from: who.agent, to: id, type: 'HELP_REQUEST', text: `${problem}${tried ? `\nAlready tried: ${tried}` : ''}`, task: who.task, given: 'turn' }, settings.askMs, (q) => {
        team.answerAtDesk(id, q, prompts.help({ from, problem, tried }), { commit: () => team.peek(who.agent), what: `helping ${from}`, priority: 8 });
      });
      return a ? `${team.title(id)} says:\n${a.text}` : `${team.title(id)} is still looking for the cause. The answer comes to you as a message. Go on with something else until then.`;
    },

    async update_task(who, { status, note }) {
      const t = team.state.tasks[who.task], blocked = status === 'blocked';
      if (!t) throw new Error('You are not working on a task now.');
      store.add('task', { id: t.id, note: blocked ? `Blocked: ${note}` : note });
      const people = blocked ? team.agents.map((a) => a.id).filter((id) => id !== who.agent && !team.apart(who.agent, id)) : [...new Set(board.all.filter((o) => o.owner !== who.agent && !OVER.test(o.state) && (o.needs.includes(t.id) || o.uses.some((n) => t.provides?.includes(n)))).map((o) => o.owner))];
      if (people.length) await post.send({ from: who.agent, to: people, type: blocked ? 'TASK_BLOCKED' : 'STATUS_UPDATE', text: `${t.id} ${t.title}: ${note}`, task: t.id, priority: blocked ? 'high' : 'low' });
      return blocked ? 'The others know it now. If you know who can solve it, ask with ask_agent or request_assistance. If nobody can, take the simplest way that works, and write it down with save_decision.' : people.length ? `${people.map((p) => team.title(p)).join(' and ')} will see it with the next step.` : 'Noted.';
    },

    async save_decision(who, { title, decision, reason }) {
      const n = memory.save({ kind: 'decision', title, text: decision, why: reason, by: who.agent, task: who.task });
      if (n.same) return 'The team has already decided exactly this.';
      if (n.against) {
        if (n.against.by === 'user') { memory.drop(n.id, 'The user decided it differently.'); return `The user decided this: ${n.against.text}. That counts.`; }
        team.aside(() => settle(team, n, n.against));
        return `${post.name(n.against.by)} decided differently: "${n.against.text}"${n.against.reason ? ` Because: ${n.against.reason}` : ''} ${post.name(n.against.by)} is asked about your reason now, and the result comes to you as a message. Until then the first decision counts.`;
      }
      await post.send({ from: who.agent, to: 'all', type: 'DECISION', text: `Decided: ${title}: ${decision}${reason ? ` Because: ${reason}` : ''}`, task: who.task });
      return 'Written down. The others know it.';
    },

    async get_project_status(who) {
      const agents = team.agents.map((a) => { const s = team.state.agents[a.id], d = Object.entries(s.doing).map(([, x]) => `${x.what}${x.task ? ` (${x.task})` : ''}`); return `- ${s.title}: ${s.state === 'ready' ? d.join(', ') || 'free' : `not available. ${s.hint}`}`; });
      const tasks = board.all.map((t) => `- ${t.id} ${t.title}: ${t.merged ? 'finished and merged' : t.state.toLowerCase().replaceAll('_', ' ')}, ${team.title(t.owner)}${t.why ? `. ${t.why}` : ''}${t.files.length ? ` Files: ${t.files.join(', ')}` : ''}`);
      const left = apart(who).map((id) => team.title(id));
      return `The team:\n${agents.join('\n')}${left.length ? `\nThe user switched off messages between you and ${left.join(' and ')}.` : ''}\n\nThe tasks:\n${tasks.join('\n') || '- none yet'}`;
    },

    async get_shared_decisions(who, { about }) { return memory.search(about, who.agent); },
  };
}

// Two decisions about the same thing. The author of the first one hears the reason for the other. When the two do not
// agree, somebody who was not part of it decides, and until then the first one counts.
async function settle(team, fresh, old) {
  const { memory, post } = team, ask = (id, extra) => team.desk(id, prompts.decide({ title: old.title, old: { ...old, name: team.title(old.by) }, fresh: { ...fresh, name: team.title(fresh.by) }, ...extra }), { what: 'settling a decision', priority: 9 }).then((r) => (r.status === 'done' ? parseJSON(r.text) : null));
  let yes = false, because = 'It was decided first, and nobody could settle it.';
  const can = (id) => team.available().some((a) => a.id === id);
  if (can(old.by)) {
    const q = await post.send({ from: fresh.by, to: old.by, type: 'DESIGN_DISAGREEMENT', text: `${old.title}: ${fresh.text} instead of ${old.text}${fresh.reason ? ` Because: ${fresh.reason}` : ''}`, given: 'turn' });
    const a = await ask(old.by);
    if (a) { yes = a.agree === true; because = String(a.because || because); await post.send({ from: old.by, to: fresh.by, type: 'ANSWER', text: `${yes ? 'Agreed' : 'I do not agree'}. ${because}`, reply_to: q.id, given: 'turn' }); }
  }
  const third = !yes && team.available([old.by, fresh.by])[0];
  if (third) { const a = await ask(third.id, { against: because }); if (/^(old|new)$/.test(a?.choice)) { yes = a.choice === 'new'; because = String(a.because || because); } }
  if (team.stopping) return;
  if (yes) memory.settle(fresh.id); else memory.drop(fresh.id, because);
  await post.send({ from: 'simul', to: 'all', type: 'DECISION', priority: 'high', change: yes, text: `Settled: ${old.title}: ${yes ? `${fresh.text} (no longer: ${old.text})` : `${old.text} stays (not: ${fresh.text})`}. Because: ${because}` });
}

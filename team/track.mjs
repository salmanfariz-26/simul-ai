// What became of every message: whether it was asked for, arrived, was answered by the right agent about the right
// question, in time, and back to the one who needed it. Worked out from the state and from nothing else. What the
// agents say about it does not count.
import { alike } from './words.mjs';

export const KINDS = {
  info: 'Informational', optional: 'Optional question', required: 'Required question', blocking: 'Blocking dependency', interface: 'Interface request', review: 'Review request', correction: 'Correction request', critical: 'Critical requirement change',
};
// The steps that are written down for each one, and the last of them is its state.
export const STATES = {
  created: 'Created', queued: 'Queued', delivered: 'Delivered', acknowledged: 'Acknowledged', answered: 'Answered', resolved: 'Resolved', expired: 'Expired', cancelled: 'Cancelled', superseded: 'Superseded', unresolved: 'Unresolved',
};
const ASKS = /^(QUESTION|HELP_REQUEST|INTERFACE_REQUEST)$/, GONE = /^(CANCELLED|SKIPPED)$/;

export function kindOf(m, s) {
  const { type } = m, isAgent = (id) => Object.hasOwn(s.agents, id);
  if (ASKS.test(type)) return m.optional ? 'optional' : type === 'HELP_REQUEST' ? 'blocking' : type === 'INTERFACE_REQUEST' || Object.keys(s.interfaces).some((n) => m.text.toLowerCase().includes(n.toLowerCase())) ? 'interface' : 'required';
  if (type === 'TASK_BLOCKED') return 'blocking';
  if (type === 'REVIEW_REQUEST') return 'review';
  if (/^(BUG_REPORT|FIX_REQUEST)$/.test(type) || (type === 'REVIEW_RESULT' && (m.needs === 'action' || !m.reply_to))) return 'correction';
  if (m.change) return 'critical';
  if (m.from === 'user' && !m.reply_to) return m.needs === 'answer' ? 'required' : 'critical';
  return m.needs && isAgent(m.from) ? 'required' : 'info';
}

// Everything that was sent to an agent in the last run.
export function communication(s) {
  const { run } = s, none = { list: [], strays: [], open: [], meaningful: 0, required: { asked: 0, resolved: 0 }, ok: null };
  if (!run) return none;
  const isAgent = (id) => Object.hasOwn(s.agents, id), going = /^(running|paused)$/.test(run.state), all = Object.values(s.messages).filter((m) => m.at >= run.started);
  const turns = run.history, work = turns.filter((h) => h.seat === 'work'), merged = (id, from = 0) => s.merges.find((m) => m.ok && m.task === id && m.at >= from);

  const list = all.filter((m) => m.to.some(isAgent)).map((m) => {
    const kind = kindOf(m, s), to = m.to.filter(isAgent), steps = [], wrong = [], task = s.tasks[m.task], step = (state, at) => steps.push({ state, at });
    const x = { id: m.id, from: m.from, to: m.to, type: m.type, kind, text: m.text, task: m.task || null, at: m.at, between: isAgent(m.from), late: false, wrong, steps };
    const end = (state, ok, why = '', at = null) => {
      if (at !== null) step(state, at);
      // The same moment can belong to several steps. Then they stay in the order in which they follow from each other.
      steps.sort((a, b) => a.at - b.at);
      return Object.assign(x, { state, ok, why });
    };
    step('created', m.at);
    const got = to.map((id) => m.delivery[id]).filter((d) => d?.state === 'delivered'), there = got.length === to.length, arrived = there ? Math.max(...got.map((d) => d.at ?? m.at)) : null;
    if (arrived !== m.at) step('queued', m.at);
    if (there) step('delivered', arrived);
    // Seen counts when a turn that had it came to its end.
    const seen = there && to.map((id) => turns.find((h) => h.agent === id && h.to >= arrived && h.status === 'done')?.to);
    if (seen && seen.every(Boolean)) step('acknowledged', Math.max(...seen));
    if (m.expired) step('expired', m.expired);
    const far = going ? steps.findLast((q) => /queued|delivered|acknowledged|expired/.test(q.state))?.state || 'created' : null;

    // ---- it asks for an answer ----
    if (/^(optional|required|interface)$/.test(kind) || m.type === 'HELP_REQUEST') {
      const replies = all.filter((a) => a.reply_to === m.id && a.type !== 'STATUS_UPDATE' && a.from !== m.from);
      let a = null;
      for (const r of replies) {
        const why = r.from === 'simul' ? 'nobody' : !m.to.includes(r.from) ? 'unintended' : !r.to.includes(m.from) ? 'misdirected' : a ? 'duplicate' : '';
        if (why) wrong.push({ id: r.id, from: r.from, why }); else a = r;
      }
      const optional = kind === 'optional';
      if (!a) {
        if (m.answered === m.from) return end('cancelled', true, 'Who asked did not need it any more.', run.ended || m.at);
        const next = all.find((q) => q.at > m.at && q.from === m.from && ASKS.test(q.type) && q.to.some((id) => m.to.includes(id)) && alike(q.text, m.text));
        if (next) return end('superseded', true, `It was asked again as ${next.id}.`, next.at);
        if (task && GONE.test(task.state)) return end('cancelled', true, 'The part that needed it fell away.', task.ended || m.at);
        if (far) return end(far, optional ? true : null);
        const why = wrong.length ? { nobody: 'The one who was asked could not answer.', unintended: 'Only somebody else answered.', misdirected: 'The answer went to somebody else.', duplicate: '' }[wrong[0].why] : there ? 'Nobody answered.' : 'It did not arrive.';
        return m.expired || optional ? end('expired', optional, why, m.expired ? null : run.ended) : end('unresolved', false, why, run.ended);
      }
      step('answered', a.at);
      if (m.from === 'user') return end('resolved', true, '', a.at);
      // The work that needed the answer: the last time that the one who asked built on this part.
      const back = a.delivery[m.from], last = m.task && work.findLast((h) => h.agent === m.from && h.task === m.task), until = last ? last.to || Infinity : Infinity;
      if (back?.state !== 'delivered') return going ? end('answered', null) : end('answered', optional, 'The answer did not come back to the one who asked.', null, x.late = true);
      if (back.at > until) { x.late = true; return end('answered', optional || (going ? null : false), 'The answer came when the part that needed it was finished.'); }
      if (!task) return end('resolved', true, '', back.at);
      const done = merged(m.task, m.at);
      return done ? end('resolved', true, '', Math.max(done.at, back.at)) : end('answered', going ? null : optional, 'The part that needed the answer was not finished.');
    }

    // ---- it asks for something to be done ----
    if (kind === 'blocking' || kind === 'correction') {
      const said = all.find((a) => a.reply_to === m.id && m.to.includes(a.from)), done = merged(m.task, m.at), at = said?.at ?? done?.at;
      if (at) return end('resolved', true, '', at);
      if (task && GONE.test(task.state)) return end('cancelled', true, 'The part fell away.', task.ended || m.at);
      return far ? end(far, null) : end('unresolved', false, kind === 'blocking' ? 'Nobody solved it.' : 'It was not corrected.', run.ended);
    }
    if (kind === 'review') {
      const after = s.reviews.filter((r) => r.at >= m.at && r.task === m.task && !r.carried), own = after.find((r) => m.to.includes(r.by)), said = all.find((a) => a.reply_to === m.id && m.to.includes(a.from)), at = own?.at ?? said?.at;
      if (at) return end('resolved', true, '', at);
      if (after.length) return end('superseded', true, 'Somebody else reviewed it.', after[0].at);
      if (task && GONE.test(task.state)) return end('cancelled', true, 'The part fell away.', task.ended || m.at);
      return far ? end(far, null) : end('unresolved', false, 'There was no review.', run.ended);
    }

    // ---- it tells something ----
    if (!there) {
      const lacks = to.filter((id) => m.delivery[id]?.state !== 'delivered');
      const missed = lacks.filter((id) => work.some((h) => h.agent === id && h.from > m.at && (!m.hold || h.task === m.hold)));
      const old = kind === 'critical' && m.about ? lacks.filter((id) => Object.values(s.tasks).some((t) => t.owner === id && t.merged && t.uses?.includes(m.about))) : [];
      if (going) return end(far, null);
      if (missed.length) return end('unresolved', false, `${missed.map((id) => s.agents[id].title).join(' and ')} went on building without it.`, run.ended);
      if (old.length) return end('unresolved', false, `The part of ${old.map((id) => s.agents[id].title).join(' and ')} was finished before, with the older version.`, run.ended);
      x.late = true;
      return end('expired', true, 'It came when the receiver had finished building, so nobody needed it any more.', run.ended);
    }
    return kind === 'critical' ? end('resolved', true, '', arrived) : end(steps.findLast((q) => /delivered|acknowledged/.test(q.state)).state, true);
  });

  // An answer to a question that does not exist.
  const strays = all.filter((m) => m.type === 'ANSWER' && isAgent(m.from) && !s.messages[m.reply_to]).map((m) => ({ id: m.id, from: m.from, to: m.to }));
  const needs = list.filter((x) => /^(required|blocking|interface)$/.test(x.kind)), open = list.filter((x) => x.ok === false);
  const meaningful = list.filter((x) => x.between && (/^(optional|required|blocking|interface|correction|critical)$/.test(x.kind) ? x.state === 'resolved' : x.type === 'INTERFACE' && x.state === 'acknowledged')).length;
  return { list, strays, open, meaningful, required: { asked: needs.length, resolved: needs.filter((x) => x.state === 'resolved').length }, ok: going ? null : !open.length && meaningful > 0 };
}

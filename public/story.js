// Turns what happened in a project into words and pictures for people. Only plain functions, without a page, so that
// they can be tested, and so that nothing is ever shown that did not really happen.
export const short = (x, n = 140) => { x = String(x ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x; };
// A message of several lines in one line. A line that ends without a sign gets a full stop.
export const line = (x, n = 140) => short(String(x ?? '').replace(/^\s*[-*]\s+/gm, '').replace(/([^\s.!?:;,])[^\S\n]*\n\s*(?=\S)/g, '$1. '), n);
const big = (x) => (x ? x[0].toUpperCase() + x.slice(1) : '');
export const low = (x) => (x ? x[0].toLowerCase() + x.slice(1) : '');
export const list = (x) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x.at(-1)}`);
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// How many tokens to offer when the budget is used up: what the rest is likely to need, and a quarter more, because
// nobody knows beforehand what has to be corrected.
export const allowance = (s, usual) => { const need = s.run?.saved?.budget?.forecast?.tokens; return need ? Math.ceil(need * 1.25 / 1e4) * 1e4 : usual; };

export const nameOf = (s, id) => ({ user: 'You', simul: 'simul ai', all: 'everyone' })[id] || s.agents?.[id]?.title || id;
export const names = (s, ids) => list([].concat(ids).map((id) => (id === 'user' ? 'you' : nameOf(s, id))));
export const taskName = (s, id) => (s.tasks?.[id]?.title ? `${id} ${s.tasks[id].title}` : id || '');

// ---- tasks and phases ----

const TASK = { CREATED: 'Planned', PENDING: 'Waits', BLOCKED: 'Waits', READY: 'Up next', RUNNING: 'Being built', AWAITING_REVIEW: 'Waits for a reviewer', REVIEWING: 'Being reviewed', CHANGES_REQUIRED: 'Needs a change', RETRYING: 'Being fixed', VERIFYING: 'Being tested', VERIFIED: 'Approved', FAILED: 'Not finished', CANCELLED: 'Cancelled', SKIPPED: 'Skipped' };
export const stateWord = (state) => TASK[state] || state;
// over: nobody is at work any more.
const lacking = (t) => !!t.verdict && t.verdict.commit === t.commit && !t.verdict.full;
export const taskWord = (t, over) => (t.merged ? 'Finished' : over && !/FAILED|CANCELLED|SKIPPED/.test(t.state) ? 'Not finished yet' : t.state === 'BLOCKED' && t.needs?.length ? `Waits for ${list(t.needs)}` : t.state === 'VERIFIED' && lacking(t) ? 'Goes on without all reviews' : stateWord(t.state));
export const taskTone = (t, over) => (t.merged ? (lacking(t) ? 'lacks' : 'good') : /FAILED|CANCELLED/.test(t.state) ? 'bad' : !over && /RUNNING|RETRYING|REVIEWING|VERIFYING|CHANGES_REQUIRED/.test(t.state) ? 'busy' : 'wait');

// What all reviews of the version that a part has now say together. Only "full" is a complete independent review. A
// verdict about an older version says nothing about this one.
const VERDICT = { APPROVED: 'Fully reviewed', APPROVED_WITH_EXCEPTIONS: 'Approved, reviews missing', PARTIALLY_VERIFIED: 'Only partly checked', SELF_REVIEWED: 'Checked only by its author', CHANGES_REQUIRED: 'A change is wanted', VERIFICATION_FAILED: 'No review that counts' };
export function verdict(t, s) {
  const v = t.verdict;
  if (!v || v.commit !== t.commit) return null;
  const word = v.full ? VERDICT.APPROVED : v.state === 'APPROVED' ? VERDICT.APPROVED_WITH_EXCEPTIONS : VERDICT[v.state] || v.state;
  return { word, full: !!v.full, tone: v.full ? 'good' : /^(CHANGES_REQUIRED|VERIFICATION_FAILED)$/.test(v.state) ? 'bad' : 'wait', text: v.text || (v.full ? `${count(v.by.length, 'approval')}, from ${names(s, v.by)}. ${v.need > 1 ? `${v.need} were` : 'One was'} asked for.` : '') };
}

// What the board shows as work. A question that was only answered is a conversation, and nothing was built for it.
export const parts = (s) => Object.values(s.tasks || {}).filter((t) => !t.chat || t.changed?.length);

// Which model of the agent does a part, when it is not the usual one.
export const uses = (t) => (t.level ? `It uses its ${t.level === 'small' ? 'lighter' : 'stronger'} model for this: ${t.model}.` : '');
// Which of the four steps are done: built, tested, reviewed, part of the project. After a change it begins again.
export const progress = (t) => (t.merged ? 4 : { VERIFYING: 1, AWAITING_REVIEW: 2, REVIEWING: 2, VERIFIED: 3 }[t.state] || 0);

const PHASES = { proposals: 'Proposals', comparison: 'Comparison', plan: 'Plan', build: 'Build', final: 'Final check', positions: 'Positions', debate: 'Debate', conclusion: 'Conclusion', competition: 'Competition' };
const planned = ['plan', 'build', 'final'], WAYS = { team: ['proposals', 'comparison', ...planned], trio: planned, checked: planned, duo: planned, solo: ['build'], pair: ['build'], direct: ['build'], debate: ['positions', 'debate', 'conclusion'], compete: ['competition', 'comparison', 'build'] };
export const WAY = { auto: 'Automatic', team: 'Team development', trio: 'Three in parallel', checked: 'Two in parallel and a reviewer', duo: 'Two in parallel', solo: 'One developer', debate: 'Debate', pair: 'Builder and reviewers', compete: 'Competition', direct: 'One agent' };

export function phases(run) {
  if (!run) return [];
  const plan = WAYS[run.way?.name || run.mode] || [], seen = run.seen || [], order = Object.keys(PHASES);
  const all = [...new Set([...seen.filter((p) => !plan.includes(p) && order.indexOf(p) < order.indexOf(plan[0])), ...plan, ...seen])], now = all.indexOf(run.phase), over = !/running|paused/.test(run.state);
  return all.filter((p) => !over || seen.includes(p)).map((p) => { const i = all.indexOf(p); return { id: p, title: PHASES[p] || p, at: over || i < now ? 'past' : i === now ? 'now' : 'next' }; });
}

export const RUN = { running: 'Working', paused: 'Paused', done: 'Finished', incomplete: 'Not finished', failed: 'Did not work', stopped: 'Stopped' };

// Finished means that the run came to its end. Only "verified" means that nothing is open. built: something was made, so
// there is something to verify. Projects of older versions do not say it, and then nothing is claimed.
export const proofWord = (proof, built) => (proof === 'verified' ? { word: 'Finished and verified', tone: 'good' } : proof === 'finished' ? { word: 'Finished, not fully verified', tone: 'wait' } : built ? { word: 'Finished', tone: 'wait' } : { word: 'Finished. Nothing was built, so there is nothing to verify', tone: 'good' });
const built = (s) => (s.merges || []).some((m) => m.ok && m.files?.length);
export const ending = (s) => (s.run.state === 'done' ? proofWord(s.run.proof, built(s)) : null);

// ---- what an agent does ----

const SIGNS = { edit: ['edit', 'Writing'], command: ['command', 'Running'], read: ['read', 'Reading'], search: ['search', 'Searching:'], tool: ['tool', 'Using'], web: ['search', 'Reading'] };
export function doing(d, s) {
  if (d.now) { const [sign, verb] = SIGNS[d.now.kind] || ['tool', 'Using']; return { text: `${verb} ${short(d.now.title, 120)}`, sign }; }
  const what = d.what || 'working', name = d.task && taskName(s, d.task);
  return { text: big(!name ? what : what.includes(d.task) ? what.replace(d.task, name) : /^(answering|helping|debating|taking|making|comparing|fitting|settling)/.test(what) ? what : `${what} ${name}`), sign: 'think' };
}

const AWAY = { limit: 'Plan limit reached', signin: 'Not signed in', broken: 'Not working', missing: 'Not installed', key: 'No key saved', old: 'Too old', paid: 'Would cost money', unknown: 'Not known', offline: 'Not connected', nobox: 'Cannot be locked here' };
export const awayWord = (state, kept) => (kept ? 'Leaves the rest to you' : AWAY[state] || 'Ready');
export const amount = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)} million` : n.toLocaleString('en-US'));

// Which model really answered, and how that is known. from: "answer" (the service named it), "program" (the program says
// so), "call" (the program names what it called, and does not notice another answer) or "setting" (only what it is set to).
export function answeredBy(m) {
  if (!m?.id) return '';
  if (m.from === 'call') return `Not known. It called ${m.id}, and the program does not notice when another one answers`;
  if (m.from !== 'answer' && m.from !== 'program') return `Not known. It is set to ${m.id}, and the program does not say which model answers`;
  return `${m.id}, ${m.from === 'answer' ? 'named in the answer itself' : 'as the program says'}${m.set && m.set !== m.id ? `. It was set to ${m.set}` : ''}`;
}

const CAN = { live: 'get messages during its work', resume: 'go on with an earlier conversation', cancel: 'be stopped', sandbox: 'be locked into its folder', usage: 'say what is left of its plan', models: 'use another model', commands: 'run commands' };
export const abilities = (c) => { const of = (yes) => Object.keys(CAN).filter((k) => k in (c || {}) && !!c[k] === yes).map((k) => CAN[k]); return { can: list(of(true)), not: list(of(false)) }; };

// Reviews that say nothing about the work: one that could not be read, and one that never came.
const NOTHING = /^(VERIFICATION_FAILED|REVIEW_TIMEOUT)$/;

// Everything about one agent, for its panel.
export function overview(s, id, now) {
  const a = s.agents[id], { run } = s, open = /running|paused/.test(run?.state), busy = Object.keys(a.doing).length > 0;
  const mine = parts(s).filter((t) => t.owner === id && !/CANCELLED|SKIPPED/.test(t.state)), mail = Object.values(s.messages).filter((m) => m.at >= (run?.started || 0));
  const last = mine.findLast((t) => !t.merged && t.state !== 'BLOCKED') || mine.at(-1), check = last && s.checks.findLast((c) => c.task === last.id && !c.skipped), review = last && s.reviews.findLast((r) => r.task === last.id && !NOTHING.test(r.status));
  const got = mail.findLast((m) => m.to.includes(id)), sent = mail.findLast((m) => m.from === id);
  const word = last && low(taskWord(last, !open)), said = review && ({ APPROVED: `approved by ${nameOf(s, review.by)}`, PARTIALLY_VERIFIED: `partly checked by ${nameOf(s, review.by)}` }[review.status] || `${nameOf(s, review.by)} wants a change`);
  const duty = mine.length ? list(mine.map((t) => taskName(s, t.id))) : run?.mode === 'compete' || run?.way?.name === 'compete' ? 'A solution of its own' : /debate/.test(run?.way?.name || run?.mode) ? 'A view of its own' : Object.values(s.tasks).some((t) => t.chat && t.owner === id) ? 'Talks with you' : run?.checker === id ? 'Checks the whole project' : '';
  return {
    id, title: a.title, practice: !!a.practice, model: a.model || '', answered: answeredBy(a.answered), duty,
    state: a.state !== 'ready' ? awayWord(a.state, a.kept) : busy ? (run.state === 'paused' ? 'Finishes its step' : 'Working') : open ? (run.state === 'paused' ? 'Paused' : 'Free') : 'Ready',
    tone: a.state !== 'ready' ? 'bad' : busy ? 'busy' : 'wait', until: a.state === 'limit' ? a.until || 0 : 0, kept: !!a.kept,
    now: ['work', 'desk'].filter((x) => a.doing[x]).map((seat) => ({ seat, since: a.doing[seat].since, ...doing(a.doing[seat], s) })),
    files: a.editing.files.length ? a.editing.files : last?.changed?.map((f) => f.path) || [],
    in: got ? { id: got.id, who: got.from, text: line(got.text, 300) } : {}, out: sent ? { id: sent.id, who: to(s, sent), text: line(sent.text, 300) } : {},
    checked: !last ? '' : `${last.id}: ${[said && word === 'approved' ? '' : word, said, check && low(short(check.summary, 90).replace(/\.$/, ''))].filter(Boolean).join(', ')}`,
    trouble: a.state !== 'ready' ? a.hint || '' : a.trouble || '',
    limits: a.limits?.windows?.filter((w) => w.used != null) || [], turns: a.turns, tokens: a.usage.total, ms: a.ms + Object.values(a.doing).reduce((n, d) => n + Math.max(0, now - d.since), 0),
  };
}

// ---- messages ----

const VERBS = {
  QUESTION: ['asks'], ANSWER: ['answers'], DIRECT_MESSAGE: ['writes to'], GROUP_MESSAGE: ['tells'], TASK_ASSIGNMENT: ['gives', 'a task'], HELP_REQUEST: ['asks', 'for help'], FILE_REQUEST: ['takes a file from'], INTERFACE_REQUEST: ['asks', 'for an interface'],
  INTERFACE: ['shares an interface with'], DESIGN_PROPOSAL: ['makes a suggestion to'], DESIGN_DISAGREEMENT: ['disagrees with'], DECISION: ['decides for'], REVIEW_REQUEST: ['asks', 'for a review'], REVIEW_RESULT: ['sends a review to'], BUG_REPORT: ['reports a problem to'],
  FIX_REQUEST: ['asks', 'for a fix'], DEPENDENCY_READY: ['has a part ready for'], TASK_BLOCKED: ['is blocked, and tells'], TASK_COMPLETED: ['finished a part, and tells'], STATUS_UPDATE: ['gives news to'],
};
// "Codex asks", but "You ask".
export const verbs = (type, from) => { const [verb, after = ''] = VERBS[type] || ['writes to']; return { verb: from === 'user' ? verb.replace(/^(\w+)s\b/, '$1') : verb, after }; };
export const CAPTION = { QUESTION: 'question', ANSWER: 'answer', HELP_REQUEST: 'needs help', FILE_REQUEST: 'file', INTERFACE: 'interface', DESIGN_PROPOSAL: 'suggestion', DESIGN_DISAGREEMENT: 'disagrees', DECISION: 'decision', REVIEW_REQUEST: 'please review', REVIEW_RESULT: 'review', BUG_REPORT: 'problem', FIX_REQUEST: 'please fix', DEPENDENCY_READY: 'ready', TASK_BLOCKED: 'blocked', STATUS_UPDATE: 'news', TASK_ASSIGNMENT: 'task' };

// The agent it is for, or everybody.
export function to(s, m) {
  if (m.to.length === 1) return m.to[0];
  return Object.keys(s.agents).every((id) => id === m.from || m.to.includes(id)) ? 'all' : m.to;
}

const HOW = { live: 'arrived in the middle of its work', tool: 'read with its next step', turn: 'read at the start of its turn', simul: 'handled by simul ai' };
// How a message really got to its readers. Nothing is called live that was not.
export function arrived(m, s) {
  const all = Object.entries(m.delivery || {}).filter(([id]) => id !== 'user').map(([id, d]) => [id, d.state === 'delivered' ? HOW[d.how] || 'delivered' : 'not read yet']);
  if (!all.length) return '';
  const words = new Set(all.map(([, w]) => w));
  return big(words.size === 1 ? [...words][0] : all.map(([id, w]) => `${nameOf(s, id)}: ${w}`).join('. '));
}

const issue = (i) => `${i.file ? `${i.file}${i.line ? `:${i.line}` : ''}: ` : ''}${i.description}${i.recommendation ? ` Suggestion: ${i.recommendation}` : ''}`;
const more = (label, value, kind = 'list') => (value && (!Array.isArray(value) || value.length) ? [{ label, kind, value }] : []);

// ---- the story ----

// One event as something to read, or null when it is not worth reading. s: the state right after the event.
//   kind   how it looks: ask, phase, message, step, review, test, note, end
//   tone   good, bad, wait or nothing
//   title  what happened, after the name of who did it; text: their own words; more: details to open
export function entry(e, s) {
  const base = { id: e.n, at: e.at, task: e.task || null }, simul = { ...base, from: 'simul' }, part = (id) => taskName(s, id);
  switch (e.type) {
    case 'run': return { ...base, kind: 'ask', from: 'user', text: e.request, way: WAY[e.mode] };
    case 'phase': return e.text ? { ...simul, kind: 'phase', title: PHASES[e.name] || e.name, text: e.text } : null;
    case 'way': return { ...simul, kind: 'note', title: `chose the way "${WAY[e.name]}". ${e.why || ''}`.trim() };
    case 'proposal': {
      const d = e.data || {};
      return { ...base, kind: 'step', from: e.by, title: 'proposes a way', text: d.approach || d.text || '', more: [...more('Parts, and who would be best at them', (d.parts || []).map((p) => `${p.title}: ${nameOf(s, p.best)}${p.because ? `. ${p.because}` : ''}`)), ...more('Risks', [].concat(d.risks || []).map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))), ...more('Size', d.size, 'text')] };
    }
    case 'vote': return { ...base, kind: 'step', from: e.by, title: `supports the proposal of ${nameOf(s, e.data.best)}`, text: e.data.because || '', more: [...more('Wants to take over from the others', (e.data.take || []).map(String)), ...more('Objections', (e.data.objections || []).map((o) => `To ${nameOf(s, o.to)}: ${o.point}`))] };
    case 'plan-problems': return { ...simul, kind: 'note', tone: 'wait', title: `sent the plan back to ${nameOf(s, e.by)}, because it could not work.`, more: more('What was wrong', e.problems) };
    case 'plan': return { ...base, kind: 'step', from: e.by, title: 'writes the plan', text: e.plan.summary, link: 'tasks', more: [...more('Decisions', (e.plan.decisions || []).map((d) => `${d.title}: ${d.decision}${d.reason ? `. ${d.reason}` : ''}`)), ...more('Interfaces', (e.plan.interfaces || []).map((i) => i.name)), ...more('Commands', Object.entries(e.plan.commands || {}).map(([k, v]) => `${k}: ${v}`))] };
    case 'message': {
      // A review that goes to the author says what the review itself just said.
      const seen = s.reviews.at(-1);
      if (e.kind === 'REVIEW_RESULT' && seen?.by === e.from && seen.task === e.task && seen.status === 'CHANGES_REQUIRED' && e.at - seen.at < 5000) return null;
      const m = s.messages[e.id] || { ...e, type: e.kind }, old = m.reply_to && s.messages[m.reply_to];
      return { ...base, kind: 'message', message: e.id, from: e.from, ...verbs(e.kind, e.from), to: to(s, e), text: e.text, ...(old ? { quote: line(old.text) } : {}), tone: /BUG_REPORT|FIX_REQUEST|TASK_BLOCKED|DISAGREEMENT/.test(e.kind) ? 'bad' : '' };
    }
    // When it is sent to somebody, the message about it says the same.
    case 'interface': return { ...base, kind: 'step', from: e.by, interface: e.name, title: `shares the interface "${e.name}"${e.version > 1 ? `, version ${e.version}` : ''}`, more: more('What it says', e.text, 'code') };
    case 'task-state': {
      const t = s.tasks[e.id];
      if (t.chat && !t.changed.length) return null;
      if (e.state === 'RUNNING' && t.tries === 1) return { ...base, kind: 'step', task: e.id, from: t.owner, title: `starts ${part(e.id)}`, text: [t.chosen && !/^the plan/i.test(t.chosen) ? big(t.chosen) : '', uses(t)].filter(Boolean).join('. ') };
      if (e.state === 'PENDING') return { ...simul, kind: 'note', task: e.id, tone: 'wait', title: `lets ${part(e.id)} wait. ${e.why || ''}`.trim() };
      if (e.state === 'FAILED') return { ...simul, kind: 'note', task: e.id, tone: 'bad', title: `could not get ${part(e.id)} finished. ${e.why || ''}`.trim() };
      return null;
    }
    case 'check': {
      if (e.reused) return null;
      const what = e.task ? `of ${part(e.task)}` : 'of the whole project', about = [...more('What was run', e.command, 'code'), ...more('What came out', e.output, 'code')];
      if (e.skipped) return { ...simul, kind: 'test', tone: 'wait', title: `${e.task ? part(e.task) : 'The whole project'} was not tested, because ${e.why}.`, more: about };
      if (e.early) return { ...simul, kind: 'test', tone: 'wait', title: `The tests ${what} cannot pass yet, because they need a part that is not finished.`, more: about };
      if (e.known) return { ...simul, kind: 'test', tone: 'wait', title: `Tests ${what}: ${e.summary} They failed before the team began, too.`, more: about };
      return { ...simul, kind: 'test', tone: e.ok ? 'good' : 'bad', title: `Tests ${what}: ${e.summary || (e.ok ? 'passed.' : 'failed.')}`, more: about };
    }
    case 'review': {
      if (e.carried || e.accepted) return null;
      const t = part(e.task), [tone, title] = { APPROVED: ['good', `approves ${t}`], CHANGES_REQUIRED: ['bad', `wants a change in ${t}`], PARTIALLY_VERIFIED: ['wait', `could check only a part of ${t}`], REVIEW_TIMEOUT: ['wait', `gave no review of ${t} in time`] }[e.status] || ['wait', `could not give a review of ${t} that counts`];
      return { ...base, kind: 'review', from: e.by, tone, title, text: NOTHING.test(e.status) ? e.why || '' : (e.issues || []).map(issue).join('\n'), more: [...more('Read, in exactly these versions', (e.files || []).filter((f) => f.seen !== false).map((f) => `${f.path} (${f.version})`)), ...more('Checked', e.checked), ...more('Not checked', e.notChecked)] };
    }
    case 'merge': {
      const t = part(e.task);
      if (s.tasks[e.task]?.chat && !e.files?.length) return null;
      return e.ok ? { ...simul, kind: 'step', tone: 'good', merged: e.by, title: `${t} is part of the project now.`, more: more('Files', (e.files || []).map((f) => `${f.path} (${f.status}, +${f.add} −${f.del})`)) }
        : { ...simul, kind: 'step', tone: 'bad', title: e.conflicts?.length ? `${t} and the finished work change the same lines in ${list(e.conflicts)}. ${nameOf(s, e.by)} brings them together.` : e.mixed?.length ? `${t} and the finished work both changed ${list(e.mixed)}. The two together are a new version, so it is reviewed again.` : `${t} does not work together with the finished parts yet. ${nameOf(s, e.by)} looks at it.` };
    }
    case 'solution': return { ...base, kind: 'step', from: e.by, title: `finished a solution of its own with ${count(e.files.length, 'file')}`, text: e.said || '' };
    case 'judgement': return { ...base, kind: 'step', from: e.by, title: `judges the solution of ${nameOf(s, e.of)}`, text: ['correct', 'complete', 'simple', 'fast', 'safe'].filter((k) => e.data?.[k] != null).map((k) => `${k} ${e.data[k]}`).join(', '), more: [...more('Proof', e.data?.proof), ...more('Problems', (e.data?.problems || []).map((p) => p.description))] };
    case 'places': return { ...simul, kind: 'step', title: `The solution of ${nameOf(s, e.places[0]?.id)} is the best one.`, text: e.places.map((p, i) => `${i + 1}. ${nameOf(s, p.id)}: ${{ pass: 'tests pass', fail: 'tests fail', none: 'no tests' }[p.tests]}, ${p.marks} of 10 points`).join('\n') };
    case 'retry': return { ...base, kind: 'note', tone: 'wait', from: e.agent, title: `had a problem and tries again. ${short(e.text, 200)}`.trim() };
    case 'note': return { ...simul, kind: 'note', tone: e.level === 'warn' ? 'wait' : '', title: e.text };
    case 'kept': {
      const names = e.files.map((f) => f.path), some = e.files.some((f) => f.give);
      return names.length ? { ...simul, kind: 'note', tone: 'wait', title: `keeps ${list(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)} away from the agents.${some ? ' Under Files you can give the team what they need.' : ''}`, more: more('Which files, and why', e.files.map((f) => `${f.path}: ${f.why}`)) } : null;
    }
    case 'given': return { ...base, kind: 'note', from: 'user', title: `gave the team ${e.path}.` };
    case 'link': return { ...base, kind: 'note', from: 'user', title: `switched ${e.on ? 'on' : 'off'} the messages between ${nameOf(s, e.a)} and ${nameOf(s, e.b)}.` };
    case 'budget': return { ...simul, kind: 'note', title: e.reserve !== undefined ? (e.reserve ? `leaves ${e.reserve}% of each plan to you now.` : 'may also use the share of the plans that you kept back.') : `may use ${e.tokens ? `${amount(e.tokens)} tokens` : count(e.turns, 'turn')} now.` };
    case 'saved': {
      if (e.light) return null;
      const { trial: t } = e, tried = !t?.check ? 'Its tests did not run.' : t.check.skipped ? 'Its tests could not run.' : `Its tests ${t.check.ok ? 'passed' : 'failed'}.`;
      return { ...simul, kind: 'note', title: `saved everything so far.${t ? ` ${list(t.joined)} ${t.joined.length > 1 ? 'lie together' : 'lies'} in a folder for trying out. ${tried}` : ''}`, more: [...more('What is still missing', e.todo), ...(t ? more('The folder for trying out', [t.dir]) : [])] };
    }
    case 'undone': return { ...base, kind: 'note', from: 'user', title: `took the result back.${e.kept?.length ? ` These files stay as they are, because they were changed since then: ${list(e.kept)}.` : ''}` };
    case 'delivered': return s.run && /running|paused/.test(s.run.state) ? null : { ...base, kind: 'note', from: 'user', title: 'put the result into the folder again.' };
    case 'run-state': {
      if (e.state === 'running') return s.runs && e.text ? { ...simul, kind: 'note', title: e.text } : null;
      if (e.state === 'paused') return { ...simul, kind: 'note', tone: 'wait', title: e.text };
      const proof = proofWord(e.proof, built(s)), sure = { verified: ' Everything is verified.', finished: ' Not everything is verified.' }[e.proof] || '';
      // In a direct chat the answer is a message, and only what was built needs more words.
      const chat = e.state === 'done' && Object.values(s.tasks).find((t) => t.chat);
      if (chat) return chat.changed.length ? { ...simul, kind: 'end', state: e.state, tone: proof.tone, title: `${nameOf(s, chat.owner)} has finished.${sure}`, open: e.open || [], text: '' } : null;
      const title = { done: `The team has finished.${sure}`, incomplete: 'The team is not finished.', failed: 'This did not work.', stopped: 'The work was stopped.' }[e.state] || e.state;
      return { ...simul, kind: 'end', state: e.state, tone: { done: proof.tone, stopped: 'wait' }[e.state] || 'bad', title, open: e.open || [], text: e.text || '' };
    }
    default: return null;
  }
}

// The work of one agent, step by step. A step that began and ended is one step.
export function deeds(events, id, s) {
  const out = [], steps = new Map();
  for (const e of events) {
    if (e.type === 'message') { if (e.from === id || e.to.includes(id)) out.push({ ...entry(e, s), kind: 'message' }); continue; }
    if (e.agent !== id) continue;
    const base = { n: e.n, at: e.at, seat: e.seat };
    if (e.type === 'turn') out.push({ ...base, kind: 'turn', title: doing({ what: e.what, task: e.task }, s).text });
    // Proposals, plans and reviews are written for simul ai, in a form that a program can read.
    else if (e.type === 'say') out.push({ ...base, kind: 'say', text: e.text, data: /^\s*(```json\s*)?\{/.test(e.text) });
    else if (e.type === 'refused') out.push({ ...base, kind: 'refused', title: `Not allowed: ${short(typeof e.what === 'string' ? e.what : JSON.stringify(e.what), 200)}`, text: e.why || '' });
    else if (e.type === 'retry') out.push({ ...base, kind: 'refused', title: 'It tries again.', text: short(e.text, 300) });
    else if (e.type === 'turn-end') { if (e.status === 'failed') out.push({ ...base, kind: 'refused', title: 'This turn did not work.', text: e.error?.message || '' }); } else if (e.type === 'action') {
      const key = `${e.seat} ${e.id}`, old = steps.get(key), step = { ...base, kind: 'action', id: key, sign: (SIGNS[e.kind] || ['tool'])[0], title: e.title || old?.title || e.kind, status: e.status, output: e.output || '', code: e.code };
      if (old) Object.assign(old, { ...step, n: old.n, at: old.at }); else { steps.set(key, step); out.push(step); }
    }
  }
  return out;
}

// ---- what was checked and said ----

// Every file that the tasks changed, and who has read exactly the version that counts now.
//   state   approved, changes (a reviewer wants a change), or unread
export function coverage(s) {
  const rows = new Map(), last = (t) => t.commitAt || 0;
  for (const t of Object.values(s.tasks).filter((x) => x.commit).sort((a, b) => last(a) - last(b))) {
    const about = s.reviews.filter((r) => r.task === t.id && r.commit === t.commit && !NOTHING.test(r.status));
    for (const f of t.changed) {
      const all = about.map((r) => [r, r.files.find((x) => x.path === f.path)]).filter(([, x]) => x), read = all.filter(([, x]) => x.seen), open = read.flatMap(([r]) => r.status === 'CHANGES_REQUIRED' ? r.issues.filter((i) => i.file === f.path) : []);
      rows.set(f.path, { path: f.path, task: t.id, owner: t.owner, version: all.at(-1)?.[1].version || '', by: [...new Set(read.map(([r]) => r.by))], at: read.at(-1)?.[0].at || 0, open: open.length, state: !read.length ? 'unread' : read.some(([r]) => r.status === 'CHANGES_REQUIRED') ? 'changes' : 'approved' });
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}

// Who wrote to whom, and how the messages arrived at the agents.
export function traffic(s) {
  const out = { pairs: {}, sent: {}, got: {}, ways: { live: 0, tool: 0, turn: 0, waiting: 0 } }, add = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (const m of Object.values(s.messages)) {
    if (m.at < (s.run?.started || 0) || !s.agents[m.from]) continue;
    add(out.sent, m.from);
    for (const id of m.to.filter((x) => s.agents[x])) { const d = m.delivery[id]; add(out.pairs, `${m.from} ${id}`); add(out.got, id); if (d.state !== 'delivered') out.ways.waiting++; else if (d.how in out.ways) out.ways[d.how]++; }
  }
  return out;
}

export function tree(files) {
  const top = [];
  for (const f of files) {
    let level = top, way = '';
    for (const [i, name] of f.split('/').entries()) {
      way = way ? `${way}/${name}` : name;
      if (i === f.split('/').length - 1) { level.push({ name, path: way }); break; }
      let dir = level.find((x) => x.kids && x.name === name);
      if (!dir) level.push(dir = { name, path: way, kids: [] });
      level = dir.kids;
    }
  }
  const sort = (l) => { l.sort((a, b) => !!b.kids - !!a.kids || a.name.localeCompare(b.name)); for (const x of l) if (x.kids) sort(x.kids); return l; };
  return sort(top);
}

// ---- drawings ----

// The tasks in columns: each one stands to the right of everything it has to wait for.
export function waves(tasks) {
  const all = Object.values(tasks), has = (id) => Object.hasOwn(tasks, id), depth = new Map(), edges = [];
  const deep = (t, way = []) => {
    if (depth.has(t.id)) return depth.get(t.id);
    const d = Math.max(0, ...(t.needs || []).filter((n) => has(n) && n !== t.id && !way.includes(n)).map((n) => deep(tasks[n], [...way, t.id]) + 1));
    if (!way.length) depth.set(t.id, d);
    return d;
  };
  for (const t of all) {
    deep(t);
    for (const o of all) for (const name of t.uses || []) if (o.id !== t.id && o.provides?.includes(name) && !t.needs?.includes(o.id)) edges.push({ from: o.id, to: t.id, kind: 'uses', name });
    for (const n of t.needs || []) if (has(n) && n !== t.id) edges.push({ from: n, to: t.id, kind: 'needs' });
  }
  const columns = [];
  for (const t of all) (columns[depth.get(t.id)] ||= []).push(t.id);
  return { columns: columns.filter(Boolean), edges };
}

// What each agent has really achieved so far, as rows of a table: one for the agent, and one for each of its models when it
// used several. ms: how long a part took on average, 0 when nobody timed it.
export function achieved(rows, kinds) {
  const used = kinds.filter((k) => Object.values(rows).some((r) => r[k]?.parts)), cell = (r) => (r?.parts ? { parts: r.parts, first: r.first, ms: r.timed ? r.ms / r.timed : 0 } : null);
  return { kinds: used, rows: Object.entries(rows).flatMap(([id, r]) => {
    const models = [...new Set(used.flatMap((k) => Object.keys(r[k]?.by || {})))];
    return ['', ...(models.length > 1 ? models : [])].map((model) => ({ id, model, cells: used.map((k) => cell(model ? r[k]?.by?.[model] : r[k])) }));
  }).filter((x) => x.cells.some(Boolean)) };
}

// For how long at least one, at least two, and all of the agents really worked at the same moment.
export function busyTogether(history, now) {
  const who = new Set(history.map((h) => h.agent)), marks = [...new Set(history.flatMap((h) => [h.from, h.to || now]))].sort((a, b) => a - b), out = { any: 0, two: 0, all: 0 };
  for (let i = 1; i < marks.length; i++) {
    const [a, b] = [marks[i - 1], marks[i]], n = new Set(history.filter((h) => h.from < b && (h.to || now) > a).map((h) => h.agent)).size;
    if (n) out.any += b - a;
    if (n > 1) out.two += b - a;
    if (n && n === who.size) out.all += b - a;
  }
  return out;
}

export function parseDiff(text) {
  const files = [];
  let f, a = 0, b = 0, inside = false;
  for (const l of String(text).split('\n')) {
    if (l.startsWith('diff --git ')) {
      const rest = l.slice(11);
      f = { path: rest.slice((rest.length + 1) / 2 + 2), status: 'changed', add: 0, del: 0, lines: [] };
      files.push(f);
      inside = false;
      continue;
    }
    if (!f) continue;
    if (!inside && l.startsWith('new file')) f.status = 'new';
    if (!inside && l.startsWith('deleted file')) f.status = 'deleted';
    if (!inside && /^(---|\+\+\+) [ab]\//.test(l)) { f.path = l.slice(6).replace(/\t$/, ''); continue; }
    if (!inside && l.startsWith('Binary files')) { f.lines.push({ kind: 'note', text: 'This file has no text to compare.' }); continue; }
    const at = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/);
    if (at) { inside = true; a = +at[1]; b = +at[2]; f.lines.push({ kind: 'at', text: at[3] }); continue; }
    if (!inside) continue;
    if (l[0] === '+') { f.add++; f.lines.push({ kind: 'add', b: b++, text: l.slice(1) }); } else if (l[0] === '-') { f.del++; f.lines.push({ kind: 'del', a: a++, text: l.slice(1) }); } else if (l[0] === ' ') f.lines.push({ kind: '', a: a++, b: b++, text: l.slice(1) });
    else if (l[0] === '\\') f.lines.push({ kind: 'note', text: l.slice(2) });
  }
  return files;
}

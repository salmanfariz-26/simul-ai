// What a run leaves when it ends or pauses before it is finished. Everything that was built stays, also what is only half
// done, with what is known about it: who made it, what was tested, what was reviewed, and what is still missing. All of
// it is also put together in a folder of its own, so that nobody has to collect files, and the tests of the project run
// on that. No agent is asked for any of this, so it costs no tokens. This trial version never becomes the common version
// and is never delivered: what was not reviewed stays not reviewed.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../files.mjs';
import { say } from './budget.mjs';
import { OVER } from './tasks.mjs';
import { short } from './words.mjs';

// The newest version of a part. What lies in the workspace counts too, when it is this part that lies there.
async function versionOf(team, t) {
  const { repo } = team, seat = team.seats[t.holder]?.work, saved = t.stage === 'check' ? t.commit || t.wip : t.wip || t.commit;
  if (t.merged || !seat || seat.holds !== t.id) return saved || '';
  // Two sides of a conflict that nobody has solved yet are no version. What was saved before that counts.
  if ((await repo.unsolved(repo.at(t.holder)).catch(() => [])).length) return saved || '';
  const now = await repo.peek(t.holder).catch(() => '');
  if (!now) return saved || '';
  if (saved && await repo.content(now) === await repo.content(saved)) return saved;
  return (await repo.changed(await repo.common('main', now), now)).length ? now : saved || '';
}

async function partOf(team, t, commit) {
  const { state, repo, board } = team, title = (id) => team.title(id), built = !!t.merged || (t.stage === 'check' && !!t.commit), files = t.merged ? t.changed : commit ? await repo.changed(await repo.common('main', commit), commit) : [];
  const versions = files.length ? await repo.versions(t.merged || commit, files.map((f) => f.path)) : {}, check = state.checks.findLast((c) => c.task === t.id && c.commit === t.commit), verdict = t.verdict?.commit === t.commit ? t.verdict : null, reviewed = t.merged || t.review === false || !!verdict?.ok;
  const todo = t.merged || /^(CANCELLED|SKIPPED)$/.test(t.state) ? [] : [
    !built && (files.length ? `Finish ${t.id} ${t.title}, by ${title(t.owner)}. ${files.length} ${files.length === 1 ? 'file is' : 'files are'} there so far.` : `Build ${t.id} ${t.title}.`),
    !reviewed && `Review ${t.id}, by somebody else than ${title(t.owner)}.`,
    `Bring ${t.id} together with the rest and test it there.`,
  ].filter(Boolean);
  return {
    id: t.id, title: t.title, kind: t.kind, owner: t.owner, authors: t.authors || (files.length ? [t.holder] : []), state: t.state, needs: t.needs, uses: t.uses || [], provides: t.provides || [], commit, merged: !!t.merged, built, reviewed,
    // whole: its author said that it is finished. Otherwise the files may be cut off in the middle.
    files: files.map((f) => ({ path: f.path, status: f.status, version: versions[f.path], whole: built })), said: short(t.said || '', 400), why: t.why || '', open: t.todo ? short(t.todo, 400) : '',
    tests: !check ? 'not run' : check.skipped ? 'not run' : check.early ? 'waiting for other parts' : check.ok ? 'passed' : 'failed', reviews: board.reviews(t).map((r) => ({ by: r.by, status: r.status })), todo,
  };
}

// Parts in the order in which they need each other.
function inOrder(parts) {
  const out = [], seen = new Set();
  const put = (p) => {
    if (seen.has(p)) return;
    seen.add(p);
    for (const o of parts) if (o !== p && (p.needs.includes(o.id) || o.provides.some((n) => p.uses.includes(n)))) put(o);
    out.push(p);
  };
  parts.forEach(put);
  return out;
}

// test: whether the tests of the project run on the trial version. light: only the versions of the parts are kept,
// while the others still work.
export async function save(team, why, { test = true, light = false } = {}) {
  const { repo, state, run, board, store, memory } = team;
  if (!run || !board.all.length) return null;
  const parts = [];
  for (const t of board.all) parts.push(await partOf(team, t, await versionOf(team, t)));
  const id = (run.saves || 0) + 1, open = parts.filter((p) => !p.merged && p.commit && p.files.length), ready = parts.filter((p) => p.merged && p.files.length);
  for (const p of open) await repo.pin(`saved/${run.id}-${id}-${p.id}`, p.commit);
  let trial = null;
  if (!light && (open.length || ready.length)) {
    trial = await repo.blend(inOrder(open).map((p) => ({ id: p.id, commit: p.commit, label: `${p.id}: ${p.title}` })));
    // The finished parts are in it already, because it begins with the common version.
    trial.joined.unshift(...ready.map((p) => p.id));
    await repo.pin(`saved/${run.id}-${id}`, trial.commit);
    if (test && team.checks) trial.check = await team.lock('check', async () => { const c = await team.checks.run(await repo.desk('check', trial.commit), { commands: run.plan?.commands || {}, signal: AbortSignal.timeout(10 * 60e3), keep: path.join(team.dir, 'packages') }).catch((e) => ({ skipped: true, why: e.message })); return c && { ok: !!c.ok, skipped: !!c.skipped, why: c.why || '', command: c.command || '', summary: c.summary || '', output: String(c.output || '').slice(-3000) }; });
  }
  const { budget } = team, forecast = budget.forecast(), questions = Object.values(state.messages).filter((m) => m.needs === 'answer' && !m.answered && !m.expired && m.at >= run.started && m.to.some((x) => state.agents[x])).map((m) => ({ id: m.id, from: m.from, to: m.to, text: short(m.text, 300) }));
  const last = board.all.length > 1 && !run.result, data = {
    id, run: run.id, why, light, parts, trial, questions,
    agents: team.agents.map((a) => ({ id: a.id, title: a.title, model: state.agents[a.id].model || '' })),
    interfaces: memory.interfaces.map((i) => ({ name: i.name, version: i.version, by: i.by, readers: i.readers })),
    budget: { ...run.budget, spent: team.spent(), used: run.turns, untold: run.history.filter((h) => h.untold).length, forecast },
    todo: [...parts.flatMap((p) => p.todo), ...questions.map((q) => `An answer of ${q.to.map((x) => team.title(x)).join(' and ')} to ${team.title(q.from)}: "${q.text}"`), ...(last && board.all.some((t) => !OVER.test(t.state) || t.merged || t.state === 'FAILED') ? ['Check the whole project against what you asked for.'] : [])],
  };
  store.add('saved', data);
  await fs.mkdir(path.join(team.dir, 'saved'), { recursive: true }).catch(() => {});
  await replaceFile(path.join(team.dir, 'saved', `run-${run.id}.json`), JSON.stringify(data, null, 2)).catch(() => {});
  await replaceFile(path.join(team.dir, 'saved', `run-${run.id}.md`), asText(data, (x) => team.title(x))).catch(() => {});
  return data;
}

export function asText(d, title = (x) => x) {
  const { trial: t, budget: b } = d, line = (p) => `- ${p.id} ${p.title}, by ${p.authors.map(title).join(' and ') || title(p.owner)}: ${p.merged ? 'finished and brought together' : p.built ? `built. Tests: ${p.tests}. ${p.reviewed ? 'Reviewed' : 'Not reviewed'}` : p.files.length ? 'only partly built' : 'not begun'}${p.files.length ? `. Files: ${p.files.map((f) => `${f.path}${f.whole ? '' : ' (may be incomplete)'}`).join(', ')}` : ''}`;
  return [`# Saved in the middle of the work\n\n${d.why}`, `## The parts\n\n${d.parts.map(line).join('\n')}`,
    t && `## The trial version\n\nAll parts so far lie together in ${t.dir}. It is only for trying out: what was not reviewed stays not reviewed, and nothing of it is in your project.\n\nPut together: ${[...t.joined].join(', ') || 'nothing'}.${t.clashes.length ? ` ${t.clashes.map((c) => `${c.path} was made by ${c.kept} and by ${c.id}. The one of ${c.kept} is in it, the other one is kept in ${c.id}.`).join(' ')}` : ''} ${!t.check ? 'Its tests did not run.' : t.check.skipped ? `Its tests did not run: ${t.check.why}` : `Its tests ${t.check.ok ? 'passed' : 'failed'}: ${t.check.summary || t.check.command}.`}`,
    `## What is still missing\n\n${d.todo.map((x) => `- ${x}`).join('\n') || '- Nothing is known.'}`,
    `## What was used\n\n${say(b.spent)} tokens${b.tokens ? ` of ${say(b.tokens)}` : ''}, ${b.used} turns${b.turns ? ` of ${b.turns}` : ''}.${b.untold ? ` ${b.untold} turn${b.untold === 1 ? ' was' : 's were'} stopped in the middle, and what the last step of it used is not known.` : ''} The rest is likely to need about ${say(b.forecast.tokens)} tokens in ${b.forecast.turns} turns, without corrections. It goes on only when you say so.`].filter(Boolean).join('\n\n') + '\n';
}

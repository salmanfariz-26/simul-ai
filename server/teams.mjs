// What the page can ask about the agents and the teams.
import { MODES } from '../team/modes.mjs';
import { asText } from '../team/report.mjs';
import { Bad, body, events, firstPage, send, show } from './http.mjs';

const WAYS = {
  auto: ['Automatic', 'simul ai picks one of the other ways by simple rules, and tells you why.'],
  team: ['Team development', 'Everyone proposes, the best plan wins, and they build the parts at the same time. For real projects.'],
  trio: ['Three in parallel', 'One writes the plan, all three build a part at the same time and check each other. It needs less text than team development.'],
  checked: ['Two in parallel and a reviewer', 'Two build at the same time, and the third one reads both parts.'],
  duo: ['Two in parallel', 'Two build at the same time and check each other. The third one is not asked.'],
  solo: ['One developer', 'One builds everything alone. The tests still run, but nobody else reads the work.'],
  debate: ['Debate', 'They argue about a question until they agree or time is up. Nothing is built.'],
  pair: ['Builder and reviewers', 'One builds, the others check. For smaller changes.'],
  compete: ['Competition', 'Each one builds a full solution alone. Tests and marks decide which one you get. It uses the most turns.'],
  direct: ['One agent', 'You talk to a single agent. What it changes is still tested.'],
};
const TOO_LONG = 400_000;

// view(id, file): the address at which a page of a project can be seen.
export function teams({ hub, view }) {
  const setup = () => ({
    agents: hub.seen, link: hub.link(), testing: hub.testing,
    modes: Object.keys(MODES).map((id) => ({ id, title: WAYS[id][0], text: WAYS[id][1] })),
    results: hub.results(),
  });

  // ---- looking at the work ----

  // One exact version: the common one, what an agent has in its copy right now, or what a task made.
  async function version(p, repo, state, from = 'main') {
    if (from === 'main') return 'main';
    const t = Object.hasOwn(state.tasks, from) && state.tasks[from];
    if (t?.commit) return t.commit;
    if (Object.hasOwn(state.agents, from) && await repo.rev(`agent/${from}`)) return hub.peek(p.id, repo, from);
    throw new Bad('This was not found.', 404);
  }

  async function files(p, repo, state, from) {
    const ref = await version(p, repo, state, from), list = await repo.rev(ref) ? await repo.files(ref) : [];
    const there = await hub.delivered(p, list), base = ref === 'main' ? null : await repo.common('main', ref);
    return { files: list, folder: p.folder, changed: base ? await repo.changed(base, ref) : [], view: view(p.id, firstPage(there)) };
  }

  async function file(p, repo, state, from, name) {
    const ref = await version(p, repo, state, from), text = name && (await repo.files(ref)).includes(name) ? await repo.read(ref, name) : null;
    if (text === null) throw new Bad('This file was not found.', 404);
    if (text.slice(0, 8000).includes('\0')) return { text: '', note: 'This file has no text to show.' };
    return text.length > 1e6 ? { text: text.slice(0, 1e6), note: 'Only the first part of this file is shown.' } : { text };
  }

  // of: a task, an agent (what is in its copy and not merged yet), or "all" for everything since the instruction.
  async function diff(p, repo, state, of) {
    let from, to;
    if (of === 'all') { const first = state.merges.find((m) => m.ok); from = first ? first.before : 'main'; to = 'main'; }
    else {
      to = await version(p, repo, state, of);
      const m = state.merges.findLast((x) => x.ok && x.task === of);
      from = m ? await repo.common(m.before, to) : await repo.common('main', to);
    }
    if (to === 'main' && !await repo.rev('main')) return { files: [], diff: '', left: [] };
    const list = await repo.changed(from, to), left = [], parts = [];
    let room = TOO_LONG;
    for (const f of [...list].sort((a, b) => a.add + a.del - b.add - b.del)) {
      const d = await repo.diff(from, to, { paths: [f.path] });
      if (d.length > room) left.push(f.path); else { room -= d.length; parts.push([f.path, d]); }
    }
    parts.sort(([a], [b]) => a.localeCompare(b));
    return { files: list, diff: parts.map(([, d]) => d).join(''), left };
  }

  // ---- the ways in ----

  // Gives false for a request that is not meant for the teams.
  async function answer(req, res, url, [what, id, act]) {
    const get = req.method === 'GET', q = (k) => url.searchParams.get(k) || undefined;
    if (get && what === 'models') return send(res, { models: await hub.models(id) });
    if (!get && what === 'look') return send(res, { agents: await hub.look((await body(req)).id) });
    if (!get && what === 'choose') { const { id: who, ...changes } = await body(req); return send(res, { agent: await hub.choose(who, changes) }); }
    if (!get && what === 'advice') return send(res, await hub.advice(await body(req)));
    if (!get && what === 'test') { const b = await body(req); return send(res, await hub.test(b.id, { talk: b.talk })); }
    if (!get && what === 'signin') { await hub.signin((await body(req)).id); return send(res, {}); }
    if (get && what === 'live') { const { push, gone } = events(res); gone.then(hub.follow(push)); return undefined; }
    if (!get && what === 'computers' && /^(invite|uninvite|remove|join|leave)$/.test(id || '')) { const b = await body(req); await hub[id](id === 'join' ? b.line : b.id); return send(res, hub.link()); }
    if (what !== 'team') return false;
    if (!id) return get ? false : send(res, { id: await hub.start(await body(req)) });
    if (get && act === 'live') {
      await hub.about(id);
      const { push, gone } = events(res), stop = await hub.watch(id, push);
      gone.then(stop);
      return undefined;
    }
    if (get && act === 'report') { const r = await hub.report(id); return send(res, { report: r, text: r ? asText(r) : '' }); }
    if (get) {
      const p = await hub.about(id), repo = await hub.repo(id), state = await hub.state(id);
      if (act === 'files') return send(res, await files(p, repo, state, q('from')));
      if (act === 'file') return send(res, await file(p, repo, state, q('from'), q('path')));
      if (act === 'diff') return send(res, await diff(p, repo, state, q('of') || 'all'));
      return false;
    }
    if (act === 'open') { show((await hub.about(id)).folder); return send(res, {}); }
    if (act === 'link') { await hub.connect(id, await body(req)); return send(res, {}); }
    if (!/^(say|pause|resume|stop|allow|share|undo|deliver)$/.test(act || '')) return false;
    await hub[act](id, await body(req));
    return send(res, {});
  }

  return { setup, answer };
}

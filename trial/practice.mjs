// Simulated developers for the trials. They follow the parts of example/team.mjs and need a fixed time for each step, so
// a run can be repeated and nothing is paid. They all know the same, write the same files and make the same two mistakes
// at first. So a comparison with them shows what working together costs and saves in time and messages. It says nothing
// about whether real AIs give better results together.
import { backend, frontend, tests } from '../example/app.mjs';
import { names, part, parts, PLAN, STEPS } from '../example/team.mjs';
import { role as smallRole } from './small.mjs';

const API = `${JSON.stringify({ list: { method: 'GET', path: '/api/tasks' }, add: { method: 'POST', path: '/api/tasks' }, change: { method: 'PATCH', path: '/api/tasks/{id}' }, remove: { method: 'DELETE', path: '/api/tasks/{id}' }, fields: { id: 'id', title: 'title', done: 'done' } }, null, 2)}\n`;
const PARTS = { T1: parts['claude-code'], T2: parts.antigravity, T3: parts.codex };

// The plan for these agents. The server belongs to Claude Code whenever it is there.
export function planFor(ids) {
  const owner = (id) => (ids.includes(id) ? id : ids.at(-1));
  return { ...PLAN, commands: { test: 'npm test', start: 'npm start' }, tasks: PLAN.tasks.map((t) => ({ ...t, owner: owner(t.owner), ...(t.id === 'T1' ? { files: [...t.files, 'api.json'] } : {}) })) };
}

// The part for one piece of work, as in example/team.mjs, but here everybody can do every task.
export function role(me, prompt, steps, ids, small = false) {
  const mine = small && smallRole(me, prompt, steps);
  if (mine) return mine;
  // One agent of a team that builds everything alone, and the others only check it.
  if (/^# Task T1: Build a small/m.test(prompt)) return alone(steps);
  const [, kind, id = ''] = prompt.match(/^# (Plan|Task|Fix)\b(?: again)?(?: of)?(?: (T\d+))?/m) || [], own = PARTS[id]?.[kind];
  if (kind === 'Plan') return (function* () { yield [steps.pause(1200)]; return JSON.stringify(planFor(ids)); }());
  if (id === 'T3' && kind === 'Task') return (function* () {
    // Whoever built something else before may have missed when the contract came.
    const [known] = yield [steps.simul('get_shared_decisions', { about: 'tasks API' })];
    return yield* own({ me, id, prompt: `${prompt}\n${known}`, ...steps });
  }());
  if (id === 'T1' && kind === 'Task') return (function* () { yield [steps.write('api.json', API)]; return yield* own({ me, id, prompt, ...steps }); }());
  if (own) return own({ me, id, prompt, ...steps });
  // More tasks can come up later. The one who built the server repairs it.
  return part(kind ? 'claude-code' : me, prompt, steps);
}

// The whole app by one developer: the same files and the same time for each one, only one after another.
export function* alone({ write, run, pause }) {
  const n = names('GET /api/tasks { id, title, done }'), all = (list) => Object.entries(list).map(([f, make]) => write(f, make(n)));
  yield [pause(1200), write('api.json', API), ...all(backend), pause(2700)];
  yield [run('node --check server.mjs && node --check store.mjs')];
  yield [...all(frontend), pause(1400)];
  yield [...all(tests), pause(800)];
  const [out] = yield [run('npm test 2>&1 | tail -60')];
  if (/(#|ℹ) fail 0/.test(out)) return 'Everything is there, and the tests pass.';
  yield [write('store.mjs', backend['store.mjs']({ ...n, checked: true })), write('public/app.js', frontend['public/app.js']({ ...n, safe: true })), pause(900)];
  yield [run('npm test 2>&1 | tail -60')];
  return 'Everything is there. Two tests failed at first, and I corrected the server and the page.';
}

// How a practice agent plays it. build: how many times longer it takes to build than what the example has in it.
export const developer = (ids, { build = 5, small = false } = {}) => async (s) => {
  const team = /^# (Proposal|Comparison|Plan|Task|Review|Fix|Question|Open messages|Final check|Suggestion|Told|Go on)\b/m.test(s.text), p = team ? role(s.agent, s.text, STEPS, ids, small) : alone(STEPS), slow = !team || /^# (Task|Fix)\b/m.test(s.text) ? build : 1;
  if (!p) return 'Fine.';
  for (let results; ;) {
    const { done, value } = p.next(results);
    if (done) return value;
    results = [];
    for (const x of value) {
      if (x.do === 'write') { await s.write(x.file, x.text); results.push('written'); }
      if (x.do === 'run') { const r = await s.run('/bin/sh', '-c', x.line); results.push(r.out + r.err); }
      if (x.do === 'simul') results.push(await s.tool(x.tool, x.args));
      if (x.do === 'pause') { await s.wait(x.ms * slow); results.push(''); }
    }
    results.news = s.session.inbox.splice(0).join('\n');
  }
};

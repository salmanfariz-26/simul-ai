// Measures how a team works, in ten situations: how much happens at the same time, how much text simul ai sends, and
// what a failure costs. The developers are scripts that take a fixed time for each step, so the numbers can be compared
// from one version to the next. They say nothing about how fast or how good a real agent is.
// node bench/team.mjs        all of them, as a table
// node bench/team.mjs C      one of them, with all its numbers
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { measure as numbers } from '../team/measure.mjs';
import { PLAN, go, room, wait } from '../test/fakes/team.mjs';

const BUILD = 3000, OTHER = 500; // milliseconds that a step takes
const page = { 'index.html': '<h1>Old title</h1>\n' };
// A project of so many characters, in files of about 5,000 that need each other.
const project = (size) => Object.fromEntries(Array.from({ length: size / 5000 }, (_, i) => {
  let text = i ? `import { value${i - 1} } from './part${i - 1}.mjs';\n` : '';
  for (let n = 0; text.length < 4900; n++) text += `// Line ${n} of part ${i} says what this function is for.\nexport const step${n} = (x) => x + ${n * i};\n`;
  return [`src/part${i}.mjs`, `${text}export const value${i} = ${i};\n`];
}));
const [server, look, tests] = PLAN.tasks, two = { ...PLAN, tasks: [server, look] };
const many = { ...PLAN, tasks: Array.from({ length: 6 }, (_, i) => ({ ...[server, look, tests][i % 3], id: `T${i + 1}`, title: `Part ${i + 1}`, files: [`part${i + 1}.txt`], uses: [], needs: [] })) };
const WEBSITE = 'Build a website with a server and a page.', ALL = ['antigravity', 'claude-code', 'codex'];

const SITUATIONS = {
  A: { what: 'A small change in one file', request: 'Change the title in index.html to "New title".', mode: 'auto', files: page },
  B: { what: 'A website of two parts, three agents', plan: two },
  C: { what: 'The same in a project of 200,000 characters', plan: two, files: project(200000) },
  D: { what: 'The same in a project of 400,000 characters', plan: two, files: project(400000) },
  E: { what: 'The same in a project of 3,000,000 characters', plan: two, files: project(3000000) },
  F: { what: 'Six parts that do not need each other', plan: many },
  G: { what: 'An agent reaches its limit in the middle of a part', plan: many, trouble: 'agent' },
  H: { what: 'A computer goes away in the middle of a part', plan: many, trouble: 'computer', far: ['codex'] },
  I: { what: 'A website of two parts, two agents', plan: { ...two, tasks: [server, { ...look, owner: 'codex' }] }, agents: ALL.slice(1) },
  J: { what: 'Two parts with an open question each, in a project whose own tests take 2 s', plan: { ...two, tasks: two.tasks.map((t) => ({ ...t, open: 'One file or many?' })) }, files: page, tests: 2000 },
};

async function measure({ request = WEBSITE, mode = 'team', plan, files = {}, trouble, far = [], agents = ALL, tests = 0 }) {
  let failed = 0, r;
  const step = async (s, kind) => {
    const build = /^(Task|Fix)/.test(kind);
    if (build && trouble && s.agent === 'codex' && !failed) {
      await wait(BUILD / 2);
      failed = Date.now();
      if (trouble === 'computer') r.computers.computers.values().next().value.line?.end('The network is gone.');
      throw Object.assign(new Error('The usage limit of the plan is reached.'), { kind: 'limit' });
    }
    await s.wait(build ? BUILD : OTHER);
    if (build && mode === 'auto') { await s.write('index.html', '<h1>New title</h1>\n'); return 'Changed.'; }
    return undefined; // and then what a sensible developer does
  };
  const ends = [], before = process.cpuUsage();
  let peak = 0;
  const look = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
  r = await room({ after: (f) => ends.push(f) }, Object.fromEntries(ALL.map((id) => [id, step])), { files, plan, far, agents, ...(tests ? { checks: { run: async () => { await wait(tests); return { ok: true, command: 'npm test', output: '', summary: 'passed' }; } } } : {}) });
  const from = Date.now(), s = await go(r, request, mode), to = Date.now();
  clearInterval(look);
  const cpu = process.cpuUsage(before), turns = r.turns.filter((t) => t.to), texts = r.turns.map((t) => t.text), briefs = new Map(r.turns.map((t) => [t.conversation, t.brief || '']));
  // Lines that the same conversation was told before.
  const told = new Map();
  let again = 0;
  for (const t of r.turns) { const known = told.get(t.conversation) || told.set(t.conversation, new Set()).get(t.conversation); for (const l of t.text.split('\n')) { if (l.length < 40) continue; if (known.has(l)) again += l.length; known.add(l); } }
  const built = r.turns.filter((t) => /^(Task|Fix)/.test(t.kind)), tasks = Object.values(s.tasks), sum = turns.reduce((n, t) => n + t.to - t.from, 0);
  const o = {
    result: s.run.state, seconds: (to - from) / 1000, steps: sum / 1000, most: Math.max(...built.map((a) => built.filter((b) => b.from <= a.from && (b.to || to) > a.from).length)),
    turns: r.turns.length, building: built.length, sent: [...texts, ...briefs.values()].reduce((n, x) => n + x.length, 0), again, longest: Math.max(...texts.map((x) => x.length)), project: Object.values(files).reduce((n, x) => n + x.length, 0),
    checked: tasks.filter((t) => t.state === 'VERIFIED').length, tasks: tasks.length, lost: failed ? (built.find((t) => t.from > failed && tasks.find((x) => x.history.length && t.kind.includes(x.id) && x.tries > 1))?.from - failed) / 1000 : null,
    memory: peak / 1e6, cpu: (cpu.user + cpu.system) / 1e6,
  };
  const { firstUseful, firstDone, idle, together } = numbers(r.team.store.events());
  Object.assign(o, { firstUseful, firstDone, idle, together });
  for (const f of ends) await f();
  return o;
}

const which = process.argv[2]?.toUpperCase();
if (which) { console.log(JSON.stringify(await measure(SITUATIONS[which]), null, 1)); process.exit(); }

// Each in a program of its own, so that they do not share their memory, and three at a time.
const all = Object.keys(SITUATIONS), results = {}, n = (x) => Math.round(x).toLocaleString('en');
const work = async () => { for (let id = all.shift(); id; id = all.shift()) results[id] = await new Promise((r) => { execFile(process.execPath, [fileURLToPath(import.meta.url), id], (e, out) => r(e ? null : JSON.parse(out))); }); };
await Promise.all([work(), work(), work()]);
console.log(`Node ${process.version}. To build or fix a part takes ${BUILD / 1000} s here, every other step ${OTHER / 1000} s.\n`);
console.log('| | Situation | Result | Turns | All steps one after another | Time it took | First useful result | First part finished | Nobody works | Parts in work at once | Characters sent by simul ai | Of these told twice | Memory | Processor time |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [id, { what }] of Object.entries(SITUATIONS)) {
  const o = results[id];
  console.log(o ? `| ${id} | ${what} | ${o.result}, ${o.checked} of ${o.tasks} parts checked | ${o.turns} | ${o.steps.toFixed(1)} s | ${o.seconds.toFixed(1)} s | ${o.firstUseful.toFixed(1)} s | ${o.firstDone.toFixed(1)} s | ${o.idle.toFixed(1)} s | ${o.most} | ${n(o.sent)} | ${n(o.again)} | ${n(o.memory)} MB | ${o.cpu.toFixed(1)} s |` : `| ${id} | ${what} | could not be measured |`);
}
for (const id of ['G', 'H']) if (results[id]) { const more = results[id].turns - results.F.turns; console.log(`\n${id}: ${results[id].lost.toFixed(1)} s after the failure somebody works on this part again. Compared to F it costs ${more} more turn${more === 1 ? '' : 's'} and ${(results[id].seconds - results.F.seconds).toFixed(1)} s.`); }

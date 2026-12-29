// The parts that the three developers play in the example. It is used by the practice run, in which people can watch
// simul ai without an account, and by the tests, there also with the real programs and pretend models. There is no AI
// in it, and the app says so. Everything else is real: the messages, the files, the merging, the tests, the mistakes.
//
// Each part is a generator: it yields a list of steps, gets their results back (with the messages that arrived in
// "news"), and returns what the developer says at the end.
import { backend, frontend, tests } from './app.mjs';

export const REQUEST = 'Create a task management web application with a frontend, backend, persistent storage and automated tests.';
const json = (o) => JSON.stringify(o);
const CONTRACT = 'GET /api/tasks gives 200 and [{ id, title, done }]\nPOST /api/tasks with { title } gives 201 and the new task\nPATCH /api/tasks/:id with { title } or { done } gives 200 and the task\nDELETE /api/tasks/:id gives 204\nA mistake gives 4xx and { error }. An empty title is a mistake (400). done is true or false.';

// The names that the author of another part really uses come out of the contract, not out of this file.
export const names = (text) => ({ api: String(text).match(/GET (\/[\w/-]+)/)?.[1] || '/unknown', flag: String(text).match(/\{ id, title, (\w+) \}/)?.[1] || 'unknown' });
const settled = (text) => /GET \/[\w/-]+/.test(text || '');

export const PLAN = {
  summary: 'A small server in Node keeps the tasks in a JSON file and gives out one page that talks to it. No packages are needed.',
  decisions: [{ title: 'No packages', decision: 'Only what Node brings along: http, fs and its test runner', reason: 'It starts with one command and nothing can break by an update.' }, { title: 'Storage', decision: 'One JSON file, always written to a new file first and then renamed', reason: 'A crash never leaves half a file.' }],
  interfaces: [], commands: { test: 'node --test', start: 'node server.mjs' },
  tasks: [
    { id: 'T1', title: 'Server and storage', kind: 'backend', owner: 'claude-code', goal: 'A server that keeps tasks in a file and offers them as an API. It exports start({ port, file }) for the tests, and it gives out the files in public/. Its author settles the exact calls and fields and publishes them as "tasks API".', files: ['server.mjs', 'store.mjs', 'package.json'], needs: [], uses: ['tasks API'], done_when: ['Tasks can be added, listed, ticked off, renamed and deleted', 'They are still there after a restart', 'A task without a title is refused'], risk: 'normal', open: '' },
    { id: 'T2', title: 'The page', kind: 'frontend', owner: 'antigravity', goal: 'One clear page to add, tick off, filter and delete tasks, on phones and computers. It uses the tasks API.', files: ['public/'], needs: [], uses: ['tasks API'], done_when: ['Everything the API offers can be done on the page', 'Mistakes are shown in plain words'], risk: 'normal', open: '' },
    { id: 'T3', title: 'Tests', kind: 'tests', owner: 'codex', goal: 'Automated tests of the API and the page with node --test. Every test starts a server of its own on a free port.', files: ['tests/'], needs: [], uses: ['tasks API'], done_when: ['Every call of the API has a test', 'A restart is tested'], risk: 'normal', open: '' },
  ],
};
const THINKS = {
  antigravity: { approach: 'A page without a framework, and a small server with the tasks in a file.', best: 'claude-code', because: 'One file is enough for a single user, and it is the easiest to start.', strengths: 'Pages that work on every screen.' },
  'claude-code': { approach: 'Node without packages: a server, a JSON file that is written safely, and one page.', best: 'codex', because: 'Testing every call against a real server finds the most mistakes.', strengths: 'Servers, data and clear interfaces.' },
  codex: { approach: 'A server that can be started by the tests on a free port, so that every call is tested for real.', best: 'claude-code', because: 'It names the interface first, so all three can start at once.', strengths: 'Tests, and finding mistakes in edge cases.' },
};
const versions = (s) => [...s.matchAll(/^- (\S+) \(version (\w+),/gm)].map((m) => ({ path: m[1], version: m[2] }));

// step: { write(path, text), run(line), simul(tool, args), pause(ms) }
const everyone = {
  *Proposal({ me, pause }) { yield [pause(900)]; const t = THINKS[me]; return json({ size: 'medium', understanding: 'A task manager for one person, with a page, a server, lasting storage and tests.', approach: t.approach, parts: [{ title: 'Server', best: 'claude-code', because: 'It needs a clean interface' }, { title: 'Page', best: 'antigravity', because: 'It is about design' }, { title: 'Tests', best: 'codex', because: 'It needs somebody who looks for mistakes' }], agree_first: ['the calls and fields of the API'], risks: ['the page and the server use different names'], strengths: t.strengths }); },
  *Comparison({ me, pause }) { yield [pause(600)]; const t = THINKS[me]; return json({ best: t.best, because: t.because, take: ['Every test starts its own server'], objections: [] }); },
  *Plan({ pause }) { yield [pause(1200)]; return json(PLAN); },

  *Review({ prompt, run, pause }) {
    const files = versions(prompt), page = files.find((f) => f.path.endsWith('app.js')), code = files.filter((f) => /\.m?js$/.test(f.path));
    const [seen] = yield [run(page ? `cat ${page.path}` : code.length ? code.map((f) => `node --check ${f.path}`).join(' && ') : 'ls'), pause(500)];
    const unsafe = page && /innerHTML = .*title/.test(seen);
    return json({ status: unsafe ? 'CHANGES_REQUIRED' : 'APPROVED', reviewedFiles: files, issues: unsafe ? [{ severity: 'major', file: page.path, line: 0, description: 'The title of a task is put into the page as HTML. A title like <img src=x onerror=alert(1)> would run as code.', recommendation: 'Build the row with createElement and textContent.' }] : [], checked: ['read every changed file', ...(code.length ? ['the scripts can be loaded'] : [])], notChecked: [] });
  },

  *'Final check'({ run }) {
    const [out] = yield [run('node --test 2>&1 | grep -E "^(# |ℹ )(tests|pass|fail)"; ls -R . | head -40')];
    const good = /(#|ℹ) fail 0/.test(out);
    return json({ requirements: ['a frontend', 'a backend', 'persistent storage', 'automated tests'].map((text) => ({ text, met: good ? 'yes' : 'unknown', proof: good ? `The tests ran here: ${out.match(/pass \d+/)?.[0]}, fail 0` : 'The tests could not be run here' })), issues: [], summary: 'A task manager in the browser. You can add, tick off, filter and delete tasks, and they are kept in a file, also after a restart.', how_to_use: 'Run "npm start" and open http://localhost:3000. Run "npm test" for the tests.' });
  },
};

function* publish({ prompt, simul, pause }) {
  yield [pause(300)];
  yield [simul('share_interface', { name: 'tasks API', content: CONTRACT })];
  const id = prompt.match(/\[(m\d+)/)?.[1] || prompt.match(/id "(m\d+)"/)?.[1];
  yield [simul('answer_message', { id, text: `I publish it as "tasks API":\n${CONTRACT}` })];
  return 'Answered.';
}

export const parts = {
  'claude-code': {
    *Task({ id, prompt, write, run, pause }) {
      const names1 = names(CONTRACT);
      if (id !== 'T1') { yield [write('store.mjs', backend['store.mjs']({ ...names1, checked: true })), run('node --check store.mjs'), pause(500)]; return 'A title is now cleaned and checked in one place, for new tasks and for changes. An empty one gives 400 and says why.'; }
      yield [write('store.mjs', backend['store.mjs'](names1)), pause(900)];
      yield [write('package.json', backend['package.json'](names1)), write('server.mjs', backend['server.mjs'](names1)), pause(900)];
      yield [run('node --check server.mjs && node --check store.mjs')];
      return 'The server and the storage are there. I checked that both files load. I did not try every wrong input.';
    },
    // At the desk while the server is being written, or at the end of the work when the question came late.
    Question: publish,
    'Open messages': publish,
  },
  antigravity: {
    *Task({ write, simul, pause }) {
      yield [write('public/index.html', frontend['public/index.html']()), write('public/style.css', frontend['public/style.css']()), pause(700)];
      const [answer] = yield [simul('ask_agent', { to: 'claude-code', question: 'Which calls does the tasks API have, and what are the exact fields of a task? I need the path, the methods, and the name of the field that says a task is done.' })];
      yield [write('public/app.js', frontend['public/app.js'](names(answer))), pause(700)];
      return 'The page is there and uses the calls that Claude Code published. I did not see it together with the real server yet.';
    },
    *Fix({ simul, write, pause }) {
      const [api] = yield [simul('get_shared_decisions', { about: 'tasks API' })];
      yield [write('public/app.js', frontend['public/app.js']({ ...names(api), safe: true })), pause(400)];
      return 'The rows are built with textContent now, so a title is always text.';
    },
  },
  codex: {
    *Task({ prompt, write, run, simul, pause }) {
      yield [write('tests/helper.mjs', tests['tests/helper.mjs']()), pause(300)];
      // The contract is published while this is being written. It arrives by itself, in the middle of the work.
      let api = settled(prompt) ? prompt : '';
      for (let n = 0; !api && n < 40; n++) { const r = yield [run('node --check tests/helper.mjs'), pause(500)]; if (settled(r.news)) api = r.news; }
      if (!api) [api] = yield [simul('get_shared_decisions', { about: 'tasks API' })];
      yield [write('tests/api.test.mjs', tests['tests/api.test.mjs'](names(api))), write('tests/page.test.mjs', tests['tests/page.test.mjs'](names(api))), pause(500)];
      return 'There are tests for every call, for wrong input, for a restart and for the page. They need the finished server to run.';
    },
    *Fix({ prompt, run, simul }) {
      const failed = [...new Set([...prompt.matchAll(/^\s*(?:not ok \d+ - |✖ )(.+?)(?: \([\d.]+ms\))?$/gm)].map((m) => m[1]).filter((name) => !/\.m?js$/.test(name)))];
      yield [run('node --test tests/api.test.mjs 2>&1 | tail -30')];
      yield [simul('report_problem', { about: 'store.mjs', problem: `The test "${failed[0] || 'a task without a title is refused'}" fails: POST with an empty title gives 201 and saves a task without a title. The contract says it is a mistake (400).`, severity: 'major' })];
      return 'The tests are right. The server saves a task without a title, and I reported that to Claude Code.';
    },
  },
};

// The part for one piece of work. prompt: everything that simul ai said. null: there is nothing to play.
export function part(me, prompt, steps) {
  const [, kind, id = ''] = prompt.match(/^# (Proposal|Comparison|Plan|Task|Review|Fix|Question|Open messages|Final check)\b(?: again)?(?: of)?(?: (T\d+))?/m) || [];
  const f = kind && (parts[me]?.[kind] || everyone[kind]);
  return f ? f({ me, id, prompt, ...steps }) : null;
}

// For agents/practice.mjs: plays a part with real files, real commands and the real tools of the team.
export const STEPS = { write: (file, text) => ({ do: 'write', file, text }), run: (line) => ({ do: 'run', line }), simul: (tool, args) => ({ do: 'simul', tool, args }), pause: (ms) => ({ do: 'pause', ms }) };
export async function play(s) {
  const p = part(s.agent, s.text, STEPS);
  if (!p) return 'Fine.';
  for (let results; ;) {
    const { done, value } = p.next(results);
    if (done) return value;
    results = [];
    for (const step of value) {
      if (step.do === 'write') { await s.write(step.file, step.text); results.push('written'); }
      if (step.do === 'run') { const r = await s.run('/bin/sh', '-c', step.line); results.push(r.out + r.err); }
      if (step.do === 'simul') results.push(await s.tool(step.tool, step.args));
      if (step.do === 'pause') { await s.wait(step.ms); results.push(''); }
    }
    results.news = s.session.inbox.splice(0).join('\n');
  }
}

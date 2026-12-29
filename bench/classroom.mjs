// Measures the classroom, where the AIs are asked with API keys: how many calls a job takes, and how much text is sent.
// The services are scripts on this computer. So nothing is paid, and the numbers can be compared from one version to
// the next. They say nothing about how good an answer of a real AI is.
// node bench/classroom.mjs                      all situations, as a table
// node bench/classroom.mjs <folder>             the same with the version in that folder, for example an older one
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [folder = path.join(import.meta.dirname, '..'), only] = process.argv.slice(2), ROOT = path.resolve(folder);
const SITUATIONS = [
  { what: 'A small change', small: true },
  { what: 'Two parts, a new project' },
  { what: 'Two parts in a project of 200,000 characters', size: 200000 },
  { what: 'The same, every part debated (Deep)', size: 200000, mode: 'deep' },
  { what: 'Two parts that change files others need, 200,000', size: 200000, linked: true },
  { what: 'Two parts in a project of 400,000 characters', size: 400000 },
];

if (only === undefined) {
  const one = (i) => new Promise((ok) => { execFile(process.execPath, [fileURLToPath(import.meta.url), ROOT, `${i}`], { maxBuffer: 1e8 }, (e, out, err) => ok(e ? { status: err.trim().split('\n').at(-1) || e.message } : JSON.parse(out.trim().split('\n').at(-1)))); });
  // Two at a time, each in a process of its own, because the addresses of the services are read once.
  const results = [];
  for (let i = 0; i < SITUATIONS.length; i += 2) results.push(...await Promise.all(SITUATIONS.slice(i, i + 2).map((_, n) => one(i + n))));
  console.table(Object.fromEntries(SITUATIONS.map((s, i) => [s.what, results[i]])));
} else {
  const { size = 0, small, linked, mode = 'auto' } = SITUATIONS[only];
  // The files that the two parts write. When they are linked, they replace files of the project that others import.
  const [ONE, TWO] = linked ? ['src/module10.mjs', 'src/module20.mjs'] : ['add.mjs', 'sub.mjs'];
  const module = (i) => {
    let t = linked ? `import { item${i + 1}_0 } from './module${i + 1}.mjs';\nimport { item${i + 2}_0 } from './module${i + 2}.mjs';\n` : '';
    for (let k = 0; t.length < 4900; k++) t += `export function item${i}_${k}(value) { return value + ${k}; }\n`;
    return t;
  };
  const block = (file, code) => `<<<FILE ${file}>>>\n${code}\n<<<END>>>`, fenced = (o) => `\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
  const part = (id, title, file, brief) => ({ id, title, kind: 'logic', files: [file], needs: [], brief, done_when: ['it works'] });
  const PLAN = `Plan.${fenced({ must: ['adds numbers'], shared: 'add(a, b)', parts: [part(1, 'Adding', ONE, 'add two numbers'), part(2, 'Subtracting', TWO, 'subtract two numbers')] })}`;
  const code = { [ONE]: `${linked ? module(10) : ''}export const add = (a, b) => a + b;`, [TWO]: `${linked ? module(20) : ''}export const sub = (a, b) => a - b;` };
  // What a pretend AI answers, by a sentence that is in the question.
  const ANSWERS = [
    [/SIZE: SMALL/, () => (small ? `SIZE: SMALL\nBecause.\n${PLAN}` : 'SIZE: NORMAL\nBecause.\nI suggest something.')],
    [/Before anyone sees/, () => 'I suggest something.'],
    [/PLAN: GOOD/, () => 'PLAN: GOOD\nFine.'],
    [/Write one plan|Write the final plan|Write the plan/, () => PLAN],
    [/Say how you would build/, () => 'My idea'],
    [/Judge which idea/, (p) => `Hm.${fenced({ scores: Object.fromEntries([...p.matchAll(/^Idea ([A-F]):/gm)].map((m, i) => [m[1], 9 - 3 * i])) })}`],
    [/You build part/, (p) => { const file = /build part 1/.test(p) ? ONE : TWO; return `Made.\n${block(file, code[file])}`; }],
    [/You write its tests/, () => 'NO TESTS'],
    [/You write the tests that decide/, () => `Tests.\n${block('tests/whole.test.mjs', `import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from '../${ONE}';\ntest('adds', () => assert.equal(add(1, 2), 3));`)}`],
    [/Go through the list of what/, () => 'VERDICT: APPROVED\nReady.\n```json\n{"problems":[]}\n```'],
    [/VERDICT: APPROVE/, () => 'VERDICT: APPROVED\nFine.'],
    [/Tell the student/, () => 'Done.'],
  ];
  const seen = [], flat = (x) => (Array.isArray(x) ? x.map((b) => b.text ?? flat(b.content)).join('') : x);
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const b = JSON.parse(raw), service = req.url.startsWith('/v1/messages') ? 'claude' : req.url.includes('stream') ? 'gemini' : 'openai';
    const prompt = service === 'claude' ? flat(b.messages[0].content) : service === 'gemini' ? flat(b.contents[0].parts) : flat(b.input);
    seen.push(prompt.length);
    const text = ANSWERS.find(([when]) => when.test(prompt))?.[1](prompt) ?? 'I do not know this question.';
    const events = {
      claude: [{ type: 'message_start', message: { usage: {} } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }],
      gemini: [{ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }],
      openai: [{ type: 'response.output_text.delta', delta: text }, { type: 'response.completed', response: { usage: {} } }],
    }[service];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { SIMUL_CLAUDE_URL: url, SIMUL_GEMINI_URL: url, SIMUL_OPENAI_URL: url });
  // Up to version 0.3 all files were in the main folder.
  const { Room } = await import(pathToFileURL(['classroom/room.mjs', 'room.mjs'].map((f) => path.join(ROOT, f)).find(existsSync)));
  const dir = mkdtempSync(path.join(tmpdir(), 'simul-bench-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'src'));
  for (let i = 0; i < size / 5000; i++) writeFileSync(path.join(dir, 'src', `module${i}.mjs`), module(i));
  const seats = [['Claude', 'claude', 'claude-opus-5-6'], ['ChatGPT', 'openai', 'gpt-6.3-astra'], ['Gemini', 'gemini', 'gemini-3.8-flash']].map(([name, provider, model]) => ({ name, provider, model, key: 'k' }));
  const room = new Room({ id: 'bench', dir, title: 'Bench', seats, careful: false, mode, can: { node: false, chrome: null, python: null, why: 'off' } });
  await room.start('Add numbers and subtract numbers');
  console.log(JSON.stringify({ status: room.status, calls: seen.length, 'characters sent': seen.reduce((n, x) => n + x, 0), 'biggest call': Math.max(...seen) }));
  process.exit();
}

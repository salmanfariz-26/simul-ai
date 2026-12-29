// Runs whole classes against pretend Claude, Gemini and OpenAI servers that speak each service's real wire format.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { folder } from './fakes/folder.mjs';

const seen = [];
let brain; // (service, prompt, system, body) => text | { status, body } | { text, cut }
let current; // the class that is running
const flat = (x) => (Array.isArray(x) ? x.map((b) => b.text ?? flat(b.content)).join('') : x);
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of events) res.write(`event: ${e.type || 'x'}\ndata: ${JSON.stringify(e)}\n\n`); res.end(); };
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  if (req.url === '/api/version') return res.end('{"version":"0.14.2"}');
  const b = JSON.parse(raw);
  const service = req.url.startsWith('/v1/messages') ? 'claude' : req.url.includes('streamGenerateContent') ? 'gemini' : req.url === '/api/chat' ? 'local' : 'openai';
  const [prompt, system] = { claude: [flat(b.messages?.[0].content), b.system], gemini: [flat(b.contents?.[0].parts), b.system_instruction?.parts[0].text], openai: [flat(b.input), b.instructions], local: [b.messages?.at(-1).content, b.messages?.[0].content] }[service];
  const rec = { service, prompt, body: b, headers: req.headers, url: req.url, start: Date.now() };
  seen.push(rec);
  await new Promise((r) => setTimeout(r, 25));
  let r;
  try { r = await brain(service, prompt, system, b); } catch (e) { r = { status: 400, body: { error: { message: e.message } } }; }
  rec.answered = Date.now();
  if (r.status) { res.writeHead(r.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify(r.body)); }
  if (typeof r === 'string') r = { text: r };
  const mid = Math.ceil(r.text.length / 2), parts = [r.text.slice(0, mid), r.text.slice(mid)];
  if (service === 'claude') sse(res, [{ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'SECRET' } },
    ...parts.map((text) => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } })), { type: 'message_delta', delta: { stop_reason: r.cut ? 'max_tokens' : 'end_turn' }, usage: { output_tokens: 5 } }, { type: 'message_stop' }]);
  else if (service === 'gemini') sse(res, [{ candidates: [{ content: { parts: [{ text: 'SECRET', thought: true }] } }] }, ...parts.map((text, i) => ({ candidates: [{ content: { parts: [{ text }] }, ...(i && { finishReason: r.cut ? 'MAX_TOKENS' : 'STOP' }) }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 90, candidatesTokenCount: 5 } }))]);
  else if (service === 'local') res.end([{ message: { content: '', thinking: 'SECRET' } }, ...parts.map((content) => ({ message: { content } })), { done: true, done_reason: r.cut ? 'length' : 'stop', prompt_eval_count: Math.ceil((prompt.length + system.length) / 4), eval_count: 5 }].map((x) => `${JSON.stringify(x)}\n`).join(''));
  else sse(res, [...parts.map((delta) => ({ type: 'response.output_text.delta', delta })), { type: 'response.completed', response: { usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 90 }, output_tokens: 5 } } }]);
});

let Room, files;
before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { SIMUL_CLAUDE_URL: url, SIMUL_GEMINI_URL: url, SIMUL_OPENAI_URL: url, SIMUL_PRACTICE_SPEED: '500', SIMUL_CHROME_ARGS: process.getuid?.() === 0 ? '--no-sandbox' : '' });
  ({ Room } = await import('../classroom/room.mjs'));
  files = await import('../files.mjs');
});
after(() => server.close());

const NONE = { node: false, python: null, chrome: null, why: 'off for this test' };
const file = (p, c) => `<<<FILE ${p}>>>\n${c}\n<<<END>>>`;
const plan = (parts) => `My plan.\n\`\`\`json\n${JSON.stringify({ must: ['adds numbers'], shared: 'add(a, b)', parts })}\n\`\`\``;
const TWO = plan([
  { id: 1, title: 'Adding', kind: 'logic', files: ['add.mjs'], needs: [], brief: 'add', done_when: ['adds'] },
  { id: 2, title: 'Guide', kind: 'text', files: ['README.md'], needs: [], brief: 'guide', done_when: [] },
]);
const step = (p) => (/SIZE: SMALL/.test(p) ? 'size' : /Before anyone sees/.test(p) ? 'ideas' : /This plan could not be used/.test(p) ? 'fix-plan' : /PLAN: GOOD/.test(p) ? 'plan-review' : /Write the final plan/.test(p) ? 'final-plan' : /Write one plan/.test(p) ? 'plan'
  : /Say how you would build/.test(p) ? 'propose' : /Judge which idea/.test(p) ? 'rate' : /says a test is wrong/.test(p) ? 'settle' : /You build part/.test(p) ? 'work' : /You write its tests/.test(p) ? 'tests' : /You write the tests that decide/.test(p) ? 'whole-tests'
    : /Go through the list of what/.test(p) ? 'final-check' : /VERDICT: APPROVE/.test(p) ? 'review' : /Find the real cause/.test(p) ? 'fix' : /Tell the student/.test(p) ? 'finish' : '?');
const GOOD_TEST = `import test from 'node:test'; import assert from 'node:assert/strict'; import { add } from '../add.mjs'; test('adds', () => assert.equal(add(1, 2), 3));`;
// Scores ideas by who wrote them; the AI under test never sees this, only the shuffled ideas.
const rate = (p, points) => `Hm.\n\`\`\`json\n${JSON.stringify({ scores: Object.fromEntries([...p.matchAll(/^Idea ([A-F]):\n(\w+) idea/gm)].map((m) => [m[1], points[m[2]]])) })}\n\`\`\``;
function normal(service, p) {
  switch (step(p)) {
    case 'ideas': return `${service} suggests something.`;
    case 'size': return `SIZE: NORMAL\nIt has a few parts.\n${service} suggests something.`;
    case 'plan': case 'final-plan': return TWO;
    case 'plan-review': return 'PLAN: GOOD\nFine.';
    case 'propose': return `${service} idea`;
    case 'rate': return rate(p, { claude: 9, openai: 6, gemini: 5 });
    case 'work': return /build part 1/.test(p) ? `Made it.\n${file('add.mjs', 'export const add = (a, b) => a + b;')}` : `Made it.\n${file('README.md', 'Hi')}`;
    case 'tests': return `Tests.\n${file('tests/part1.test.mjs', GOOD_TEST)}`;
    case 'whole-tests': return `Tests.\n${file('tests/whole.test.mjs', GOOD_TEST)}`;
    case 'review': return 'VERDICT: APPROVED\nFine.';
    case 'final-check': return 'VERDICT: APPROVED\nReady.\n```json\n{"problems":[]}\n```';
    case 'finish': return 'All done.';
    default: throw new Error(`unknown prompt: ${p.slice(-200)}`);
  }
}
const on = (over) => (s, p) => { const f = over[step(p)]; const r = f && (typeof f === 'function' ? f(s, p) : f); return r || normal(s, p); };
const seatsOf = (...ps) => ps.map((p) => ({ name: { claude: 'Claude', gemini: 'Gemini', openai: 'ChatGPT' }[p], provider: p, model: { claude: 'claude-opus-5-6', openai: 'gpt-6.3-astra', gemini: 'gemini-3.8-flash' }[p], key: `key-${p}` }));
async function run(seats, b, { files: there = {}, ...opts } = {}) {
  brain = b; seen.length = 0;
  const dir = folder('room');
  for (const [f, text] of Object.entries(there)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
  const room = current = new Room({ id: 'x', dir, title: 't', seats, retryMs: 5, can: NONE, mode: 'deep', ...opts });
  await room.start('Add numbers');
  return { room, dir, msgs: room.history.filter((e) => e.type === 'msg'), at: (k) => seen.filter((s) => step(s.prompt) === k), read: (f) => readFileSync(path.join(dir, f), 'utf8') };
}
const RUNS = { can: undefined };
const ONE = plan([{ id: 1, title: 'Adding', kind: 'logic', files: ['add.mjs'], needs: [], brief: 'add', done_when: ['adds'] }]);
const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/module${i}.mjs`, `export function item${i}() { return ${i}; }\n// ${'filler '.repeat(700)}\n`]));
const part1 = (s) => /(You build|Check|now discusses) part 1\b/.test(s.prompt);
const states = (room, id) => room.history.filter((e) => e.type === 'part' && e.id === id).map((e) => e.status);
const checks = (msgs) => msgs.filter((m) => m.kind === 'review' || m.kind === 'final-review');
const CHAIN = plan([
  { id: 1, title: 'Adding', kind: 'logic', files: ['add.mjs'], needs: [], brief: 'add', done_when: ['adds'] },
  { id: 2, title: 'Summing', kind: 'logic', files: ['sum.mjs'], needs: [1], brief: 'sum a list with add', done_when: ['sums'] },
]);
const SUM = `Made it.\n${file('sum.mjs', "import { add } from './add.mjs'; export const sum = (list) => list.reduce(add, 0);")}`;
const chain = (over) => on({ plan: CHAIN, ...over, work: (s, p) => over.work?.(s, p) || (/build part 2/.test(p) && SUM) });

test('models on the own computer do the same without any key', async () => {
  const { room, msgs, read } = await run(['qwen3-coder:30b', 'gemma4:27b'].map((model, i) => ({ name: `Local model ${i + 1}`, provider: 'local', model, key: process.env.SIMUL_CLAUDE_URL })), on({ rate: (s, p) => rate(p, { local: 7 }) }));
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.match(read('add.mjs'), /a \+ b/);
  assert.ok(!msgs.some((m) => /SECRET/.test(m.text)));
  assert.deepEqual([...new Set(seen.map((x) => `${x.service} ${x.url} ${x.body.model}`))].sort(), ['local /api/chat gemma4:27b', 'local /api/chat qwen3-coder:30b'], 'nobody else is asked');
});

test('Claude, ChatGPT and Gemini plan, debate, build and finish', async () => {
  const { room, msgs, at, read } = await run(seatsOf('claude', 'openai', 'gemini'), normal);
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.match(read('add.mjs'), /a \+ b/);
  assert.ok(!at('ideas').some((s) => /suggests something/.test(s.prompt)), 'first ideas are independent');
  assert.match(at('plan')[0].prompt, /claude suggests[\s\S]*openai suggests/);
  const by = Object.fromEntries(seen.map((s) => [s.service, s]));
  assert.equal(by.claude.headers['x-api-key'], 'key-claude');
  assert.equal(by.claude.headers['anthropic-version'], '2026-10-21');
  assert.equal(by.gemini.headers['x-goog-api-key'], 'key-gemini');
  assert.equal(by.openai.headers.authorization, 'Bearer key-openai');
  assert.equal(at('work').find((s) => s.service === 'claude').body.output_config.effort, 'high');
  assert.ok(seen.some((s) => s.service === 'openai' && s.body.reasoning.effort === 'high'));
  const saved = read('.simul/room.json');
  assert.ok(!saved.includes('key-') && !saved.includes('SECRET'), 'no keys or hidden thinking on disk');
});

test('the next part is debated while the first is still being built', async () => {
  const slow = async () => { await new Promise((r) => setTimeout(r, 400)); };
  const { at } = await run(seatsOf('claude', 'openai'), (s, p) => (step(p) === 'work' && /build part 1/.test(p) ? slow().then(() => normal(s, p)) : normal(s, p)));
  const build = at('work').find((s) => /build part 1/.test(s.prompt));
  const later = at('propose').filter((s) => /discusses part 2/.test(s.prompt));
  assert.equal(later.length, 2);
  const votes = at('rate').filter((s) => /discusses part 2/.test(s.prompt));
  assert.equal(votes.length, 2);
  for (const d of votes) assert.ok(d.start > build.start && d.answered < build.answered, 'the whole debate ran during the build');
  assert.ok(later.some((d) => d.service === build.service), 'even the builder joins the next debate');
});

test('ideas are rated without names, and the better one builds', async () => {
  const { room, at } = await run(seatsOf('claude', 'openai'), on({ propose: (s) => `${s} idea. Claude and ChatGPT`, rate: (s, p) => rate(p, { claude: 4, openai: 8 }) }));
  assert.equal(room.parts[0].builder.name, 'ChatGPT');
  assert.ok(at('work').every((s) => s.service === 'openai'));
  for (const s of at('rate')) assert.ok(!/Claude and ChatGPT/.test(s.prompt.split('Nobody is told')[1]));
});

test('two AIs that each favour themselves equally end in a close call, built twice and settled by real tests', async () => {
  const { room, msgs, read } = await run(seatsOf('claude', 'openai'), on({
    rate: (s, p) => rate(p, { claude: s === 'claude' ? 9 : 5, openai: s === 'openai' ? 9 : 5 }),
    work: (s, p) => s === 'claude' && /build part 1/.test(p) && `Mine.\n${file('add.mjs', 'export const add = (a, b) => a - b;')}`,
  }), RUNS);
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.ok(msgs.some((m) => /too close to call/.test(m.text)));
  assert.ok(msgs.some((m) => /tests picked ChatGPT/.test(m.text)));
  assert.match(read('add.mjs'), /a \+ b/);
  assert.equal(room.record.rows['openai:gpt-6.3-astra'].logic.wins, 1);
  assert.equal(room.record.rows['claude:claude-opus-5-6'].logic.first, 0);
  assert.deepEqual([msgs.at(-1).tests.passed, msgs.at(-1).tests.failed], [2, 0]);
});

test('failing tests are fixed from the real error', async () => {
  const { room, at, read } = await run(seatsOf('claude', 'openai'), on({
    work: (s, p) => /build part 1/.test(p) && `Mine.\n${file('add.mjs', 'export const add = (a, b) => a - b;')}`,
    fix: `Wrong sign.\n${file('add.mjs', 'export const add = (a, b) => a + b;')}`,
  }), RUNS);
  assert.equal(room.status, 'done');
  assert.match(at('fix')[0].prompt, /-1 !== 3|actual: -1/);
  assert.match(read('add.mjs'), /a \+ b/);
  assert.equal(room.record.rows['claude:claude-opus-5-6'].logic.first, 0, 'a fix means it was not right at the first try');
});

test('a wrong test can be disputed, and another AI decides', async () => {
  const { room, msgs, at, read } = await run(seatsOf('claude', 'openai'), on({
    tests: `Tests.\n${file('tests/part1.test.mjs', GOOD_TEST.replace(', 3)', ', 4)'))}`,
    fix: 'The code is right.\nDISPUTE: "adds" expects 4, but 1 + 2 is 3.',
    settle: `True, my mistake.\n${file('tests/part1.test.mjs', GOOD_TEST)}`,
  }), RUNS);
  assert.equal(room.status, 'done');
  assert.notEqual(at('settle')[0].service, at('fix')[0].service);
  assert.match(read('tests/part1.test.mjs'), /, 3\)/);
  assert.deepEqual(msgs.at(-1).open, []);
});

test('a problem that stays is reported at the end, and builders can not touch the tests', async () => {
  const { room, msgs, read } = await run(seatsOf('claude', 'openai'), on({
    work: (s, p) => /build part 1/.test(p) && `Mine.\n${file('add.mjs', 'export const add = () => 0;')}\n${file('tests/part1.test.mjs', '')}`,
    fix: `Tried.\n${file('tests/part1.test.mjs', 'import test from "node:test"; test("x", () => {});')}`,
  }), RUNS);
  assert.equal(room.status, 'done');
  assert.match(read('tests/part1.test.mjs'), /assert\.equal/);
  assert.ok(msgs.at(-1).tests.failed > 0 && msgs.at(-1).open.length > 0);
  assert.ok(seen.length < 60, `stops trying (${seen.length} calls)`);
});

test('a review can send work back', async () => {
  let n = 0;
  const { read } = await run(seatsOf('claude', 'openai'), on({ review: (s, p) => /Check part 1/.test(p) && !n++ && 'VERDICT: CHANGES_REQUIRED\nUse a comment.', fix: `Done.\n${file('add.mjs', '// adds\nexport const add = (a, b) => a + b;')}` }));
  assert.match(read('add.mjs'), /\/\/ adds/);
});

test('track record decides only after enough results', async () => {
  const { Record } = await import('../team/record.mjs');
  const record = new Record();
  const c = 'claude:claude-opus-5-6', o = 'openai:gpt-6.3-astra';
  const even = on({ rate: (s, p) => rate(p, { claude: 7, openai: 7 }) });
  for (let i = 0; i < 2; i++) { record.part(o, 'logic', true); record.part(c, 'logic', false); }
  assert.equal(record.rate(o, 'logic'), null);
  for (let i = 0; i < 3; i++) { record.part(o, 'logic', true); record.part(c, 'logic', false); }
  const { room, msgs } = await run(seatsOf('claude', 'openai'), even, { record });
  assert.equal(room.parts.find((p) => p.title === 'Adding').builder.name, 'ChatGPT');
  assert.ok(msgs.some((m) => /earlier parts like this/.test(m.text)));
});

test('an AI with a bad key leaves and the others finish its work', async () => {
  const { room, read, msgs } = await run(seatsOf('claude', 'openai'), on({ work: (s) => s === 'claude' && { status: 401, body: { error: { message: 'bad key' } } } }));
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.ok(read('add.mjs') && read('README.md'));
  assert.equal(msgs.filter((m) => /Claude had to leave/.test(m.text)).length, 1);
});

test('rate limits are retried', async () => {
  let n = 0;
  const { room, msgs } = await run(seatsOf('claude', 'openai'), (s, p) => (s === 'openai' && n++ < 2 ? { status: 429, body: { error: { message: 'slow down' } } } : normal(s, p)));
  assert.equal(room.status, 'done');
  assert.ok(!msgs.some((m) => m.kind === 'problem'));
});

test('a reply cut at the length limit is continued', async () => {
  let first = true;
  const { read } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => { if (/build part 1/.test(p) && first) { first = false; return { text: 'Here.\n<<<FILE add.mjs>>>\nexport const', cut: true }; } } }));
  assert.match(read('add.mjs'), /a \+ b/);
});

test('a planned file that never arrives is reported, not hidden', async () => {
  const { msgs } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && 'I forgot.', fix: 'No.' }));
  assert.match(msgs.at(-1).open.join('\n'), /add\.mjs: Is in the plan but was never made\./);
});

test('the call limit and the stop button both end the class', async () => {
  const a = await run(seatsOf('claude', 'openai'), normal, { maxCalls: 10 });
  assert.equal(a.room.status, 'stopped');
  assert.ok(seen.length <= 10, 'never more calls than the limit');
  brain = normal; seen.length = 0;
  const room = new Room({ id: 'x', dir: folder('room'), title: 't', seats: seatsOf('claude', 'openai'), can: NONE });
  const end = room.start('x'); setTimeout(() => room.stop(), 60); await end;
  assert.equal(room.status, 'stopped');
  const n = seen.length; await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.length, n, 'no calls after stopping');
});

test('a class that is stopped saves everything before it says it has stopped', async () => {
  brain = normal; seen.length = 0;
  const dir = folder('room');
  const room = new Room({ id: 'x', dir, title: 't', seats: seatsOf('claude', 'openai'), can: NONE });
  const saved = () => JSON.parse(readFileSync(path.join(dir, '.simul', 'room.json'), 'utf8')).history;
  const end = room.start('x');
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`big/${i}.txt`, 'x'.repeat(300_000)]));
  await new Promise((r) => setTimeout(r, 40));
  const writing = room.keep(many, room.seats[0]);
  room.stop(); await end;
  assert.equal(saved().at(-1).status, 'stopped');
  assert.equal(saved().length, room.history.length, 'nothing is missing from the saved discussion');
  for (const [f, text] of Object.entries(many)) assert.equal(readFileSync(path.join(dir, f), 'utf8').length, text.length, `${f} is complete`);
  await writing;
  await assert.rejects(room.keep({ 'late.js': 'late' }, room.seats[0]), 'nothing is written once the class is over');
  assert.equal(existsSync(path.join(dir, 'late.js')), false);
});

test('the saved discussion can be read at any moment, also while it is being saved', async () => {
  const dir = folder('room');
  const room = new Room({ id: 'x', dir, title: 't', seats: seatsOf('claude'), can: NONE });
  const file = path.join(dir, '.simul', 'room.json');
  room.say('room', 'x'.repeat(3_000_000)); await room.save();
  let going = true, reads = 0;
  const reader = (async () => { while (going) { JSON.parse(await readFile(file, 'utf8')); reads++; } })();
  await Promise.all(Array.from({ length: 12 }, (_, i) => { room.say('room', `${i}`); return room.save(); }));
  going = false; await reader;
  assert.ok(reads > 1);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).history.length, 13, 'the newest state is the one that stays');
  // Messages that follow each other quickly must not put the saving off for ever.
  const before = room.history.length;
  for (let i = 0; i < 30; i++) { room.say('room', 'quick'); await new Promise((r) => setTimeout(r, 25)); }
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).history.length > before, 'saved in between');
  clearTimeout(room.saving);
});

test('every AI gone ends the class with a reason', async () => {
  const { room, msgs } = await run(seatsOf('claude'), () => ({ status: 401, body: { error: { message: 'bad key' } } }));
  assert.equal(room.status, 'failed');
  assert.match(msgs.at(-1).text, /Every AI has left/);
});

test('one AI alone can finish, and a follow-up sees the files', async () => {
  const { room, dir } = await run(seatsOf('claude'), normal);
  assert.equal(room.status, 'done');
  seen.length = 0;
  const again = new Room({ id: 'x', dir, title: 't', seats: seatsOf('openai'), history: room.history, can: NONE });
  await again.start('Make it blue');
  assert.equal(again.status, 'done');
  assert.match(seen[0].prompt, /<<<FILE add\.mjs>>>/);
  assert.equal(again.nameOf('s0'), 'Claude');
  assert.equal(again.nameOf('s1'), 'ChatGPT');
});

test('plans: circles are refused, shared files take turns, needed parts come first', async () => {
  const { room } = await run(seatsOf('claude'), normal);
  const t = (id, needs, f) => ({ id, title: `t${id}`, kind: 'logic', files: [f], needs });
  assert.match(room.readPlan(plan([t(1, [2], 'a'), t(2, [1], 'b')])).error, /circle/);
  assert.deepEqual(room.readPlan(plan([t(1, [], 'a'), t(2, [], 'a')])).parts[1].needs, [1]);
  assert.match(room.readPlan(plan([t(1, [], '../x')])).error, /can not be used: \.\.\/x/);
  const r = room.readPlan(plan([t('x', ['y'], 'a'), t('y', [], 'b')])).parts;
  assert.deepEqual(r.map((p) => [p.id, p.title, p.needs]), [[1, 'ty', []], [2, 'tx', [1]]]);
});

// ---- nothing counts as checked without a clear verdict ----

test('verdicts: only a clear one counts', async () => {
  const { readVerdict } = await import('../classroom/verdict.mjs');
  const state = (t, list) => readVerdict(t, list).state;
  assert.equal(state('VERDICT: APPROVED\nFine.'), 'approved');
  assert.equal(state('\n**VERDICT: APPROVED**\n'), 'approved');
  assert.equal(state('VERDICT: CHANGES_REQUIRED\nadd() gives NaN.'), 'changes');
  assert.equal(state('VERDICT: VERIFICATION_FAILED\nadd.mjs was not there.'), 'failed');
  for (const bad of ['', 'Broken. Cannot verify the work.', 'I can not say VERDICT: APPROVED', 'VERDICT: APPROVED if you add a test', 'VERDICT: APPROVED\nHm.\nVERDICT: CHANGES_REQUIRED\nNo.',
    'VERDICT: CHANGES_REQUIRED', 'VERDICT: MAYBE\nHm.', 'VERDICT: APPROVED, CHANGES_REQUIRED or VERIFICATION_FAILED']) assert.equal(state(bad), undefined, bad);
  const list = (v, problems) => state(`VERDICT: ${v}\nHm.\n\`\`\`json\n${JSON.stringify({ problems })}\n\`\`\``, true);
  assert.equal(list('APPROVED', []), 'approved');
  assert.equal(list('CHANGES_REQUIRED', [{ file: 'a', problem: 'x' }]), 'changes');
  assert.equal(list('APPROVED', [{ file: 'a', problem: 'x' }]), undefined, 'approves and complains');
  assert.equal(list('CHANGES_REQUIRED', []), undefined, 'complains about nothing');
  assert.equal(list('CHANGES_REQUIRED', [{ file: 'a' }]), undefined, 'a problem without words');
  assert.equal(state('VERDICT: APPROVED\nReady.', true), undefined, 'the list is missing');
});

test('when nobody gives a clear verdict, nothing is approved', async () => {
  const { room, msgs } = await run(seatsOf('claude', 'openai', 'gemini'), on({ review: 'Broken. Cannot verify the work.', 'final-check': 'Broken. Cannot verify the work.' }));
  assert.deepEqual(checks(msgs).filter((m) => m.ok || m.state === 'approved'), []);
  assert.ok(room.parts.every((p) => p.status === 'failed'), room.parts.map((p) => p.status).join());
  assert.ok(msgs.at(-1).open.some((o) => /add\.mjs.*(not|nobody).*check/i.test(o)), msgs.at(-1).open.join('\n'));
});

test('an unclear verdict is asked for again, then another AI checks', async () => {
  const { room, at } = await run(seatsOf('claude', 'openai', 'gemini'), on({ review: (s, p) => /Check part 1/.test(p) && s === 'openai' && 'Looks fine, VERDICT: APPROVED I guess' }));
  const asked = at('review').filter((s) => /Check part 1/.test(s.prompt));
  assert.deepEqual(asked.map((s) => s.service), ['openai', 'openai', 'gemini']);
  assert.match(asked[1].prompt, /last reply could not be used/);
  assert.equal(room.parts[0].status, 'verified');
});

test('a check that breaks off is not an approval', async () => {
  const { room, msgs } = await run(seatsOf('claude', 'openai'), on({ review: () => ({ status: 400, body: { error: { message: 'broken request' } } }) }));
  assert.ok(states(room, 1).includes('failed'), states(room, 1).join());
  assert.deepEqual(msgs.filter((m) => m.kind === 'review' && (m.ok || m.state === 'approved')), []);
});

test('fixed work is checked again before it counts as finished', async () => {
  let n = 0;
  const { room, at } = await run(seatsOf('claude', 'openai'), on({
    review: (s, p) => /Check part 1/.test(p) && ++n < 3 && `VERDICT: CHANGES_REQUIRED\nRemark ${n}.`,
    fix: () => `Done.\n${file('add.mjs', `// fix ${n}\nexport const add = (a, b) => a + b;`)}`,
  }));
  const asked = at('review').filter((s) => /Check part 1/.test(s.prompt));
  assert.equal(asked.length, 3);
  assert.match(asked[2].prompt, /\/\/ fix 2/);
  assert.match(asked[2].prompt, /Remark 2/, 'the checker sees what was wrong before');
  assert.equal(room.parts[0].status, 'verified');
});

// ---- unfinished work does not unlock other work ----

test('a part without its files is not finished, and what needs it is not started', async () => {
  const { room, msgs, at } = await run(seatsOf('claude', 'openai'), chain({ work: (s, p) => /build part 1/.test(p) && 'I forgot.', fix: 'No.' }));
  assert.equal(room.parts[0].status, 'failed');
  assert.equal(room.parts[1].status, 'blocked');
  assert.equal(at('work').filter((s) => /build part 2/.test(s.prompt)).length, 0);
  assert.equal(new Set(at('work').map((s) => s.service)).size, 2, 'both AIs tried');
  const { open } = msgs.at(-1);
  assert.match(open[0], /"Adding".*not finished/);
  assert.match(open[1], /"Summing".*not finished/);
  assert.equal(open.length, 2, `each problem once:\n${open.join('\n')}`);
});

test('a part that was never built is not finished, also when its files were there before', async () => {
  const { room, msgs, at } = await run(seatsOf('claude', 'openai'), chain({ work: (s, p) => /build part 1/.test(p) && 'I forgot.', fix: 'No.' }), { files: { 'sum.mjs': '// old' } });
  assert.equal(room.parts[1].status, 'blocked');
  assert.ok(at('fix').some((s) => /sum\.mjs: It was not built, because it needs "Adding"/.test(s.prompt)), 'the last check knows it');
  assert.ok(msgs.at(-1).open.some((o) => /"Summing"/.test(o)), msgs.at(-1).open.join('\n'));
});

test('a remark that was never solved goes along to the last check, also when no file was changed', async () => {
  const { room, at, msgs } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && 'Nothing to do.', review: (s, p) => /Check part 1/.test(p) && 'VERDICT: CHANGES_REQUIRED\nIt still subtracts.', fix: 'I see nothing wrong.' }), { files: { 'add.mjs': 'export const add = (a, b) => a - b;' } });
  assert.ok(states(room, 1).includes('failed'));
  for (const s of at('final-check')) {
    assert.match(s.prompt, /The files to check:[\s\S]*<<<FILE add\.mjs>>>[\s\S]*(Other|Files they depend on|The parts are put together)/);
    assert.match(s.prompt, /It still subtracts[\s\S]*I see nothing wrong/);
  }
  assert.equal(room.parts[0].status, 'verified', 'both read it again with the remark, and approved it');
  assert.deepEqual(msgs.at(-1).open, []);
});

test('a part that nobody could make is not finished, also when its file was there before', async () => {
  const { room, at, msgs } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && { status: 400, body: { error: { message: 'too long' } } }, fix: 'No.' }), { files: { 'add.mjs': '// old' } });
  assert.equal(room.parts[0].status, 'failed');
  assert.match(at('fix')[0].prompt, /add\.mjs: Nobody delivered add\.mjs/);
  assert.match(msgs.at(-1).open.join('\n'), /"Adding" is not finished/);
});

test('a file that no AI can read is never approved', async () => {
  const picture = (files) => plan([{ id: 1, title: 'Logo', kind: 'look', files, needs: [], brief: 'use the logo', done_when: ['shows'] }]);
  const there = { files: { 'logo.png': '\0\0', 'index.html': '<p>x</p>' } };
  const only = await run(seatsOf('claude', 'openai'), on({ plan: picture(['logo.png']), work: 'Nothing to change.', fix: 'No.' }), there);
  assert.equal(only.room.parts[0].status, 'failed', 'nothing in it was read');
  assert.equal(only.at('review').length, 0, 'nobody is asked to approve nothing');
  const both = await run(seatsOf('claude', 'openai'), on({ plan: picture(['logo.png', 'index.html']), work: `Done.\n${file('index.html', '<img src="logo.png">')}` }), there);
  assert.equal(both.room.parts[0].status, 'verified', 'a picture that was there and did not change needs no check');
});

test('a repair that nobody can make does not end the class', async () => {
  const broken = { status: 400, body: { error: { message: 'too long' } } };
  const { room, msgs } = await run(seatsOf('claude', 'openai', 'gemini'), on({ review: (s, p) => /Check part 1/.test(p) && 'VERDICT: CHANGES_REQUIRED\nWrong.', fix: () => broken, 'final-check': (s, p) => /<<<FILE add\.mjs>>>/.test(p) && `VERDICT: CHANGES_REQUIRED\nWrong.\n\`\`\`json\n${JSON.stringify({ problems: [{ file: 'add.mjs', problem: 'Wrong.' }] })}\n\`\`\`` }));
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.deepEqual(room.parts.map((p) => p.status), ['failed', 'verified']);
  assert.match(msgs.at(-1).open.join('\n'), /"Adding" is not finished.*Wrong/s);
});

test('if one AI does not deliver a file, another one makes it', async () => {
  const { room, read } = await run(seatsOf('claude', 'openai'), chain({ work: (s, p) => s === 'claude' && /build part 1/.test(p) && 'I forgot.' }));
  assert.deepEqual(room.parts.map((p) => p.status), ['verified', 'verified']);
  assert.equal(room.parts[0].builder.name, 'ChatGPT');
  assert.match(read('sum.mjs'), /reduce/);
});

test('a failed part gets a second go by another AI, so what needs it can still be built', async () => {
  const wrong = file('add.mjs', 'export const add = (a, b) => a - b;');
  const { room, msgs, read } = await run(seatsOf('claude', 'openai'), chain({ work: (s, p) => s === 'claude' && /build part 1/.test(p) && `Mine.\n${wrong}`, fix: `Tried.\n${wrong}` }), RUNS);
  assert.ok(states(room, 1).includes('failed') && states(room, 2).includes('blocked'));
  assert.deepEqual(room.parts.map((p) => p.status), ['verified', 'verified'], msgs.at(-1).text);
  assert.match(read('add.mjs'), /a \+ b/);
  assert.ok(read('sum.mjs'));
  const work = (n) => seen.filter((s) => new RegExp(`You build part ${n}`).test(s.prompt)).at(-1).prompt;
  assert.match(work(1), /earlier version of this part did not pass/);
  assert.doesNotMatch(work(2), /earlier version/, 'part 2 is new');
});

test('plans: parts that need something that does not exist are refused', async () => {
  const { room } = await run(seatsOf('claude'), normal);
  const t = (id, needs, f = `${id}.js`) => ({ id, title: `t${id}`, kind: 'logic', files: [f], needs });
  assert.match(room.readPlan(plan([t(1, []), t(2, [7])])).error, /"t2".*7/);
  assert.match(room.readPlan(plan([t(1, []), t(1, [], 'b.js')])).error, /same id/);
  assert.match(room.readPlan(plan([t(1, [1])])).error, /itself|circle/);
  assert.match(room.readPlan(plan([{ ...t(1, []), files: ['a.js', '../x.js'] }])).error, /\.\.\/x\.js/);
});

test('a plan with a dependency that does not exist goes back to be corrected', async () => {
  const { room, at } = await run(seatsOf('claude', 'openai'), chain({ plan: CHAIN.replace('"needs":[1]', '"needs":[9]'), 'fix-plan': CHAIN }));
  assert.match(at('fix-plan')[0].prompt, /"Summing".*9/);
  assert.deepEqual(room.parts[1].needs, [1]);
});

// ---- every AI gets what it needs, not everything ----

test('an AI gets the files it needs, not the whole project', async () => {
  const { at } = await run(seatsOf('claude', 'openai'), normal, { files: { ...many(40), 'src/money.mjs': 'export const money = (n) => `${n} EUR`;', 'add.mjs': "import { money } from './src/money.mjs';\nexport const add = (a, b) => money(a);", 'src/till.mjs': "import { add } from '../add.mjs';" } });
  const { prompt } = at('work').find(part1);
  assert.match(prompt, /<<<FILE add\.mjs>>>/, 'the file it changes');
  assert.match(prompt, /<<<FILE src\/money\.mjs>>>/, 'what that file uses');
  assert.match(prompt, /<<<FILE src\/till\.mjs>>>/, 'what uses that file');
  assert.doesNotMatch(prompt, /<<<FILE src\/module7\.mjs>>>/, 'nothing that has nothing to do with it');
  assert.match(prompt, /src\/module7\.mjs.*item7/, 'but it knows the file is there and what it holds');
  const sent = seen.reduce((n, s) => n + s.prompt.length, 0);
  assert.ok(sent < 200_000, `the whole class was sent ${sent} characters, more than the project itself`);
});

test('a small project is simply shown whole', async () => {
  const { at } = await run(seatsOf('claude', 'openai'), normal, { files: { 'notes.txt': 'NOTHING TO DO WITH IT' } });
  assert.match(at('work').find(part1).prompt, /NOTHING TO DO WITH IT/);
});

test('an AI can ask for a file it was not given, but not for a hidden one or one outside the project', async () => {
  const { room, at } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && !/<<<FILE src\/module7/.test(p) && 'NEED: src/module7.mjs, .env, ../x.txt' }), { files: { ...many(40), '.env': 'SECRET=1' } });
  const asked = at('work').filter(part1);
  assert.equal(asked.length, 2);
  assert.match(asked[1].prompt, /<<<FILE src\/module7\.mjs>>>[\s\S]*item7/);
  assert.ok(!seen.some((s) => s.prompt.includes('SECRET=1')));
  assert.equal(room.parts[0].status, 'verified');
});

test('part of a very long file can be asked for by line', async () => {
  const lines = Array.from({ length: 9000 }, (_, i) => `const line${i + 1} = ${i}; // ${'z'.repeat(30)}`);
  const { at } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && !/const line7001 /.test(p) && 'NEED: src/long.mjs:7000-7010' }), { files: { ...many(9), 'src/long.mjs': lines.join('\n') } });
  const asked = at('work').filter(part1);
  assert.match(asked[1].prompt, /const line7000 [\s\S]*const line7010 /);
  assert.doesNotMatch(asked[1].prompt, /const line7011 /);
});

test('an AI that keeps asking for files has to go on with what it has', async () => {
  const { room } = await run(seatsOf('claude', 'openai'), on({ propose: 'NEED: src/module1.mjs', work: (s, p) => /build part 1/.test(p) && !/no more files/i.test(p) && 'NEED: src/module2.mjs' }), { files: many(40) });
  assert.equal(room.status, 'done');
  assert.ok(seen.length < 45, `${seen.length} calls`);
});

test('the work under review always reaches the reviewer, however large the project is', async () => {
  const { at, room } = await run(seatsOf('claude', 'openai', 'gemini'), normal, { files: { 'a.txt': 'x'.repeat(399_990) } });
  for (const s of at('review').filter(part1)) assert.match(s.prompt, /<<<FILE add\.mjs>>>/);
  assert.equal(at('final-check').length, 3);
  for (const s of at('final-check')) assert.ok(/<<<FILE add\.mjs>>>/.test(s.prompt) && /<<<FILE README\.md>>>/.test(s.prompt));
  assert.ok(room.parts.every((p) => p.status === 'verified'));
});

test('tests run however large the project is', async () => {
  const { msgs } = await run(seatsOf('claude', 'openai'), normal, { ...RUNS, files: { 'a.txt': 'x'.repeat(399_990) } });
  assert.deepEqual([msgs.at(-1).tests.passed, msgs.at(-1).tests.failed], [2, 0]);
});

test('work too large for one prompt is read in pieces, and one bad piece stops it', async () => {
  const lines = (name, n) => Array.from({ length: n }, (_, i) => `export const ${name}${i} = ${i}; // ${'z'.repeat(40)}`);
  const all = [...lines('a', 1500), ...lines('b', 6000)];
  let fixed = false;
  const { room, at } = await run(seatsOf('claude', 'openai'), on({
    plan: plan([{ id: 1, title: 'Adding', kind: 'logic', files: ['a.mjs', 'b.mjs'], needs: [], brief: 'add', done_when: ['adds'] }]),
    work: `Made it.\n${file('a.mjs', lines('a', 1500).join('\n'))}\n${file('b.mjs', lines('b', 6000).join('\n'))}`,
    review: (s, p) => /const b5999 /.test(p) && !fixed && 'VERDICT: CHANGES_REQUIRED\nb5999 is wrong.',
    fix: () => { fixed = true; return `Better.\n${file('a.mjs', '// new')}`; },
  }));
  const first = at('review').filter((s) => s.start < at('fix')[0].start);
  assert.ok(first.length >= 3, `${first.length} pieces`);
  for (const s of first) assert.ok(s.prompt.length < 160_000, `${s.prompt.length} characters in one prompt`);
  const read = first.map((s) => s.prompt).join('\n');
  assert.deepEqual(all.filter((l) => !read.includes(l)), [], 'every line was read');
  assert.equal(room.parts[0].status, 'verified');
});

test('what the student says during the class reaches the AIs', async () => {
  let said = false;
  const { at } = await run(seatsOf('claude', 'openai'), on({ propose: () => { if (!said) current.say('you', 'Use metres.'); said = true; } }));
  for (const k of ['work', 'review', 'final-check']) for (const s of at(k)) assert.match(s.prompt, /Use metres\./, k);
});

test('text that is sent again is marked for the cache, with the same words in the same place', async () => {
  const { at, room } = await run(seatsOf('claude', 'openai'), normal, { files: many(9) });
  const marked = { claude: (s) => s.body.messages[0].content.filter((b) => b.cache_control), openai: (s) => s.body.input[0].content.filter((b) => b.prompt_cache_breakpoint) };
  for (const who of ['claude', 'openai']) {
    const [a, b] = ['propose', 'rate'].map((k) => at(k).filter(part1).find((s) => s.service === who));
    const same = (s) => marked[who](s).map((x) => x.text).join('');
    assert.ok(same(a).length > 200 && a.prompt.startsWith(same(a)), who);
    assert.equal(same(a), same(b), who);
  }
  assert.ok(seen.every((s) => s.service !== 'claude' || !s.body.messages[0].content.at(-1).cache_control), 'the part that changes is not stored');
  assert.ok(seen.every((s) => s.service !== 'openai' || s.body.prompt_cache_options.mode === 'explicit'));
  const usage = room.history.filter((e) => e.type === 'usage');
  assert.ok(usage.every((u) => u.input === 100 && u.cached === 90), JSON.stringify(usage[0]));
});

test('OpenAI models without these cache settings still work', async () => {
  const old = seatsOf('claude', 'openai'); old[1].model = 'gpt-5.4';
  await run(old, normal);
  assert.ok(seen.some((s) => s.service === 'openai') && seen.every((s) => s.service !== 'openai' || !JSON.stringify(s.body).includes('prompt_cache')));
  const { room, msgs } = await run(seatsOf('claude', 'openai'), (s, p, _, body) => (s === 'openai' && body.prompt_cache_options ? { status: 400, body: { error: { message: "Unknown parameter: 'prompt_cache_options'." } } } : normal(s, p)));
  assert.equal(room.status, 'done');
  assert.ok(!msgs.some((m) => m.kind === 'problem'), msgs.find((m) => m.kind === 'problem')?.text);
});

// ---- as much teamwork as the job needs ----

test('a small job goes fast: one plan, one builder, and tests and a check by another AI', async () => {
  const { room, at, msgs } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${ONE}` }), { ...RUNS, mode: 'auto' });
  assert.equal(room.level, 'fast');
  assert.deepEqual(seen.map((s) => step(s.prompt)).sort(), ['review', 'size', 'tests', 'work']);
  for (const k of ['review', 'tests']) assert.notEqual(at(k)[0].service, at('work')[0].service);
  assert.equal(room.parts[0].status, 'verified');
  const end = msgs.at(-1);
  assert.deepEqual([end.kind, end.tests.passed, end.tests.failed, end.open.length], ['finish', 1, 0, 0]);
});

test('a small job that goes wrong is still fixed and checked', async () => {
  const { room, read } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${ONE}`, work: `Mine.\n${file('add.mjs', 'export const add = (a, b) => a - b;')}`, fix: `Wrong sign.\n${file('add.mjs', 'export const add = (a, b) => a + b;')}` }), { ...RUNS, mode: 'auto' });
  assert.match(read('add.mjs'), /a \+ b/);
  assert.equal(room.parts[0].status, 'verified');
});

test('automatic: bigger jobs get more teamwork, and an unclear answer never counts as small', async () => {
  const four = plan([1, 2, 3, 4].map((id) => ({ id, title: `t${id}`, kind: 'logic', files: [`f${id}.mjs`], needs: [], brief: '', done_when: [] })));
  for (const [size, level] of [['SIZE: NORMAL\nA few parts.\nMy idea: one file.', 'balanced'], ['SIZE: COMPLEX\nHard.\nMy idea: many files.', 'deep'], ['Small, I think.', 'balanced'], [`SIZE: SMALL\nEasy.\n${four}`, 'balanced']]) {
    const { room, at } = await run(seatsOf('claude', 'openai'), on({ size }), { mode: 'auto' });
    assert.equal(room.level, level, size);
    assert.equal(room.status, 'done');
    if (/My idea/.test(size)) {
      assert.equal(at('ideas').length, 1, 'the first AI already gave its idea');
      assert.match(at('plan')[0].prompt, /My idea/);
      assert.doesNotMatch(at('ideas')[0].prompt, /My idea/, 'ideas stay independent');
    }
  }
});

test('balanced: simple parts skip the debate, two AIs debate the others, one reads the result', async () => {
  const t = (id, more) => ({ id, title: `Thing ${id}`, kind: 'logic', files: [`f${id}.mjs`], needs: [], brief: 'x', done_when: ['works'], ...more });
  const { room, at } = await run(seatsOf('claude', 'openai', 'gemini'), on({ plan: plan([t(1), t(2), t(3), t(4, { files: ['README.md'], kind: 'text', simple: true })]), work: (s, p) => { const n = p.match(/You build part (\d)/)[1]; return `Made it.\n${file(n === '4' ? 'README.md' : `f${n}.mjs`, '// x')}`; } }), { mode: 'balanced' });
  const debated = (n) => at('propose').filter((s) => new RegExp(`discusses part ${n}`).test(s.prompt)).map((s) => s.service);
  assert.deepEqual([1, 2, 3, 4].map((n) => debated(n).length), [2, 2, 2, 0]);
  assert.equal(new Set([1, 2, 3].flatMap(debated)).size, 3, 'everybody gets a turn');
  assert.deepEqual([at('plan-review').length, at('review').length, at('final-check').length], [1, 3, 1]);
  assert.ok(room.parts.every((p) => p.status === 'verified'), room.parts.map((p) => p.status).join());
  assert.ok(states(room, 4).includes('built'), 'the guide is checked with the whole project');
  assert.ok(Object.values(room.record.rows).every((kinds) => !kinds.text), 'nobody checked the guide by itself, so it is no evidence');
});

test('deep: everybody debates every part and reads the result', async () => {
  const { at } = await run(seatsOf('claude', 'openai', 'gemini'), normal);
  assert.deepEqual([at('propose').length, at('rate').length, at('plan-review').length, at('final-check').length], [6, 6, 2, 3]);
});

test('after a fix in the last check, only what changed is read again', async () => {
  let n = 0;
  const { room, at } = await run(seatsOf('claude', 'openai'), on({
    'final-check': (s, p) => /<<<FILE add\.mjs>>>/.test(p) && !/fixed at the end/.test(p) && s === 'openai' && `VERDICT: CHANGES_REQUIRED\nHm.\n\`\`\`json\n${JSON.stringify({ problems: [{ file: 'add.mjs', problem: 'Say what it does.' }] })}\n\`\`\``,
    fix: () => { n++; return `Done.\n${file('add.mjs', '// fixed at the end\nexport const add = (a, b) => a + b;')}`; },
  }), { files: many(9) });
  const last = at('final-check').at(-1);
  assert.equal(n, 1);
  assert.equal(at('final-check').length, 3, 'two read everything, one reads the change');
  assert.equal(last.service, 'openai', 'the one who complained');
  assert.match(last.prompt, /Say what it does/);
  assert.match(last.prompt, /fixed at the end/);
  assert.deepEqual(room.openIssues, []);
});

test('a problem in the last check counts for its file, also when the file is not named exactly', async () => {
  const { room } = await run(seatsOf('claude', 'openai'), on({
    'final-check': `VERDICT: CHANGES_REQUIRED\nHm.\n\`\`\`json\n${JSON.stringify({ problems: [{ file: 'add.mjs, line 1', problem: 'Fails below zero.' }] })}\n\`\`\``, fix: 'No idea.',
  }));
  assert.deepEqual(room.parts.map((p) => p.status), ['failed', 'verified']);
});

test('a remark in the last check that is only answered is judged by the one who made it', async () => {
  const { room, at } = await run(seatsOf('claude', 'openai'), on({
    'final-check': (s, p) => s === 'openai' && !/negative numbers work/.test(p) && `VERDICT: CHANGES_REQUIRED\nHm.\n\`\`\`json\n${JSON.stringify({ problems: [{ file: 'add.mjs', problem: 'Fails below zero.' }] })}\n\`\`\``,
    fix: 'That remark is wrong: negative numbers work.',
  }), { files: many(9) });
  const last = at('final-check').at(-1);
  assert.deepEqual([at('final-check').length, last.service], [3, 'openai']);
  assert.match(last.prompt, /<<<FILE add\.mjs>>>/);
  assert.doesNotMatch(last.prompt, /<<<FILE README\.md>>>/, 'only what the remark was about');
  assert.deepEqual([room.openIssues, room.parts[0].status], [[], 'verified']);
});

// ---- what was already wrong before the class came ----

const OLD = { 'index.html': '<!doctype html><title>x</title><script type="module" src="main.js"></script>', 'main.js': 'import React from "react";', 'tests/old.test.mjs': `import test from 'node:test'; test('old trouble', () => { throw new Error('broken for years'); });` };

test('faults that were there before are reported, but nobody is sent to repair them', async () => {
  const { room, at, msgs } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${ONE}` }), { ...RUNS, mode: 'auto', files: OLD });
  assert.match(at('size')[0].prompt, /broken for years/, 'the class knows about them from the start');
  assert.equal(at('fix').length, 0);
  const end = msgs.at(-1);
  assert.deepEqual(end.open, []);
  assert.match(end.old.join('\n'), /tests\/old\.test\.mjs/);
  if (room.can.chrome) assert.match(end.old.join('\n'), /index\.html.*react/);
  assert.equal(room.parts[0].status, 'verified');
});

test('a file the class changes keeps its old faults, but gets no new ones', async () => {
  const page = (more) => `<!doctype html><title>x</title><a href="gone.html">old</a>${more}`;
  const one = plan([{ id: 1, title: 'Page', kind: 'page', files: ['index.html'], needs: [], brief: 'greet', done_when: ['greets'] }]);
  const { at, msgs } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${one}`, work: () => `Hi.\n${file('index.html', page('<p>Hi</p><img src="new.png">'))}`, fix: () => `Oh.\n${file('index.html', page('<p>Hi</p>'))}` }), { mode: 'auto', files: { 'index.html': page('') } });
  assert.equal(at('fix').length, 1);
  assert.match(at('fix')[0].prompt, /found these problems:\n1\. index\.html: Links to "new\.png", which does not exist\.\n\n/, 'only the new one');
  assert.deepEqual([msgs.at(-1).open, msgs.at(-1).old], [[], ['index.html: Links to "gone.html", which does not exist.']]);
});

test('faults that were there before are repaired when the plan says so', async () => {
  const { at, msgs } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${ONE.replace('"shared"', '"solve":["tests/old.test.mjs"],"shared"')}`, fix: 'No idea.', 'final-check': 'VERDICT: APPROVED\nReady.\n```json\n{"problems":[]}\n```' }), { ...RUNS, mode: 'auto', files: OLD });
  assert.ok(at('fix').some((s) => /broken for years/.test(s.prompt)));
  assert.match(msgs.at(-1).open.join('\n'), /tests\/old\.test\.mjs/);
});

test('a test that worked before and fails now counts as the fault of the class', async () => {
  const { at, read } = await run(seatsOf('claude', 'openai'), on({ size: `SIZE: SMALL\nOne clear change.\n${ONE}`, tests: 'NO TESTS', work: `Mine.\n${file('add.mjs', 'export const add = (a, b) => `${a}${b}`;')}`, fix: `Oh.\n${file('add.mjs', 'export const add = (a, b) => a + b;')}` }), { ...RUNS, mode: 'auto', files: { ...OLD, 'add.mjs': 'export const add = (a, b) => a + b;', 'tests/mixed.test.mjs': `${GOOD_TEST} test('old trouble', () => { throw new Error('broken for years'); });` } });
  assert.match(at('fix')[0].prompt, /tests\/mixed\.test\.mjs: 2 of 2 tests failed/);
  assert.match(read('add.mjs'), /a \+ b/);
});

// ---- small changes to files that exist ----

test('a change to an existing file can be sent as an edit', async () => {
  const old = `// ${'filler '.repeat(2000)}\nexport const add = (a, b) => a - b;\n// the end\n`;
  const { room, read } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && 'Wrong sign.\n<<<EDIT add.mjs>>>\n<<<OLD>>>\nexport const add = (a, b) => a - b;\n<<<NEW>>>\nexport const add = (a, b) => a + b;\n<<<END>>>' }), { files: { 'add.mjs': old } });
  assert.equal(read('add.mjs'), old.replace('a - b', 'a + b'));
  assert.equal(room.parts[0].status, 'verified');
});

test('an edit that does not fit is never guessed', async () => {
  const same = { path: 'a.js', changes: [{ old: 'x = 1;', new: 'x = 2;' }] };
  assert.equal(files.applyEdit('let x = 1;\nlet y;', same.changes).text, 'let x = 2;\nlet y;');
  assert.match(files.applyEdit('let x = 1;\nx = 1;', same.changes).error, /more than once/);
  assert.match(files.applyEdit('let x = 3;', same.changes).error, /not in the file/);
  assert.equal(files.applyEdit('a', [{ old: 'a', new: '$& $1' }]).text, '$& $1', 'taken literally');
  let n = 0;
  const { at, read } = await run(seatsOf('claude', 'openai'), on({ work: (s, p) => /build part 1/.test(p) && (n++ ? `Sorry.\n${file('add.mjs', '// new')}` : 'Done.\n<<<EDIT add.mjs>>>\n<<<OLD>>>\nnot there\n<<<NEW>>>\nx\n<<<END>>>') }), { files: { 'add.mjs': '// old\n' } });
  assert.match(at('work').filter(part1)[1].prompt, /add\.mjs.*not in the file/);
  assert.equal(read('add.mjs'), '// new\n');
});

test('test code that takes too much memory is stopped', async (t) => {
  const { abilities, runTests } = await import('../classroom/runner.mjs');
  const can = await abilities();
  if (!can.node) return t.skip(can.why);
  const out = await runTests(folder('room'), { 'tests/a.test.mjs': `import test from 'node:test';
test('hog', async () => { const all = []; for (;;) { all.push(Buffer.alloc(10_000_000, 1)); await new Promise((r) => setTimeout(r, 10)); } });` }, ['tests/a.test.mjs'], { codeMB: 400 });
  assert.deepEqual([out.results[0].passed, out.results[0].failed], [0, 1]);
  assert.match(out.results[0].detail, /memory/);
});

test('a page that takes too much memory is stopped, and the next one is still tested', async (t) => {
  const { abilities, runTests } = await import('../classroom/runner.mjs');
  const can = await abilities();
  if (!can.chrome) return t.skip('no Chrome here');
  const out = await runTests(folder('room'), {
    'hog.html': '<p>hog</p><script>const all = []; setInterval(() => all.push(new Uint8Array(1e7).fill(1)), 10);</script>', 'fine.html': '<p id="a">fine</p>',
    'tests/a.page.js': "// page: hog.html\ntest('waits', async (t) => { for (let i = 0; i < 6; i++) await t.wait(3000); });",
    'tests/b.page.js': "// page: fine.html\ntest('reads', (t) => t.equal(t.text('#a'), 'fine'));",
  }, ['tests/a.page.js', 'tests/b.page.js'], { pageMB: 2000 });
  assert.match(out.results[0].detail, /memory/, JSON.stringify(out));
  assert.deepEqual(out.results[0].stopped.map(({ test: name, kind, most, used }) => [name, kind, most, used > 2000]), [['waits', 'memory', 2000, true]]);
  assert.deepEqual(out.results.map((r) => [r.passed, r.failed]), [[0, 1], [1, 0]], JSON.stringify(out));
});

test('a page that crashes or never comes to an end is told as that, and each test after it gets a new browser', async (t) => {
  const { abilities, runTests } = await import('../classroom/runner.mjs');
  const can = await abilities();
  if (!can.chrome) return t.skip('no Chrome here');
  const { execFileSync } = await import('node:child_process'), { family } = await import('../box/box.mjs');
  // Ends the page from outside, as the system does when it runs out of memory. Only programs that this test started.
  const crash = setInterval(async () => {
    const mine = (await family(process.pid)).pids, pages = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,args=']).toString().split('\n').filter((l) => /--type=renderer/.test(l)).map((l) => parseInt(l, 10)).filter((p) => mine.includes(p));
    if (pages.length && existsSync(flag)) { clearInterval(crash); for (const p of pages) try { process.kill(p, 'SIGKILL'); } catch {} }
  }, 200), flag = path.join(folder('flag'), 'now');
  t.after(() => clearInterval(crash));
  const bell = http.createServer((q, s) => { writeFileSync(flag, ''); s.end(); });
  await new Promise((r) => { bell.listen(0, '127.0.0.1', r); });
  t.after(() => bell.close());
  const from = Date.now(), out = await runTests(folder('room'), {
    'index.html': '<p id="a">fine</p>',
    'tests/a.page.js': `test('crashes', async (t) => { fetch('http://127.0.0.1:${bell.address().port}/').catch(() => {}); for (let i = 0; i < 6; i++) await t.wait(3000); });\ntest('never ends', () => { for (;;); });\ntest('says nothing', () => { throw ''; });\ntest('reads', (t) => t.equal(t.text('#a'), 'fine'));`,
  }, ['tests/a.page.js'], { testMs: 4000 }), [r] = out.results;
  assert.deepEqual([r.passed, r.broken], [1, ['crashes', 'never ends', 'says nothing']], JSON.stringify(out));
  assert.match(r.detail, /FAILED: crashes\n {2}The page crashed/);
  assert.match(r.detail, /FAILED: never ends\n {2}The test did not finish within 4 seconds/);
  assert.match(r.detail, /FAILED: says nothing\n {2}\S/);
  assert.deepEqual(r.stopped, [{ test: 'crashes', kind: 'crash' }, { test: 'never ends', kind: 'time', most: 4 }]);
  assert.ok(Date.now() - from < 15000, 'a crash is noticed at once');
});

test('when the time is up in the middle of a file, what was found before is kept', async (t) => {
  const { abilities, runTests } = await import('../classroom/runner.mjs');
  if (!(await abilities()).chrome) return t.skip('no Chrome here');
  const out = await runTests(folder('room'), { 'index.html': 'x', 'tests/a.page.js': "test('slow', async (t) => { await t.wait(3000); t.ok(false, 'wrong'); });\ntest('late', () => {});\ntest('later', () => {});" }, ['tests/a.page.js'], { totalMs: 2500 });
  assert.deepEqual(out.results.map((r) => [r.passed, r.failed, r.broken]), [[0, 2, ['slow', 'late']]], JSON.stringify(out));
  assert.match(out.results[0].detail, /wrong[^]*NOT TRIED: late/);
  assert.match(out.skipped[0].why, /too long/);
});

test('tests that take too long together are skipped with a reason', async () => {
  const { runTests } = await import('../classroom/runner.mjs');
  const out = await runTests(folder('room'), { 'tests/a.test.mjs': GOOD_TEST, 'index.html': 'x' }, ['tests/a.test.mjs'], { pages: ['index.html'], totalMs: -1 });
  assert.deepEqual([out.results, out.pages, out.skipped.map((s) => s.file)], [[], [], ['tests/a.test.mjs', 'index.html']]);
  assert.match(out.skipped[0].why, /too long/);
});

test('test code can not read the home folder, write outside its copy or use the network', async (t) => {
  const { abilities, runTests } = await import('../classroom/runner.mjs');
  const can = await abilities();
  if (!can.node) return t.skip(can.why);
  const root = folder('room');
  const out = await runTests(root, { 'tests/a.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; import assert from 'node:assert';
test('write', () => assert.throws(() => fs.writeFileSync('/etc/simul-x', 'x')));
test('net', () => assert.rejects(fetch('http://127.0.0.1:${server.address().port}')));
test('own', () => fs.writeFileSync('ok.txt', 'x'));
test('limits', () => { const u = process.report.getReport().userLimits; assert.equal(Number(u.cpu_time_seconds.hard), 60); assert.ok(Number(u.file_size_blocks.hard) > 0); });` }, ['tests/a.test.mjs']);
  assert.deepEqual([out.results[0].passed, out.results[0].failed], [4, 0], out.results[0].detail);
  assert.ok(!existsSync(path.join(root, 'ok.txt')), 'the real project is untouched');
});

test('files: unsafe paths are refused and checks find real faults only', async () => {
  for (const p of ['../a', '/etc/passwd', 'a/../../b', '.env', 'a/.git/x', 'a\\..\\b', '']) assert.equal(files.cleanPath(p), null, p);
  assert.equal(files.cleanPath('./src/app.js'), 'src/app.js');
  const bad = await files.autoCheck({ 'a.js': 'let = ;', 'b.js': 'import x from "./a.js"; export const y = await x;', 'c.json': '{', 'd.html': '<a href="#x"></a><a href="https://x.y">.</a><img src="gone.png">', 'e.mjs': 'import {' });
  assert.deepEqual(bad.map((x) => x.file).sort(), ['a.js', 'c.json', 'd.html', 'e.mjs']);
});

test('the Claude subscription goes through Claude Code with tools off and no API key', async () => {
  const bin = path.join(folder('bin'), 'claude');
  writeFileSync(bin, `#!/usr/bin/env node
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const a=process.argv;
const t=JSON.stringify({prompt:s,key:process.env.ANTHROPIC_API_KEY||null,tools:a[a.indexOf('--tools')+1]});
console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:t}}}));
console.log(JSON.stringify({type:'result',is_error:false,result:t,usage:{input_tokens:3,output_tokens:4}}))})`);
  chmodSync(bin, 0o755);
  process.env.SIMUL_CLAUDE_BIN = bin; process.env.ANTHROPIC_API_KEY = 'should-not-be-used';
  const { providers } = await import('../classroom/providers.mjs');
  const r = await providers['claude-plan'].ask({ model: 'opus', system: 's', prompt: { again: ['Hi.'], task: 'hello' }, signal: new AbortController().signal });
  assert.deepEqual(JSON.parse(r.text), { prompt: 'Hi.\n\nhello', key: null, tools: '' });
  assert.deepEqual(r.usage, { input: 3, cached: 0, output: 4 });
});

test('the practice run finishes, picks a winner with real tests and leaves a clean project', async () => {
  const { room, read, msgs } = await run(['Ada', 'Grace', 'Alan'].map((name) => ({ name, provider: 'practice', model: 'script' })), normal, RUNS);
  assert.equal(room.status, 'done', msgs.at(-1).text);
  assert.match(read('index.html'), /role="timer"/);
  assert.deepEqual(msgs.at(-1).open, []);
  assert.deepEqual(room.record.rows, {}, 'scripts leave no track record');
  if (room.can.chrome) {
    assert.ok(msgs.some((m) => /tests picked Alan/.test(m.text)));
    assert.ok(!read('timer.js').includes("$('start')"));
    assert.deepEqual([msgs.at(-1).tests.passed, msgs.at(-1).tests.failed], [5, 0]);
  }
});

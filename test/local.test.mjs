// Models that run on the user's own computer. The programs here are pretend ones that speak like the real ones: Ollama
// (https://github.com/ollama/ollama/blob/main/docs/api.md), and those with OpenAI's chat completions, such as LM Studio.
import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';
import { providers } from '../classroom/providers.mjs';
import { start } from '../server/start.mjs';
import { folder } from './fakes/folder.mjs';

const { local } = providers;
const PROMPT = { again: ['The project.'], task: 'Say hello.' };

// answer: (way, body, res) => an object for a plain answer, or nothing when it wrote the answer itself
async function program(t, answer) {
  const asked = [], server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    asked.push({ way: `${req.method} ${req.url}`, body });
    const { status = 200, ...out } = await answer(`${req.method} ${req.url}`, body, res) || {};
    if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); }
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { asked, address: `http://127.0.0.1:${server.address().port}` };
}
const lines = (res, all) => { res.writeHead(200, { 'content-type': 'application/x-ndjson' }); for (const x of all) res.write(`${JSON.stringify(x)}\n`); res.end(); };
const events = (res, all) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const x of all) res.write(`data: ${JSON.stringify(x)}\n\n`); res.end('data: [DONE]\n\n'); };

const MODELS = [{ name: 'qwen3-coder:30b' }, { name: 'nomic-embed-text:latest', capabilities: ['embedding'] }, { name: 'big:cloud', remote_model: 'big', remote_host: 'https://ollama.com:443' }];
const ollama = (chat) => (way, body, res) => {
  if (way === 'GET /api/version') return { version: '0.14.2' };
  if (way === 'GET /api/tags') return { models: MODELS };
  if (way === 'POST /api/chat') return chat(body, res);
  return { status: 404, error: 'not found' };
};
const hello = (body, res) => lines(res, [{ message: { role: 'assistant', content: '', thinking: 'SECRET' }, done: false }, { message: { content: 'Hel' }, done: false }, { message: { content: 'lo.' }, done: false },
  { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, prompt_eval_cached_count: 8, eval_count: 5 }]);
// LM Studio answers ways that it does not know with 200 and an error.
const other = (chat) => (way, body, res) => {
  if (way === 'GET /v1/models') return { object: 'list', data: [{ id: 'gemma-4-27b' }, { id: 'text-embedding-nomic' }] };
  if (way === 'POST /v1/chat/completions') return chat(body, res);
  return { error: `Unexpected endpoint or method. (${way})` };
};

describe('a model on this computer', () => {
  test('Ollama: only what really runs here can be chosen, and nothing is left out of a prompt in silence', async (t) => {
    const p = await program(t, ollama(hello)), grown = [];
    assert.deepEqual(await local.models({ key: p.address }), ['qwen3-coder:30b']);
    const r = await local.ask({ key: `${p.address}/`, model: 'qwen3-coder:30b', system: 'Be kind.', prompt: PROMPT, onText: (x) => grown.push(x) });
    assert.deepEqual(r, { text: 'Hello.', cut: false, usage: { input: 12, cached: 8, output: 5 } });
    assert.deepEqual(grown, ['Hel', 'Hello.']);
    const { body } = p.asked.at(-1);
    assert.deepEqual(body.messages, [{ role: 'system', content: 'Be kind.' }, { role: 'user', content: 'The project.\n\nSay hello.' }]);
    assert.deepEqual([body.model, body.stream, body.truncate, body.shift], ['qwen3-coder:30b', true, false, false]);
  });

  test('other programs: LM Studio, llama.cpp and vLLM are asked in the way of OpenAI', async (t) => {
    const p = await program(t, other((body, res) => events(res, [{ choices: [{ delta: { role: 'assistant', reasoning_content: 'SECRET' } }] }, { choices: [{ delta: { content: '<think>SECRET</think>\n\nHel' } }] }, { choices: [{ delta: { content: 'lo' }, finish_reason: 'length' }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 8 } } }])));
    assert.deepEqual(await local.models({ key: `${p.address}/v1` }), ['gemma-4-27b']);
    const r = await local.ask({ key: `${p.address}/v1`, model: 'gemma-4-27b', system: 'Be kind.', prompt: PROMPT });
    assert.deepEqual(r, { text: 'Hello', cut: true, usage: { input: 12, cached: 8, output: 5 } });
    assert.deepEqual(p.asked.at(-1).body.stream_options, { include_usage: true });
  });

  test('thoughts are never shown, also not while they are being written', async (t) => {
    const p = await program(t, other((body, res) => events(res, ['<thi', 'nk>SEC', 'RET</th', 'ink>', '\nHello'].map((content) => ({ choices: [{ delta: { content } }] })).concat([{ choices: [{ delta: {}, finish_reason: 'stop' }] }])))), grown = [];
    assert.equal((await local.ask({ key: p.address, model: 'm', system: '', prompt: PROMPT, onText: (x) => grown.push(x) })).text, 'Hello');
    assert.ok(!/SEC|RET|think/.test(grown.join('')), grown.join('|'));
  });

  test('a prompt that is too long for the model is said, and never answered from a part of it', async (t) => {
    const long = { again: [], task: 'word '.repeat(20000) }, ask = (p) => local.ask({ key: p.address, model: 'm', system: '', prompt: long });
    const strict = await program(t, ollama(() => ({ status: 400, error: 'the input length exceeds the context length' })));
    await assert.rejects(ask(strict), (e) => /longer than what this model can read at once/.test(e.message) && /OLLAMA_CONTEXT_LENGTH/.test(e.message) && !e.retry && !e.fatal);
    // An older Ollama, and some other programs, leave the beginning out and say nothing.
    const quiet = await program(t, ollama((body, res) => lines(res, [{ message: { content: 'Sure!' }, done: true, done_reason: 'stop', prompt_eval_count: 4096, eval_count: 5 }])));
    await assert.rejects(ask(quiet), /longer than what this model can read at once/);
  });

  test('errors of the program come in its own words, also in the middle of an answer', async (t) => {
    const ask = (p) => local.ask({ key: p.address, model: 'm', system: '', prompt: PROMPT });
    await assert.rejects(ask(await program(t, ollama(() => ({ status: 500, error: 'model requires more system memory (18.2 GiB) than is available (9.1 GiB)' })))), /requires more system memory \(18\.2 GiB\)/);
    await assert.rejects(ask(await program(t, ollama((body, res) => lines(res, [{ message: { content: 'He' }, done: false }, { error: 'the model has stopped' }])))), /the model has stopped/);
    await assert.rejects(ask(await program(t, ollama((body, res) => lines(res, [{ message: { content: 'He' }, done: false }])))), (e) => /ended early/.test(e.message) && e.retry);
  });

  test('it stays in the own network', async () => {
    for (const key of ['https://example.com', 'http://8.8.8.8:11434', 'file:///etc/passwd', 'nonsense here']) await assert.rejects(local.models({ key }), /own computer or in your own network|not an address/, key);
    await assert.rejects(local.models({ key: 'http://127.0.0.1:9' }), /Nothing answers at http:\/\/127\.0\.0\.1:9/);
  });

  test('its address is asked for in the classroom instead of a key', async (t) => {
    const p = await program(t, ollama(hello)), dir = folder('local'), s = await start({ home: `${dir}/simul`, port: 0, userHome: dir, folders: false, env: { PATH: '', HOME: dir }, checks: { run: async () => ({ skipped: true, why: 'x' }), close: async () => {} } });
    t.after(() => s.close());
    const api = async (way, body) => { const r = await fetch(`${s.address}/api/${way}`, { headers: { 'x-simul': s.secret, ...(body && { origin: s.address }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
    const of = async () => (await api('classroom')).providers.find((x) => x.id === 'local');
    assert.deepEqual([(await of()).key, (await of()).address], ['', 'http://localhost:11434']);
    await assert.rejects(api('start', { request: 'x', seats: [{ provider: 'local', model: 'qwen3-coder:30b' }] }), /where your local model runs/);
    assert.deepEqual(await api('key', { provider: 'local', key: p.address }), { models: ['qwen3-coder:30b'], key: p.address });
    assert.equal((await of()).key, p.address, 'an address is no secret, so the page shows all of it');
  });
});

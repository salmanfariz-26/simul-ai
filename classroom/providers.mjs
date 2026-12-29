// One small adapter per AI service. Every adapter has the same shape:
//   ask({ key, model, system, prompt, effort, signal, onText }) -> { text, cut, usage: { input, cached, output } }
//   models({ key }) -> [model id, ...]
// "prompt" is { again: [texts], task }. "again" is what later prompts will start with too. Services that can keep such a
// beginning ready charge far less for it the next time, which is the "cached" part of the input.
// "cut" means the service stopped the reply at its length limit.
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { tmpdir } from 'node:os';
import { near } from '../link/line.mjs';
import { practiceReply } from './practice.mjs';

const BASE = {
  claude: process.env.SIMUL_CLAUDE_URL || 'https://api.anthropic.com',
  gemini: process.env.SIMUL_GEMINI_URL || 'https://generativelanguage.googleapis.com',
  openai: process.env.SIMUL_OPENAI_URL || 'https://api.openai.com',
};
const MAX_OUTPUT = 64000;
const SILENCE_MS = 5 * 60 * 1000;
const whole = ({ again, task }) => [...again, task].join('\n\n');

export class AIError extends Error {
  // retry: worth trying again soon. fatal: this AI can't take part at all (bad key, no credit).
  constructor(message, { retry = false, fatal = false, waitMs = 0 } = {}) {
    super(message);
    this.retry = retry;
    this.fatal = fatal;
    this.waitMs = waitMs;
  }
}

// Aborts when the user stops the class, or when a service goes silent for too long.
function watchdog(signal, silence = SILENCE_MS) {
  const ctl = new AbortController();
  let timer;
  const stop = () => ctl.abort(signal.reason);
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop, { once: true });
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(new AIError(`No reply for ${silence / 60e3} minutes.`, { retry: true })), silence);
  };
  kick();
  return { signal: ctl.signal, kick, done() { clearTimeout(timer); signal?.removeEventListener('abort', stop); } };
}

async function explain(res) {
  const raw = await res.text().catch(() => '');
  let msg = raw.slice(0, 300);
  try { const j = JSON.parse(raw), { error } = Array.isArray(j) ? j[0] : j; msg = error?.message || (typeof error === 'string' && error) || msg; } catch {}
  const s = res.status;
  const hint = s === 401 || /api key not valid/i.test(msg) ? 'The API key was not accepted. '
    : s === 403 ? 'This key is not allowed to use that model. '
    : s === 404 ? 'That model was not found. '
    : s === 429 ? 'Rate limit or credit limit reached. ' : '';
  const after = Number(res.headers.get('retry-after'));
  const outOfCredit = /insufficient_quota|credit balance|billing/i.test(raw);
  return new AIError(`${hint}${msg}`.trim() || `HTTP ${s}`, {
    retry: !outOfCredit && (s === 408 || s === 409 || s === 429 || s >= 500),
    fatal: outOfCredit || [401, 402, 403, 404].includes(s) || /api key not valid/i.test(msg),
    waitMs: after > 0 ? Math.min(after * 1000, 60000) : 0,
  });
}

// Reads an answer that comes in pieces: as events ("data: {…}"), or as one object per line.
async function streamJSON(url, headers, body, signal, onEvent, silence) {
  const dog = watchdog(signal, silence);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: dog.signal,
    });
    if (!res.ok) throw await explain(res);
    const decoder = new TextDecoder();
    let buf = '';
    const line = (l) => {
      const data = l.startsWith('data:') ? l.slice(5).trim() : l.startsWith('{') ? l : '';
      if (data && data !== '[DONE]') onEvent(JSON.parse(data));
    };
    for await (const chunk of res.body) {
      dog.kick();
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      lines.forEach(line);
    }
    line(buf);
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (dog.signal.aborted) throw dog.signal.reason;
    if (e instanceof AIError) throw e;
    throw new AIError(`Connection problem: ${e.cause?.code || e.message}`, { retry: true });
  } finally {
    dog.done();
  }
}

async function getJSON(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new AIError(`Could not reach the service: ${e.cause?.code || e.message}`);
  }
  if (!res.ok) throw await explain(res);
  return res.json();
}

const claudeHeaders = (key) => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21' });

const claude = {
  label: 'Claude',
  sub: 'API key',
  needsKey: true,
  env: 'ANTHROPIC_API_KEY',
  keyUrl: 'https://platform.claude.com/settings/keys',
  model: 'claude-opus-5-6',
  fallbackModels: ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
  async models({ key }) {
    const j = await getJSON(`${BASE.claude}/v1/models?limit=100`, claudeHeaders(key));
    return j.data.map((m) => m.id);
  },
  async ask({ key, model, system, prompt, effort = 'medium', signal, onText }) {
    const headers = claudeHeaders(key);
    const body = { model, max_tokens: MAX_OUTPUT, stream: true, system, messages: [{ role: 'user', content: [...prompt.again.map((text) => ({ type: 'text', text: `${text}\n\n`, cache_control: { type: 'ephemeral' } })), { type: 'text', text: prompt.task }] }] };
    if (!/(haiku|sonnet)-4-5/.test(model)) body.output_config = { effort };
    // Newer models can decline a harmless request by mistake; this lets the API retry on another Claude model.
    if (/^claude-(opus-5(-[56])?|fable-5-[12]|sonnet-5-[56])$/.test(model)) {
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
    let text = '', stop, usage = { input: 0, cached: 0, output: 0 };
    await streamJSON(`${BASE.claude}/v1/messages`, headers, body, signal, (e) => {
      if (e.type === 'message_start') {
        const u = e.message.usage || {};
        usage.cached = u.cache_read_input_tokens || 0;
        usage.input = (u.input_tokens || 0) + usage.cached + (u.cache_creation_input_tokens || 0);
      } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
        text += e.delta.text;
        onText?.(text);
      } else if (e.type === 'message_delta') {
        stop = e.delta.stop_reason ?? stop;
        usage.output = e.usage?.output_tokens ?? usage.output;
      } else if (e.type === 'error') {
        throw new AIError(e.error?.message || 'Claude reported an error.', { retry: /overloaded|api_error|rate_limit/.test(e.error?.type) });
      }
    });
    if (stop === 'refusal') throw new AIError('Claude declined this request.');
    if (!stop) throw new AIError('The reply ended early.', { retry: true });
    return { text, cut: stop === 'max_tokens', usage };
  },
};

const gemini = {
  label: 'Gemini',
  sub: 'API key',
  needsKey: true,
  env: 'GEMINI_API_KEY',
  keyUrl: 'https://aistudio.google.com/apikey',
  model: 'gemini-3.8-flash',
  fallbackModels: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash-lite'],
  async models({ key }) {
    const j = await getJSON(`${BASE.gemini}/v1beta/models?pageSize=1000`, { 'x-goog-api-key': key });
    return j.models
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
      .filter((n) => n.startsWith('gemini') && !/image|tts|audio|live|embedding|robotics|computer-use/.test(n));
  },
  async ask({ key, model, system, prompt, effort = 'medium', signal, onText }) {
    const body = {
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: whole(prompt) }] }],
      generationConfig: { maxOutputTokens: MAX_OUTPUT }, // Gemini thinks at its highest level unless told otherwise
    };
    let text = '', stop, blocked, usage = { input: 0, cached: 0, output: 0 };
    const url = `${BASE.gemini}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    await streamJSON(url, { 'x-goog-api-key': key }, body, signal, (e) => {
      if (e.error) throw new AIError(e.error.message || 'Gemini reported an error.', { retry: e.error.code >= 500 || e.error.code === 429 });
      blocked = e.promptFeedback?.blockReason || blocked;
      const c = e.candidates?.[0];
      for (const p of c?.content?.parts || []) if (p.text && !p.thought) text += p.text;
      if (c?.content?.parts?.length) onText?.(text);
      stop = c?.finishReason || stop;
      const u = e.usageMetadata;
      if (u) usage = { input: u.promptTokenCount || 0, cached: u.cachedContentTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
    });
    if (blocked) throw new AIError(`Gemini declined this request (${blocked}).`);
    if (!stop) throw new AIError('The reply ended early.', { retry: true });
    if (stop !== 'STOP' && stop !== 'MAX_TOKENS') throw new AIError(`Gemini stopped early (${stop}).`);
    return { text, cut: stop === 'MAX_TOKENS', usage };
  },
};

// From GPT-5.6 on, OpenAI stores the end of every prompt unless told where the repeated part ends, and storing costs extra.
const refusesStoring = new Set();
const storesPrompts = (model) => /^gpt-(5\.[6-9]|[6-9])/.test(model) && !refusesStoring.has(model);

const openai = {
  label: 'ChatGPT',
  sub: 'OpenAI API key',
  needsKey: true,
  env: 'OPENAI_API_KEY',
  keyUrl: 'https://platform.openai.com/api-keys',
  model: 'gpt-6.3-astra',
  fallbackModels: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'],
  async models({ key }) {
    const j = await getJSON(`${BASE.openai}/v1/models`, { authorization: `Bearer ${key}` });
    return j.data.sort((a, b) => b.created - a.created).map((m) => m.id)
      .filter((n) => /^(gpt-|o\d)/.test(n) && !/image|audio|realtime|tts|transcribe|search|instruct|embedding/.test(n));
  },
  async ask(request) {
    const { key, model, system, prompt, effort = 'medium', signal, onText } = request;
    const body = { model, instructions: system, input: whole(prompt), stream: true, store: false, max_output_tokens: MAX_OUTPUT };
    if (/^(gpt-[5-9]|o\d)/.test(model)) body.reasoning = { effort };
    if (storesPrompts(model)) {
      body.input = [{ role: 'user', content: [...prompt.again.map((text) => ({ type: 'input_text', text: `${text}\n\n`, prompt_cache_breakpoint: { mode: 'explicit' } })), { type: 'input_text', text: prompt.task }] }];
      body.prompt_cache_options = { mode: 'explicit' };
    }
    let text = '', end, usage = { input: 0, cached: 0, output: 0 };
    await streamJSON(`${BASE.openai}/v1/responses`, { authorization: `Bearer ${key}` }, body, signal, (e) => {
      if (e.type === 'response.output_text.delta') {
        text += e.delta;
        onText?.(text);
      } else if (e.type === 'response.completed' || e.type === 'response.incomplete') {
        end = e.response;
        if (end.usage) usage = { input: end.usage.input_tokens, cached: end.usage.input_tokens_details?.cached_tokens || 0, output: end.usage.output_tokens };
      } else if (e.type === 'response.failed' || e.type === 'error') {
        const err = e.response?.error || e.error || e;
        throw new AIError(err.message || 'OpenAI reported an error.', { retry: /server_error|rate_limit/.test(err.code || err.type || '') });
      }
    }).catch((e) => {
      if (!body.prompt_cache_options || !/prompt_cache/.test(e?.message)) throw e;
      refusesStoring.add(model); // this model does not know these settings, so go on without them
    });
    if (body.prompt_cache_options && refusesStoring.has(model)) return this.ask(request);
    if (!end) throw new AIError('The reply ended early.', { retry: true });
    const why = end.incomplete_details?.reason;
    if (why && why !== 'max_output_tokens') throw new AIError(`OpenAI stopped early (${why}).`);
    return { text, cut: why === 'max_output_tokens', usage };
  },
};

// Uses the Claude Code app the person already installed and signed in to, so their own plan pays.
// It only writes text here: its tools, settings and connectors are switched off.
const claudePlan = {
  label: 'Claude',
  sub: 'subscription, through Claude Code',
  needsKey: false,
  model: 'opus',
  fallbackModels: ['opus', 'sonnet', 'haiku', 'fable'],
  async models() {
    await runClaude(['--version'], '', { signal: AbortSignal.timeout(20000) });
    return this.fallbackModels;
  },
  async ask({ model, system, prompt, effort = 'medium', signal, onText }) {
    const dog = watchdog(signal);
    let text = '', result;
    try {
      await runClaude([
        '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--model', model, '--effort', effort, '--system-prompt', system, '--tools', '', '--strict-mcp-config',
        '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
      ], whole(prompt), {
        signal: dog.signal,
        onLine(l) {
          dog.kick();
          let e;
          try { e = JSON.parse(l); } catch { return; }
          if (e.type === 'stream_event' && e.event?.delta?.type === 'text_delta') {
            text += e.event.delta.text;
            onText?.(text);
          } else if (e.type === 'result') result = e;
        },
      }).catch((err) => { if (!result) throw err; });
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (dog.signal.aborted) throw dog.signal.reason;
      throw e;
    } finally {
      dog.done();
    }
    if (!result) throw new AIError('Claude Code ended without a reply.', { retry: true });
    if (result.is_error) throw new AIError(result.result || result.errors?.join(' ') || 'Claude Code reported an error. Run "claude" in Terminal and check you are signed in.', { fatal: /log ?in|auth|credential/i.test(result.result || '') });
    const u = result.usage || {};
    return {
      text: result.result || text,
      cut: result.stop_reason === 'max_tokens',
      usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 },
    };
  },
};

function runClaude(args, input, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    // Without this, a key in the environment would be billed instead of the plan.
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    const p = spawn(process.env.SIMUL_CLAUDE_BIN || 'claude', args, { cwd: tmpdir(), env, signal });
    let buf = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      lines.forEach((l) => onLine?.(l));
    });
    p.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-500); });
    p.stdin.on('error', () => {});
    p.on('error', (e) => reject(e.code === 'ENOENT'
      ? new AIError('Claude Code is not installed on this computer. Install it, run "claude" once to sign in, then try again.', { fatal: true }) : e));
    p.on('close', (code) => {
      if (buf) onLine?.(buf);
      code === 0 ? resolve() : reject(new AIError(`Claude Code stopped: ${err.trim() || `exit ${code}`}`));
    });
    p.stdin.end(input);
  });
}

// Models on the user's own computer: with Ollama, or with a program that speaks like OpenAI's chat completions, such as
// LM Studio, llama.cpp and vLLM. The place of the key is taken by the address of the program.
const LOCAL_SILENCE_MS = 20 * 60e3; // a small computer reads for a long time before the first word
const TOO_LONG = 'This is longer than what this model can read at once. Give it a larger context, in Ollama with OLLAMA_CONTEXT_LENGTH=32000, in other programs in their settings.';
const speaks = new Map(); // address -> 'ollama' or 'openai'

async function place(address) {
  let url;
  try { url = new URL(/^\w+:\/\//.test(address) ? address : `http://${address}`); } catch { throw new AIError(`"${address}" is not an address. It looks like http://localhost:11434.`); }
  const host = url.hostname.replace(/^\[|\]$/g, ''), at = near(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!/^https?:$/.test(url.protocol) || !at.length || !at.every((a) => near(a.address))) throw new AIError('A local model has to run on your own computer or in your own network.');
  const base = `${url.origin}${url.pathname}`.replace(/\/+$/, '').replace(/\/v1$/, '');
  if (!speaks.has(base)) {
    const r = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(20000) }).catch(() => { throw new AIError(`Nothing answers at ${base}. Start the program there, then try again.`); });
    speaks.set(base, typeof (await r.json().catch(() => null))?.version === 'string' ? 'ollama' : 'openai');
  }
  return { base, ollama: speaks.get(base) === 'ollama' };
}

// Some programs write the thoughts of a model into its answer.
const spoken = (text) => text.replace(/^\s*<think>[\s\S]*?(<\/think>\s*|$)/, '').replace(/^\s*<(t(h(i(nk?)?)?)?)?$/, '');

const local = {
  label: 'Local model',
  sub: 'Ollama, LM Studio, llama.cpp and others',
  needsKey: true,
  address: 'http://localhost:11434',
  env: 'SIMUL_LOCAL_URL',
  keyUrl: 'https://ollama.com/download',
  model: '',
  fallbackModels: [],
  async models({ key }) {
    const { base, ollama } = await place(key), all = ollama ? (await getJSON(`${base}/api/tags`)).models.filter((m) => !m.remote_host).map((m) => m.name) : (await getJSON(`${base}/v1/models`)).data.map((m) => m.id);
    const found = all.filter((n) => !/embed/i.test(n));
    if (!found.length) throw new AIError(`The program at ${base} has no model yet. Load one there first${ollama ? ', for example with "ollama pull"' : ''}.`);
    return found;
  },
  async ask({ key, model, system, prompt, signal, onText }) {
    const { base, ollama } = await place(key), messages = [{ role: 'system', content: system }, { role: 'user', content: whole(prompt) }], length = messages.reduce((n, m) => n + m.content.length, 0);
    let text = '', stop, usage = { input: 0, cached: 0, output: 0 };
    const add = (piece) => { if (!piece) return; text += piece; const t = spoken(text); if (t) onText?.(t); };
    const one = (e) => {
      if (e.error) throw new AIError(e.error.message || String(e.error));
      const c = ollama ? e : e.choices?.[0];
      add(ollama ? e.message?.content : c?.delta?.content);
      stop = (ollama ? e.done && (e.done_reason || 'stop') : c?.finish_reason) || stop;
      if (ollama && e.done) usage = { input: e.prompt_eval_count || 0, cached: e.prompt_eval_cached_count || 0, output: e.eval_count || 0 };
      if (!ollama && e.usage) usage = { input: e.usage.prompt_tokens || 0, cached: e.usage.prompt_tokens_details?.cached_tokens || 0, output: e.usage.completion_tokens || 0 };
    };
    // truncate and shift: without these, Ollama leaves out the beginning of a long prompt and says nothing.
    await streamJSON(`${base}${ollama ? '/api/chat' : '/v1/chat/completions'}`, {}, { model, messages, stream: true, ...(ollama ? { truncate: false, shift: false } : { stream_options: { include_usage: true } }) }, signal, one, LOCAL_SILENCE_MS)
      .catch((e) => { throw /context (length|size|window)|too long/i.test(e?.message) ? new AIError(TOO_LONG) : e; });
    if (!stop) throw new AIError('The reply ended early.', { retry: true });
    // Programs that do not know these settings give themselves away: no text has so few tokens.
    if (usage.input && usage.input < length / 9) throw new AIError(TOO_LONG);
    return { text: spoken(text), cut: stop === 'length', usage };
  },
};

const practice = {
  label: 'Practice',
  sub: 'scripted, no AI, no key',
  needsKey: false,
  hidden: true,
  model: 'script',
  fallbackModels: ['script'],
  async models() { return this.fallbackModels; },
  ask: practiceReply,
};

export const providers = { claude, 'claude-plan': claudePlan, gemini, openai, local, practice };

#!/usr/bin/env node
// A stand-in for "claude -p" with stream-json in both directions, in the shape Claude Code 2.1.358 sent when it was recorded.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2), env = process.env;
const log = (x) => env.FAKE_LOG && appendFileSync(env.FAKE_LOG, `${JSON.stringify(x)}\n`);
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
if (args[0] === '--version') { console.log(`${env.FAKE_VERSION || '2.1.358'} (Claude Code)`); process.exit(0); }
if (args[0] === '--help') { console.log(`Options:\n  --input-format <format>\n  --output-format <format>\n  --resume [value]\n  --session-id <uuid>\n  --mcp-config <configs...>\n  --strict-mcp-config\n  --setting-sources <sources>\n  --settings <file-or-json>\n  --tools <tools...>\n  --append-system-prompt <prompt>\n  --replay-user-messages\n  --permission-mode <mode>\n  ${env.FAKE_OLD ? '' : '--permission-prompt-tool <tool>'}`); process.exit(0); }
if (args[0] === 'auth') {
  console.log(JSON.stringify(env.FAKE_SIGNED_OUT ? { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' } : env.FAKE_PAYS_PER_USE ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } : { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'dana@example.com', subscriptionType: 'max' }));
  process.exit(env.FAKE_SIGNED_OUT ? 1 : 0);
}
const read = (v) => { try { return JSON.parse(v && existsSync(v) ? readFileSync(v, 'utf8') : v); } catch { return v; } };
log({ args, settings: read(flag('--settings')), mcp: read(flag('--mcp-config')), env: Object.keys(env).filter((k) => /KEY|TOKEN|BASE_URL/.test(k)) });

const id = flag('--resume') || flag('--session-id') || randomUUID(), cwd = process.cwd();
if (flag('--resume') === 'lost') { console.error('No conversation found with session ID: lost'); process.exit(1); }
const say = (m) => process.stdout.write(`${JSON.stringify({ uuid: randomUUID(), ...m, session_id: id })}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, started = false, busy = false, stop = false, results = 0, total = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 };
const queue = [], asked = new Map();
const mode = () => (env.FAKE_NO_SANDBOX ? { error: 'sandbox required but unavailable: ripgrep not found' } : null);

const assistant = (content, more = {}) => { n++; total = { input_tokens: total.input_tokens + 50, cache_read_input_tokens: total.cache_read_input_tokens + 40, cache_creation_input_tokens: total.cache_creation_input_tokens + 10, output_tokens: total.output_tokens + 12 };
  for (const c of content) if (c.type === 'text') for (const w of c.text.match(/\S+\s*/g) || []) say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } }, parent_tool_use_id: null });
  for (const c of content) say({ type: 'assistant', message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: more.error ? '<synthetic>' : env.FAKE_ANSWERS || 'claude-x-20260901', content: [c], stop_reason: null, usage: more.error ? {} : { input_tokens: 50, cache_read_input_tokens: 40, cache_creation_input_tokens: 10, output_tokens: 12 } }, parent_tool_use_id: null, ...more }); };
const answer = (tool, content, bad = false) => say({ type: 'user', message: { role: 'user', content: [{ tool_use_id: tool, type: 'tool_result', content, is_error: bad }] }, parent_tool_use_id: null });
const heard = () => { const now = queue.splice(0); for (const q of now) say({ type: 'user', message: q.message, parent_tool_use_id: null, uuid: q.uuid, isReplay: true }); return now.map((q) => q.message.content.map((c) => c.text).join('')); };
const ask = (tool_name, input, extra = {}) => new Promise((ok) => { const request_id = randomUUID(); asked.set(request_id, ok); say({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id: `toolu_${++n}`, ...extra } }); });
const result = (more) => { results++; say({ type: 'result', subtype: 'success', is_error: false, result: '', stop_reason: 'end_turn', num_turns: 1, total_cost_usd: 0.25 * results, usage: { ...total, output_tokens_details: { thinking_tokens: total.output_tokens / 4 } }, permission_denials: [], terminal_reason: 'completed', ...more }); };

async function turn(text) {
  busy = true;
  total = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 };
  if (!started) { started = true; say({ type: 'system', subtype: 'init', cwd, tools: ['Read', 'Bash'], mcp_servers: [{ name: 'simul', status: env.FAKE_TOOLS_DOWN ? 'failed' : 'connected' }], model: flag('--model') || 'claude-x', permissionMode: 'acceptEdits', capabilities: ['interrupt_receipt_v1'] }); }
  let final = `You said: ${text}`;
  if (/limit/.test(text)) { say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 4070908800, rateLimitType: 'five_hour', utilization: 1 } }); const t = "You've hit your limit · resets 3am"; assistant([{ type: 'text', text: t }], { error: 'rate_limit', is_api_error_message: true }); result({ is_error: true, result: t, terminal_reason: 'api_error', api_error_status: 429 }); busy = false; return; }
  if (/signin/.test(text)) { const t = 'Failed to authenticate. API Error: 401 OAuth token has expired.'; assistant([{ type: 'text', text: t }], { error: 'authentication_failed', is_api_error_message: true }); result({ is_error: true, result: t, terminal_reason: 'api_error', api_error_status: 401 }); busy = false; return; }
  if (/crash/.test(text)) { process.stderr.write('Segmentation fault\n'); process.exit(139); }
  if (/shaky/.test(text)) { say({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: 529, error: 'overloaded' }); final = 'Still fine.'; }
  if (/edit/.test(text)) { assistant([{ type: 'text', text: 'I change the file.' }, { type: 'tool_use', id: 'toolu_a', name: 'Write', input: { file_path: path.join(cwd, 'made.txt'), content: 'made\n' } }]); writeFileSync(path.join(cwd, 'made.txt'), 'made\n'); answer('toolu_a', 'File created'); final = 'Done with made.txt.'; }
  if (/ask/.test(text)) { const out = [];
    out.push((await ask('Bash', { command: 'git -c a=b status' })).behavior, (await ask('Bash', { command: 'rm x', dangerouslyDisableSandbox: true })).behavior, (await ask('Write', { file_path: '/etc/passwd', content: '' }, { decision_reason_type: 'workingDir' })).message, (await ask('SandboxNetworkAccess', { host: 'registry.npmjs.org' })).behavior, (await ask('SandboxNetworkAccess', { host: 'evil.com' })).behavior, (await ask('mcp__simul__ask_agent', {})).behavior, (await ask('mcp__mail__send', {})).behavior);
    final = out.join(' | '); }
  if (/slow/.test(text)) { assistant([{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: 'npm test', description: 'run tests' } }]); for (let t = 0; t < 400 && !stop; t += 20) await wait(20);
    if (stop) { answer('toolu_b', 'interrupted', true); result({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools' }); stop = false; busy = false; return; }
    answer('toolu_b', 'ok'); const h = heard(); final = h.length ? `Heard: ${h.join(' + ')}` : 'Nothing new.'; }
  assistant([{ type: 'text', text: final }]);
  if (/then late/.test(text)) await wait(60);
  result({ result: final });
  busy = false;
  const more = heard(); if (more.length) turn(more.join('\n'));
}

readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); log(m);
  if (m.type === 'user') { if (busy) queue.push(m); else { say({ type: 'user', message: m.message, parent_tool_use_id: null, uuid: m.uuid, isReplay: true }); turn(m.message.content.map((c) => c.text).join('')); } }
  else if (m.type === 'control_response') { asked.get(m.response.request_id)?.(m.response.response); }
  else if (m.type === 'control_request') { const reply = (response) => say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    if (m.request.subtype === 'initialize') { if (mode()) { console.error(mode().error); process.exit(1); } reply({ commands: [], account: { email: 'dana@example.com' }, models: [] }); }
    else if (m.request.subtype === 'interrupt') { stop = true; reply({ still_queued: [] }); }
    else if (m.request.subtype === 'get_usage') reply(env.FAKE_SIGNED_OUT ? { subscription_type: null, rate_limits_available: false, rate_limits: null } : { subscription_type: 'max', rate_limits_available: true, rate_limits: { five_hour: { utilization: 42, resets_at: '2099-01-01T00:00:00Z' }, seven_day: { utilization: 17, resets_at: '2099-01-03T00:00:00Z' }, seven_day_opus: env.FAKE_OPUS ? { utilization: +env.FAKE_OPUS, resets_at: null } : null } });
    else if (m.request.subtype === 'list_models') reply({ models: [{ value: 'default', resolvedModel: 'claude-x', displayName: 'Default (recommended)', description: 'Use the default model', supportedEffortLevels: ['low', 'high'] }, { value: 'opus', resolvedModel: 'claude-x', displayName: 'Opus', description: 'For complex work', supportedEffortLevels: ['low', 'high'] }] });
    else say({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'unknown request' } }); }
}).on('close', () => { if (!busy) process.exit(0); });

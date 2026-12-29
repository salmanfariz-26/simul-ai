#!/usr/bin/env node
// A stand-in for "agy acp" (Agent Client Protocol), in the shape the Antigravity CLI 1.6.4 sent when it was recorded.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2), env = process.env;
const log = (x) => env.FAKE_LOG && appendFileSync(env.FAKE_LOG, `${JSON.stringify(x)}\n`);
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
if (args[0] === '--version') { console.log(env.FAKE_VERSION || '1.6.4'); process.exit(0); }
if (args[0] === '--help') { console.log(`Available subcommands:\n${env.FAKE_OLD ? '' : '  acp      Start the Agent Client Protocol (ACP) stdio server\n'}  login    Sign in to your account\n  models   List available models\n  usage    Show account quota usage`); process.exit(0); }
if (args[0] === 'login') { if (env.FAKE_SIGNED_OUT) { console.error("Error: not signed in; run 'agy login' to sign in"); process.exit(1); } console.log('Signed in as dana@example.com.'); process.exit(0); }
if (args[0] === 'usage') { console.log(JSON.stringify({ tier: 'Google AI Pro', models: [{ displayName: 'Gemini 4 Neon', remainingFraction: 0.25, resetTime: '2099-01-01T00:00:00Z' }] })); process.exit(0); }
const own = flag('--gemini-dir'), file = own && path.join(own, 'antigravity-cli', 'settings.json');
log({ args, settings: file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null, env: Object.keys(env).filter((k) => /KEY|TOKEN|BASE_URL/.test(k)) });

const say = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, id = '', cwd = '', running = null, news = [], stop = false, denied = false, model = 'gemini-a';
const asked = new Map(), usage = { inputTokens: 60, outputTokens: 10, cachedReadTokens: 40, cachedWriteTokens: 0, thoughtTokens: 4, totalTokens: 110 };
// After each call of a model it tells the sum of this prompt so far. The tokens for thinking are part of the output.
const sofar = (part) => update({ sessionUpdate: 'usage_update', used: 100, size: 1000000, _meta: { antigravity: { turnUsage: Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * part])) } } });
const update = (u) => say({ method: 'session/update', params: { sessionId: id, update: u } });
const words = (text, first) => { const messageId = `step-${++n}`; for (const w of `${first ? '' : '\n\n'}${text}`.match(/\s*\S+/g)) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w }, messageId }); };
const tool = (name, title, a, more = {}) => ({ toolCallId: `t${++n}`, name, args: a, kind: 'execute', title, rawInput: a, ...more });
const ask = (t) => new Promise((ok) => { const q = String(++n); asked.set(q, ok); update({ sessionUpdate: 'tool_call_update', status: 'pending', ...t }); say({ id: q, method: 'session/request_permission', params: { sessionId: id, toolCall: { sessionUpdate: 'tool_call', status: 'pending', ...t }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } }); });

// The real one runs the hooks of its folder after each call of a model, with the name that it called. A call of a helper
// has a conversation of its own.
function called() {
  const hooks = own && path.join(own, 'config', 'hooks.json');
  if (!hooks || !existsSync(hooks)) return;
  const names = env.FAKE_CALLED ? env.FAKE_CALLED.split(' ') : [`${model}-high`];
  for (const name of names) for (const h of Object.values(JSON.parse(readFileSync(hooks, 'utf8')))) for (const { command } of h.PostInvocation || []) {
    const helper = name.startsWith('helper:');
    spawnSync(command, { shell: true, input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: helper ? 'ses-helper' : id, rootConversationId: id, modelName: name.replace('helper:', ''), lastUserInput: 'the secret text of the user', transcriptPath: '/x' }) });
  }
}

async function turn(text) {
  let final = `You said: ${text}`, first = true;
  if (/limit/.test(text)) { words('⚠ agent executor error: generating and executing: Error 429, Message: You exceeded your current quota., Status: RESOURCE_EXHAUSTED, Details: []', false); return; }
  if (/signin/.test(text)) { words('⚠ agent executor error: generating and executing: Error 401, Message: Request had invalid authentication credentials., Status: UNAUTHENTICATED', false); return; }
  if (/crash/.test(text)) { process.stderr.write('fatal error: all goroutines are asleep\n'); process.exit(2); }
  if (/edit/.test(text)) { words('I change the file.', first); first = false; sofar(0.5); const f = path.join(cwd, 'made.txt'), t = tool('write_file', 'File made.txt', { Path: f, Content: 'made\n' }, { kind: 'edit', locations: [{ path: f }] }); update({ sessionUpdate: 'tool_call', status: 'in_progress', ...t }); writeFileSync(f, 'made\n'); update({ sessionUpdate: 'tool_call_update', status: 'completed', ...t, rawOutput: {} }); final = 'Done with made.txt.'; }
  if (/\bask\b/.test(text)) { const t = tool('write_file', 'File ../../etc/passwd', { Path: '/etc/passwd', Content: '' }, { kind: 'edit', locations: [{ path: '/etc/passwd' }] }); update({ sessionUpdate: 'tool_call', status: 'in_progress', ...t }); if (await ask(t) !== 'allow') { update({ sessionUpdate: 'tool_call_update', status: 'failed', ...t }); denied = true; return; } }
  if (/slow/.test(text)) { sofar(0.5); const t = tool('run_command', 'npm test', { CommandLine: 'npm test' }); update({ sessionUpdate: 'tool_call', status: 'in_progress', ...t }); for (let k = 0; k < 400 && !stop; k += 20) await wait(20);
    update({ sessionUpdate: 'tool_call_update', status: stop ? 'failed' : 'completed', ...t, rawOutput: { output: 'Command exited with code 0.\n\nCommand output:\nok\n', exit_code: 0 } }); if (stop) return; const h = news.splice(0); final = h.length ? `Heard: ${h.join(' + ')}` : 'Nothing new.'; }
  words(final, first);
  sofar(1);
}

readline.createInterface({ input: process.stdin }).on('line', async (l) => {
  const m = JSON.parse(l); log(m);
  const ok = (result) => say({ id: m.id, result }), no = (message, code = -32603) => say({ id: m.id, error: { code, message } });
  if (m.method === 'initialize') ok({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} }, mcpCapabilities: { http: true } }, agentInfo: { name: 'Antigravity ACP Server', version: '1.6.4' }, authMethods: [{ id: 'oauth-personal', name: 'Continue with Google' }] });
  else if (m.method === 'session/new' || m.method === 'session/resume') {
    if (env.FAKE_SIGNED_OUT || (own && env.FAKE_OWN_DIR_SIGNED_OUT)) return no('Authentication required', -32000);
    if (m.params.sessionId === 'lost') return no('Failed to read session lost; retry, or load it with session/load');
    id = m.params.sessionId || 'ses-1'; cwd = m.params.cwd;
    ok({ sessionId: id, modes: { currentModeId: 'default' }, configOptions: [{ id: 'model', category: 'model', currentValue: 'gemini-a', options: [{ value: 'gemini-a', name: 'Gemini A' }, { value: 'gemini-b', name: 'Gemini B' }] }, { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }] });
  } else if (m.method === 'session/set_config_option') { if (m.params.configId === 'model') model = m.params.value; ok({ configOptions: [] }); }
  else if (m.method === 'session/prompt') {
    const text = m.params.prompt.map((p) => p.text).join('');
    if (running) { const old = running; running = ok; news.push(text); old({ stopReason: 'end_turn', usage }); return; }
    running = ok; stop = false; denied = false; await turn(text);
    const done = running; if (!/limit|signin/.test(text)) called(); running = null; done({ stopReason: stop ? 'cancelled' : 'end_turn', ...(/limit|signin/.test(text) ? {} : { usage: stop ? Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v / 2])) : usage }) });
  } else if (m.method === 'session/cancel') stop = true;
  else if (!m.method) { const a = asked.get(m.id); asked.delete(m.id); a?.(m.result?.outcome?.optionId); }
  else if (m.id !== undefined) no(`unknown method ${m.method}`, -32601);
}).on('close', () => process.exit(0));

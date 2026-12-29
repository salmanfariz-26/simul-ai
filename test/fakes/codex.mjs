#!/usr/bin/env node
// A stand-in for "codex app-server". The messages have the shape the real program (0.180.0) sent when it was recorded.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import readline from 'node:readline';

const args = process.argv.slice(2), env = process.env;
const log = (x) => env.FAKE_LOG && appendFileSync(env.FAKE_LOG, `${JSON.stringify(x)}\n`);
if (args[0] === '--version') { console.log(`codex-cli ${env.FAKE_VERSION || '0.180.0'}`); process.exit(0); }
// With FAKE_SIGN_FILE nobody is signed in until the file is there, and "login" makes it.
const out = () => env.FAKE_SIGNED_OUT || (env.FAKE_SIGN_FILE && !existsSync(env.FAKE_SIGN_FILE));
if (args[0] === 'login') { console.log('The stand-in signs you in.'); if (env.FAKE_SIGN_FILE) writeFileSync(env.FAKE_SIGN_FILE, ''); process.exit(0); }
if (args[0] === '--help') { console.log(env.FAKE_OLD ? 'Commands:\n  exec\n  login' : 'Commands:\n  exec        Run Codex non-interactively\n  login       Manage login\n  app-server  [experimental] Run the app server'); process.exit(0); }
log({ args, env: Object.keys(env).filter((k) => /KEY|TOKEN/.test(k)) });

const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const note = (method, params) => say({ jsonrpc: '2.0', method, params });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, thread = 'thr_1', turn = null, steered = [], stop = false, cwd = '';

const usage = { totalTokens: 110, inputTokens: 100, cachedInputTokens: 40, cacheWriteInputTokens: 0, outputTokens: 10, reasoningOutputTokens: 2 };
// The program counts the whole conversation, and tells that with what the last call of the model needed.
let total = Object.fromEntries(Object.keys(usage).map((k) => [k, 0]));
const used = (last, turnId = turn) => { total = Object.fromEntries(Object.entries(total).map(([k, v]) => [k, v + last[k]])); note('thread/tokenUsage/updated', { threadId: thread, turnId, tokenUsage: { total, last, modelContextWindow: 258400 } }); };
const message = (text) => { const id = `msg_${++n}`; const item = { type: 'agentMessage', id, text: '', phase: null };
  note('item/started', { item, threadId: thread, turnId: turn });
  for (const w of text.match(/\S+\s*/g) || []) note('item/agentMessage/delta', { threadId: thread, turnId: turn, itemId: id, delta: w });
  note('item/completed', { item: { ...item, text }, threadId: thread, turnId: turn }); };
const command = async (cmd, ms, exitCode = 0) => { const item = { type: 'commandExecution', id: `call_${++n}`, command: `/bin/zsh -lc '${cmd}'`, cwd, status: 'inProgress', aggregatedOutput: null, exitCode: null };
  note('item/started', { item, threadId: thread, turnId: turn });
  for (let t = 0; t < ms && !stop; t += 20) await wait(20);
  note('item/completed', { item: { ...item, status: exitCode ? 'failed' : 'completed', aggregatedOutput: 'out\n', exitCode }, threadId: thread, turnId: turn }); };

async function work(text) {
  if (env.FAKE_EARLIER) await wait(20);
  note('turn/started', { threadId: thread, turn: { id: turn, items: [], status: 'inProgress', error: null } });
  let error = null, status = 'completed';
  if (env.FAKE_ANSWERS && !/plain/.test(text)) note('model/rerouted', { threadId: thread, turnId: turn, fromModel: 'gpt-a', toModel: env.FAKE_ANSWERS, reason: 'highRiskCyberActivity' });
  if (/limit/.test(text)) { status = 'failed'; error = { message: 'You’ve hit your usage limit. Try again at Dec 28th, 2026 1:06 AM.', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }; note('error', { error, willRetry: false, threadId: thread, turnId: turn }); }
  else if (/signin/.test(text)) { status = 'failed'; error = { message: 'Your access token could not be refreshed. Please log out and sign in again.', codexErrorInfo: 'unauthorized', additionalDetails: null }; }
  else if (/shaky/.test(text)) { note('error', { error: { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 502 } } }, willRetry: true, threadId: thread, turnId: turn }); message('Still fine.'); }
  else if (/crash/.test(text)) { process.stderr.write('panicked at main\n'); process.exit(101); }
  else if (/edit/.test(text)) { message('I change the file.'); writeFileSync(`${cwd}/made.txt`, 'made\n'); note('item/completed', { item: { type: 'fileChange', id: `call_${++n}`, status: 'completed', changes: [{ path: `${cwd}/made.txt`, kind: { type: 'add' }, diff: 'made\n' }] }, threadId: thread, turnId: turn }); message('Done with made.txt.'); }
  else if (/slow/.test(text)) { message('I start.'); await command('npm test', 400); if (stop) status = 'interrupted'; else message(steered.length ? `Heard: ${steered.join(' + ')}` : 'Nothing new.'); }
  else message(`You said: ${text}`);
  used(usage);
  const id = turn; turn = null; steered = []; stop = false;
  note('turn/completed', { threadId: thread, turn: { id, items: [], status, error, durationMs: 12 } });
}

readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); log(m);
  const ok = (result) => say({ jsonrpc: '2.0', id: m.id, result }), no = (message, code = -32600) => say({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  const signedOut = out();
  if (m.method === 'initialize') ok({ userAgent: 'simul_ai/0.180.0', platformFamily: 'unix' });
  else if (m.method === 'account/read') ok(signedOut ? { account: null, requiresOpenaiAuth: true } : env.FAKE_PAYS_PER_USE ? { account: { type: 'apiKey' }, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'dana@example.com', planType: 'plus' }, requiresOpenaiAuth: true });
  else if (m.method === 'account/rateLimits/read') { if (signedOut) no('codex account authentication required to read rate limits'); else { const rateLimits = { limitId: 'codex', limitName: null, normalModelSlug: null, planType: 'plus', primary: { usedPercent: env.FAKE_LIMIT || env.FAKE_SPENDS ? 100 : 34, windowDurationMins: 300, resetsAt: 4070908800 }, secondary: { usedPercent: 61, windowDurationMins: 10080, resetsAt: 4071340800 }, credits: env.FAKE_CREDITS ? { hasCredits: true, unlimited: false, balance: '120' } : null, rateLimitReachedType: env.FAKE_LIMIT ? 'rate_limit_reached' : null };
    ok({ ordinaryUsageAllowed: env.FAKE_LIMIT || env.FAKE_SPENDS ? false : null, rateLimits, rateLimitsByLimitId: env.FAKE_BUCKETS ? { codex: rateLimits, codex_flash: { limitId: 'codex_flash', limitName: 'GPT Flash', normalModelSlug: 'gpt-flash', primary: { usedPercent: 90, windowDurationMins: 300, resetsAt: 4070908800 }, secondary: null, credits: null, planType: 'plus', rateLimitReachedType: null } } : null }); } }
  else if (m.method === 'config/read') ok({ config: { model: env.FAKE_MODEL || null }, origins: {} });
  else if (m.method === 'model/list') ok({ data: [...(env.FAKE_MODEL === 'gpt-b' ? [{ id: 'gpt-b', model: 'gpt-b', displayName: 'GPT B', description: '', hidden: false, isDefault: false, supportedReasoningEfforts: [] }] : []), { id: 'gpt-a', model: 'gpt-a', displayName: 'GPT A', description: 'The strong one.', hidden: false, isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'low' }, { id: 'gpt-old', model: 'gpt-old', displayName: 'Old', hidden: true, supportedReasoningEfforts: [] }], nextCursor: null });
  else if (env.FAKE_ROLES && /^thread\/(start|resume)$/.test(m.method) && m.params.config?.agents) no('failed to load configuration: invalid type: boolean `false`, expected struct AgentRoleToml\nin `agents`');
  else if (m.method === 'thread/start') { cwd = m.params.cwd; ok({ thread: { id: thread }, model: m.params.model || 'gpt-a', cwd, sandbox: { type: 'workspaceWrite' }, activePermissionProfile: env.FAKE_NO_PROFILE ? null : { id: m.params.config?.default_permissions || null } }); }
  else if (m.method === 'thread/resume') { if (m.params.threadId === 'thr_lost') return no('no rollout found for thread id thr_lost'); thread = m.params.threadId; cwd = m.params.cwd; ok({ thread: { id: thread }, model: 'gpt-a', cwd, activePermissionProfile: { id: m.params.config?.default_permissions || null } });
    // It tells the old sum a moment later, when the next turn may have begun already.
    if (env.FAKE_EARLIER) setTimeout(() => { total = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * (env.FAKE_EARLIER - 1)])); used(usage, 'turn_old'); }, 5); }
  else if (m.method === 'turn/start') { if (signedOut) return no('not signed in'); turn = `turn_${++n}`; ok({ turn: { id: turn, status: 'inProgress' } }); work(m.params.input.map((i) => i.text).join('\n')); }
  else if (m.method === 'turn/steer') { if (!turn || m.params.expectedTurnId !== turn) return no('no active turn to steer'); steered.push(m.params.input[0].text); ok({ turnId: turn }); }
  else if (m.method === 'turn/interrupt') { stop = true; ok({}); }
  else if (m.id !== undefined) no(`unknown method ${m.method}`, -32601);
});
process.stdin.on('end', () => process.exit(0));

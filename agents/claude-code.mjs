// Claude Code, through "claude -p" with JSON lines in both directions: the documented way to use it from another
// program. https://code.claude.com/docs/en/headless
// The user signs in to Claude Code itself; simul ai starts the unchanged program and never sees the sign-in.
import { randomUUID } from 'node:crypto';
import { runProgram } from './find.mjs';
import { Guard } from './guard.mjs';
import { Agent, AgentError, Session, clip, kindOf } from './session.mjs';
import { fromClaude, plus } from './usage.mjs';
import { Wire } from './wire.mjs';

const WRITE = 'Bash,Edit,Glob,Grep,NotebookEdit,Read,Write', READ = 'Glob,Grep,Read', WEB = ',WebFetch,WebSearch';
const KINDS = { Bash: 'command', Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Read: 'read', Glob: 'search', Grep: 'search', WebFetch: 'web', WebSearch: 'web' };
// The limits of a plan. Some of them count for one model only.
const WINDOWS = { five_hour: ['5 hours'], seven_day: ['7 days'], seven_day_opus: ['7 days, Opus', 'opus'], seven_day_sonnet: ['7 days, Sonnet', 'sonnet'] };
const window = (key, used, until) => { const [name, only] = WINDOWS[key] || ['limit']; return { name, used, ...(only ? { only } : {}), ...(until ? { until } : {}) }; };
function usageOf(u) {
  if (!u?.rate_limits) return null;
  const windows = Object.entries(u.rate_limits).filter(([k, w]) => WINDOWS[k] && w?.utilization != null).map(([k, w]) => window(k, w.utilization, w.resets_at && Date.parse(w.resets_at)));
  return { plan: u.subscription_type || '', reached: windows.some((w) => !w.only && w.used >= 100), windows };
}
const ERRORS = { rate_limit: 'limit', billing_error: 'limit', account_on_hold: 'signin', authentication_failed: 'signin', oauth_org_not_allowed: 'signin', verification_required: 'signin', overloaded: 'busy', server_error: 'busy', model_not_found: 'model' };

class ClaudeSession extends Session {
  async open(id) {
    const { agent, options: o } = this;
    this.id = id || randomUUID();
    this.guard = new Guard(o);
    this.unheard = new Set();
    this.asking = new Map();
    this.doing = new Map();
    this.cost = null;
    const name = `claude-code/${this.id}`;
    const hosts = o.hosts || [];
    const settings = await agent.keep(`${name}.settings.json`, {
      // Notes for later conversations would lie outside of the project, and simul ai does the work with Git. Without the
      // instructions for both, every conversation begins with less text.
      autoMemoryEnabled: false, includeGitInstructions: false,
      sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: { denyRead: o.secrets || [] }, credentials: { envVars: ['ANTHROPIC_API_KEY', ClaudeCode.signIn].map((name) => ({ name, mode: 'deny' })) }, network: { allowedDomains: hosts, allowLocalBinding: true } },
    });
    const mcp = await agent.keep(`${name}.tools.json`, { mcpServers: o.tools ? { simul: { type: 'http', url: o.tools.url, headers: { Authorization: `Bearer ${o.tools.token}` } } } : {} });
    // On Windows a program that npm installed is a .cmd file, and there a command ends at the first new line.
    const brief = /\.(cmd|bat)$/i.test(agent.path) ? ['--append-system-prompt-file', await agent.keep(`${name}.brief.txt`, o.brief)] : ['--append-system-prompt', o.brief];
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
      // Settings, hooks and tool servers of an unknown project must not run on this computer.
      '--setting-sources', '', '--settings', settings, '--strict-mcp-config', '--mcp-config', mcp,
      '--permission-mode', 'acceptEdits', '--permission-prompt-tool', 'stdio', '--tools', (o.access === 'write' ? WRITE : READ) + (o.web ? WEB : ''),
      ...brief, ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['--effort', o.effort] : []),
      ...(id ? ['--resume', id] : ['--session-id', this.id])];
    this.wire = new Wire(agent.path, args, { cwd: o.cwd, env: agent.env });
    this.wire.on('message', (m) => this.read(m));
    this.wire.on('end', (how) => {
      this.closed = true;
      const e = this.lost(how);
      for (const a of this.asking.values()) a.no(e);
      this.fail(e);
      this.tell({ type: 'closed' });
    });
    try { await this.control({ subtype: 'initialize' }, 60000); } catch (e) { await this.wire.close(500); throw e; }
    return this;
  }

  lost(how) {
    const last = this.wire.errors.trim().split('\n').slice(-3).join(' ').slice(-400);
    return new AgentError(/no conversation found/i.test(last) ? 'lost' : 'gone', last || how?.error || 'Claude Code closed.');
  }

  // Questions to the program itself, not to the model.
  control(request, ms = 15000) {
    return new Promise((ok, no) => {
      if (this.wire.closed) return no(this.lost());
      const request_id = randomUUID();
      const timer = setTimeout(() => { this.asking.delete(request_id); no(new AgentError('gone', 'Claude Code did not answer.')); }, ms);
      const end = (f) => (v) => { clearTimeout(timer); this.asking.delete(request_id); f(v); };
      this.asking.set(request_id, { ok: end(ok), no: end(no) });
      this.wire.send({ type: 'control_request', request_id, request });
    });
  }

  write(text) {
    const uuid = randomUUID();
    this.unheard.add(uuid);
    this.wire.send({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'text', text }] } });
  }

  async begin(text) { this.unheard.clear(); this.problem = null; this.write(text); }
  // Claude Code hands a new message to the model at its next step. If the turn ended just before, a longer turn follows.
  async steer(text) { this.write(text); return true; }
  async cancel() { await this.control({ subtype: 'interrupt', cancel_queued: true }, 5000); }

  read(m) {
    if (m.type === 'control_response') {
      const a = this.asking.get(m.response.request_id);
      if (m.response.subtype === 'success') a?.ok(m.response.response); else a?.no(new AgentError('other', m.response.error || 'Claude Code refused.'));
    } else if (m.type === 'control_request') this.permit(m);
    else if (m.type === 'stream_event') { if (!m.parent_tool_use_id && m.event.delta?.type === 'text_delta') this.tell({ type: 'text', text: m.event.delta.text }); }
    else if (m.type === 'assistant') this.message(m);
    else if (m.type === 'user') this.results(m);
    else if (m.type === 'system' && m.subtype === 'init') {
      this.told = true;
      if (this.model !== m.model) { this.model = m.model; this.tell({ type: 'model', model: m.model }); }
      const down = (m.mcp_servers || []).find((s) => s.name === 'simul' && /failed|needs/.test(s.status));
      if (down) this.tell({ type: 'note', text: 'Claude Code could not connect to the tools for talking to its teammates.' });
    } else if (m.type === 'system' && m.subtype === 'api_retry') this.tell({ type: 'retry', kind: ERRORS[m.error] || 'other', text: `Claude Code tries again (${m.attempt} of ${m.max_retries}).` });
    else if (m.type === 'system' && m.subtype === 'compact_boundary') this.tell({ type: 'compact' });
    else if (m.type === 'system' && m.subtype === 'permission_denied') this.refuse(m.tool_name, m.message || '');
    else if (m.type === 'rate_limit_event') this.limit(m.rate_limit_info || {});
    else if (m.type === 'result') this.over(m);
  }

  limit(i) {
    const until = i.resetsAt ? i.resetsAt * 1000 : undefined;
    this.tell({ type: 'limits', plan: '', reached: i.status === 'rejected', windows: [window(i.rateLimitType, i.utilization == null ? null : Math.round(i.utilization * (i.utilization <= 1 ? 100 : 1)), until)] });
    if (i.status === 'rejected') this.until = until;
    // Never spend money the user did not agree to.
    if (i.isUsingOverage && !this.options.paid && this.turn) {
      this.fail(new AgentError('limit', 'The plan limit is reached, and more work would be paid as extra usage. simul ai stopped here.', { until }));
      this.cancel().catch(() => {});
    }
  }

  message(m) {
    if (m.parent_tool_use_id) return;
    if (m.error) { this.problem = m.error; return; }
    this.worked(m.message.model, 'answer');
    this.count(m.message);
    for (const c of m.message.content || []) {
      if (c.type === 'text') this.say(c.text);
      if (c.type !== 'tool_use' || /^mcp__simul__/.test(c.name)) continue;
      const kind = KINDS[c.name] || 'tool', file = c.input?.file_path || c.input?.notebook_path;
      const a = { id: c.id, kind, title: file ? this.short(file) : c.input?.command || c.input?.pattern || c.input?.query || c.input?.url || c.name, ...(kind === 'edit' ? { files: [this.short(file || '')] } : {}) };
      this.doing.set(c.id, a);
      this.action({ ...a, status: 'started' });
    }
  }

  // What the answers of this turn have used so far. A whole answer comes in several pieces, each one with the same numbers.
  // Only the end of the turn has the exact sum, which then takes the place of this.
  count({ id, usage: u }) {
    const { turn } = this;
    if (!turn || !(u?.input_tokens >= 0)) return;
    (turn.answers ||= new Map()).set(id, fromClaude(u));
    const now = plus(turn.sure, ...turn.answers.values());
    if (turn.usage?.total === now.total) return;
    turn.usage = now;
    this.tell({ type: 'usage', turn: { ...now } });
  }

  results(m) {
    if (m.isReplay) { if (this.unheard.delete(m.uuid)) this.tell({ type: 'heard' }); return; }
    for (const c of Array.isArray(m.message.content) ? m.message.content : []) {
      const a = c.type === 'tool_result' && this.doing.get(c.tool_use_id);
      if (!a) continue;
      this.doing.delete(c.tool_use_id);
      const out = typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('');
      this.action({ ...a, status: c.is_error ? 'failed' : 'done', ...(a.kind === 'command' ? { output: clip(out) } : {}) });
    }
  }

  over(m) {
    if (!this.turn) return;
    const { turn } = this, t = turn.usage = turn.sure = plus(turn.sure, fromClaude(m.usage || {}));
    turn.answers = new Map();
    if (m.usage) turn.reported.push(m.usage);
    // The program counts the cost of the whole conversation, as an estimate at API prices.
    if (this.cost !== null || !this.options.resumed) t.cost = (t.cost || 0) + Math.max(0, (m.total_cost_usd || 0) - (this.cost || 0));
    this.cost = m.total_cost_usd || 0;
    this.tell({ type: 'usage', turn: { ...t } });
    if (m.is_error) {
      const kind = ERRORS[this.problem] || (m.api_error_status === 429 ? 'limit' : m.api_error_status === 401 ? 'signin' : kindOf(m.result || ''));
      return this.fail(new AgentError(kind, m.result || `Claude Code ended the turn: ${m.subtype}.`, kind === 'limit' && this.until ? { until: this.until } : {}));
    }
    if (this.unheard.size) return;
    this.finish({ status: 'done', text: m.result || undefined });
  }

  permit({ request_id, request: r }) {
    const i = r.input || {};
    const what = r.tool_name === 'SandboxNetworkAccess' ? { kind: 'host', host: i.host }
      : r.tool_name === 'Bash' ? { kind: 'command', command: i.command, boxed: !i.dangerouslyDisableSandbox }
        : r.tool_name.startsWith('mcp__') ? { kind: 'tool', server: r.tool_name.split('__')[1] }
          : KINDS[r.tool_name] === 'edit' ? { kind: 'edit', path: i.file_path || i.notebook_path }
            : r.tool_name === 'Read' ? { kind: 'read', path: i.file_path }
              : /^(Glob|Grep)$/.test(r.tool_name) ? { kind: 'read', path: i.path || '.' }
                : r.tool_name === 'WebFetch' || r.tool_name === 'WebSearch' ? { kind: this.options.web ? 'command' : 'web', boxed: true } : { kind: r.tool_name };
    const { ok, why } = this.guard.check(what);
    if (!ok) this.refuse(i.command || i.file_path || i.host || r.tool_name, why);
    this.wire.send({ type: 'control_response', response: { subtype: 'success', request_id, response: ok ? { behavior: 'allow', updatedInput: i } : { behavior: 'deny', message: `simul ai: ${why}` } } });
  }

  // What is left of the plan, asked from the program that is running already. That asks no model.
  async getUsage() { return this.agent.key ? null : usageOf(await this.control({ subtype: 'get_usage' }, 20000).catch(() => null)); }

  async closeSession() {
    this.closed = true;
    await this.wire.close();
  }
}

export class ClaudeCode extends Agent {
  static id = 'claude-code';
  static program = 'claude';
  static title = 'Claude Code';
  static maker = 'Anthropic';
  static override = 'SIMUL_CLAUDE_BIN';
  // Some people sign in with this instead of a file. The program needs it, its commands do not.
  static signIn = 'CLAUDE_CODE_OAUTH_TOKEN';
  // https://code.claude.com/docs/en/sandbox-setup: on Windows its sandbox is only there inside of WSL 2. Without it
  // nothing would keep its commands in the folder of the project, so it is told before any work is given to it.
  static unlocked(platform) { return platform === 'win32' ? 'On Windows itself Claude Code has no sandbox for its commands, so simul ai cannot lock it into your project. In WSL 2 it has one: install simul ai and the agents there.' : ''; }
  static needs = ['--input-format', '--output-format', '--resume', '--session-id', '--mcp-config', '--strict-mcp-config', '--setting-sources', '--settings', '--tools', '--append-system-prompt', '--replay-user-messages', '--permission-prompt-tool'];
  static install = { url: 'https://code.claude.com/docs/en/setup', login: 'claude auth login', update: 'claude update' };

  getCapabilities() { return { live: true, resume: true, cancel: true, sandbox: true, usage: true, models: true, commands: true }; }
  keyEnv() { return { ANTHROPIC_API_KEY: this.key, ...(this.base.SIMUL_CLAUDE_URL ? { ANTHROPIC_BASE_URL: this.base.SIMUL_CLAUDE_URL } : {}) }; }

  // A short conversation with the program about itself. It costs nothing, because no model is asked.
  async ask(subtype) {
    const s = new ClaudeSession(this, { cwd: this.home, access: 'read', brief: 'x', hosts: [], secrets: [] });
    await s.open();
    try { return await s.control({ subtype }, 20000); } finally { await s.closeSession(); }
  }

  async checkAuthentication() {
    if (this.key) return { state: 'in', pays: 'key', account: `…${this.key.slice(-4)}` };
    const r = await runProgram(this.path, ['auth', 'status', '--json'], { env: this.env });
    let a;
    try { a = JSON.parse(r.out); } catch { return { state: 'unknown', why: clip(r.err || r.out, 300) || 'Claude Code did not say whether it is signed in.' }; }
    if (!a.loggedIn) return { state: 'out' };
    return a.authMethod === 'claude.ai' || a.subscriptionType ? { state: 'in', pays: 'plan', account: a.email || '', plan: a.subscriptionType || '' } : { state: 'in', pays: 'key', account: a.authMethod };
  }

  async getUsage() {
    return this.key ? null : usageOf(await this.ask('get_usage').catch(() => null));
  }

  async listModels() {
    const { models } = await this.ask('list_models');
    const main = models.find((m) => m.value === 'default')?.resolvedModel;
    return models.filter((m) => m.value !== 'default').map((m) => ({ id: m.value, name: m.displayName, ...(m.resolvedModel && m.resolvedModel !== m.value ? { full: m.resolvedModel } : {}), about: m.description || '', efforts: m.supportedEffortLevels || [], main: m.resolvedModel === main }));
  }

  open(options, id) { return new ClaudeSession(this, { ...options, resumed: !!id }).open(id); }
}

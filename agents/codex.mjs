// OpenAI Codex, through "codex app-server": the interface OpenAI documents for building Codex into another app.
// https://learn.chatgpt.com/docs/app-server
import path from 'node:path';
import { Agent, AgentError, Session, VERSION, clip, kindOf } from './session.mjs';
import { fromCodex } from './usage.mjs';
import { Rpc } from './wire.mjs';

const seconds = (t) => (t ? { until: t * 1000 } : {});
const span = (mins) => (!mins ? 'limit' : mins < 2880 ? `${Math.round(mins / 60)} hours` : `${Math.round(mins / 1440)} days`);
// The shell around a command says nothing to a reader.
const plain = (cmd) => { const m = String(cmd).match(/^\S*\/(?:ba|z|da|fi)?sh -l?c (['"]?)([\s\S]*)\1$/); return m ? m[2].replace(/'\\''/g, "'") : String(cmd); };

// Things that Codex can do besides building, and that have no place in a team. Its helpers would work beside the team,
// and nobody could count or stop what they use. Apps, plugins, the browser and the screen belong to the account and the
// computer of the user. Without them each conversation also begins with less text. (codex features list)
const EXTRAS = Object.fromEntries(['multi_agent', 'goals', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use', 'image_generation'].map((k) => [k, false]));

// Older versions (0.130 is one) know no switch for all helpers at once, and refuse to begin with it.
const OLD = /in `agents`|agents\.enabled/;

// A plan has one common limit, and there can be more that only count for one model.
const MAIN = 'codex';
const windows = (r) => [r.primary, r.secondary].filter(Boolean).map((w) => {
  const only = r.limitId && r.limitId !== MAIN ? r.limitName || r.limitId : '';
  return { name: [span(w.windowDurationMins), only].filter(Boolean).join(', '), used: w.usedPercent, ...(only ? { only: r.normalModelSlug || only } : {}), ...seconds(w.resetsAt) };
});
const limits = (r, others = {}) => ({ plan: r.planType || '', reached: !!r.rateLimitReachedType && (!r.limitId || r.limitId === MAIN), windows: [r, ...Object.values(others || {}).filter((o) => o.limitId !== r.limitId)].flatMap(windows) });
// Codex says itself whether the plan still allows more work. When credits are there, it could go on and spend them.
const answer = (r) => { const l = limits(r.rateLimits, r.rateLimitsByLimitId); return { ...l, reached: l.reached || r.ordinaryUsageAllowed === false }; };
const ASK = ['account/rateLimits/read', null, 20000];

function errorOf(e) {
  const info = typeof e?.codexErrorInfo === 'string' ? e.codexErrorInfo : Object.keys(e?.codexErrorInfo || {})[0] || '';
  const kind = { usageLimitExceeded: 'limit', unauthorized: 'signin', contextWindowExceeded: 'context', serverOverloaded: 'busy', internalServerError: 'busy' }[info] || (/Connection|Stream/.test(info) ? 'network' : '');
  const message = [e?.message, e?.additionalDetails].filter(Boolean).join(' ') || 'Codex could not finish.';
  return new AgentError(kind || kindOf(message), message);
}

class CodexSession extends Session {
  async open(id) {
    const { agent, options: o } = this;
    this.rpc = new Rpc(agent.path, ['app-server'], { cwd: o.cwd, env: agent.env });
    this.rpc.on('note', (method, p) => this.note(method, p));
    // Nothing should ask, because the sandbox decides. If a question still comes, the answer is no.
    this.rpc.answer = async (method) => { this.refuse(method, 'simul ai did not expect this request.'); return { decision: 'decline' }; };
    this.rpc.on('end', (how) => { this.closed = true; this.fail(this.rpc.lost(how)); this.tell({ type: 'closed' }); });
    try {
      await this.rpc.request('initialize', { clientInfo: { name: 'simul_ai', title: 'simul ai', version: VERSION } }, 30000);
      this.rpc.tell('initialized', {});
      const box = 'simul_ai', hosts = o.hosts || [];
      const config = {
        default_permissions: box,
        permissions: { [box]: {
          extends: o.access === 'write' ? ':workspace' : ':read-only',
          filesystem: Object.fromEntries((o.secrets || []).map((d) => [d, 'deny'])),
          // The project may start its own server and be tested on this computer. Everything else goes through the list.
          network: { enabled: true, allow_local_binding: true, domains: Object.fromEntries(['localhost', '127.0.0.1', ...hosts].map((h) => [h, 'allow'])) },
        } },
        features: { network_proxy: true, ...EXTRAS },
        // Commands run code that nobody has checked yet, so they see no keys.
        shell_environment_policy: { ignore_default_excludes: false, exclude: ['*KEY*', '*TOKEN*', '*SECRET*', '*PASSWORD*'] },
        ...(o.tools ? { mcp_servers: { simul: { url: o.tools.url, http_headers: { Authorization: `Bearer ${o.tools.token}` }, tool_timeout_sec: 900, default_tools_approval_mode: 'approve' } } } : {}),
        ...(agent.key ? agent.keyConfig() : {}),
      };
      const params = { cwd: o.cwd, approvalPolicy: 'never', developerInstructions: o.brief, config, ...(o.model ? { model: o.model } : {}) };
      const ask = () => (id
        ? this.rpc.request('thread/resume', { threadId: id, excludeTurns: true, ...params }, 60000).catch((e) => { throw this.rpc.closed || OLD.test(e.message) ? e : new AgentError('lost', e.message); })
        : this.rpc.request('thread/start', params, 60000));
      config.agents = { enabled: false };
      const r = await ask().catch((e) => { if (this.rpc.closed || !OLD.test(e.message)) throw e; delete config.agents; return ask(); });
      if (r.activePermissionProfile?.id !== box) throw new AgentError('other', 'Codex did not confirm that it is locked into its folder, so it gets no work. Updating Codex may help.');
      this.id = r.thread.id;
      this.model = this.set = r.model;
      this.told = !!r.model;
      // What is left of the plan, and whether there are credits, is known from the beginning. That asks no model.
      if (!agent.key) this.rpc.request(...ASK).then((u) => { this.credit(u.rateLimits.credits); this.limit(answer(u)); }, () => {});
      return this;
    } catch (e) {
      await this.rpc.close(500);
      throw e.kind ? e : new AgentError(kindOf(e.message), e.message);
    }
  }

  async begin(text) {
    const { effort } = this.options;
    this.before = this.total;
    this.model = this.set; // it says again in each turn when another one answers
    const r = await this.rpc.request('turn/start', { threadId: this.id, input: [{ type: 'text', text }], ...(effort ? { effort } : {}) });
    this.current ||= r.turn.id;
  }

  async steer(text) {
    if (!this.current) return false;
    return this.rpc.request('turn/steer', { threadId: this.id, expectedTurnId: this.current, input: [{ type: 'text', text }] }, 10000).then(() => true, () => false);
  }

  async cancel() { await this.rpc.request('turn/interrupt', { threadId: this.id, turnId: this.current }, 5000); }

  credit(c) { if (c) this.credits = !!(c.hasCredits || c.unlimited); }

  limit(l) {
    if (!l.windows.length) return;
    this.tell({ type: 'limits', ...l });
    // After the limit of the plan, Codex goes on with credits if there are some. Money is never spent without the word
    // of the user.
    const full = l.windows.find((w) => !w.only && w.used >= 100);
    if (!full || !this.credits || this.options.paid || !this.turn) return;
    this.fail(new AgentError('limit', 'The plan limit is reached, and more work would be paid with your credits. simul ai stopped here.', full.until ? { until: full.until } : {}));
    this.cancel().catch(() => {});
  }

  note(method, p) {
    if (p.threadId && p.threadId !== this.id && this.id) return; // a helper the agent started itself
    if (method === 'turn/started') this.current = p.turn.id;
    else if (method === 'item/agentMessage/delta') this.tell({ type: 'text', text: p.delta });
    else if (method === 'item/started' || method === 'item/completed') { this.worked(this.model, 'program', this.set); this.item(p.item, method === 'item/completed'); }
    else if (method === 'thread/tokenUsage/updated') {
      const { total, last } = p.tokenUsage;
      this.total = total;
      // When an old conversation goes on in a new process, its old sum comes a moment later, sometimes after the new turn
      // has begun. It names the old turn, and what it says was there before.
      if (this.turn && this.current && p.turnId === this.current) { this.turn.usage = fromCodex(total, this.before); this.turn.reported = [{ total, before: this.before || null, last }]; } else this.before = total;
      this.tell({ type: 'usage', turn: this.turn?.usage, context: { used: last.totalTokens, size: p.tokenUsage.modelContextWindow } });
    } else if (method === 'account/rateLimits/updated') { this.credit(p.rateLimits.credits); this.limit(limits(p.rateLimits)); }
    else if (method === 'thread/compacted') this.tell({ type: 'compact' });
    else if (method === 'model/rerouted') { this.model = p.toModel; this.worked(p.toModel, 'program', this.set); this.tell({ type: 'model', model: p.toModel }); }
    else if (method === 'turn/plan/updated') this.tell({ type: 'steps', steps: (p.plan || []).map((s) => ({ text: s.step, status: { completed: 'done', inProgress: 'now' }[s.status] || 'open' })) });
    else if (method === 'error' && p.willRetry) this.tell({ type: 'retry', text: p.error.message, kind: errorOf(p.error).kind });
    else if (method === 'turn/completed') {
      this.current = null;
      const { status, error } = p.turn;
      if (status === 'failed') this.fail(errorOf(error)); else this.finish({ status: status === 'interrupted' ? 'stopped' : 'done' });
    }
  }

  item(i, over) {
    const status = !over ? 'started' : /failed|declined/.test(i.status) ? 'failed' : 'done';
    if (i.type === 'agentMessage') { if (over) this.say(i.text); }
    else if (i.type === 'commandExecution') this.action({ id: i.id, kind: 'command', title: plain(i.command), status: over && i.exitCode ? 'failed' : status, ...(over ? { output: clip(i.aggregatedOutput || ''), code: i.exitCode } : {}) });
    else if (i.type === 'fileChange') this.action({ id: i.id, kind: 'edit', title: (i.changes || []).map((c) => this.short(c.path)).join(', '), files: (i.changes || []).map((c) => this.short(c.path)), status });
    else if (i.type === 'mcpToolCall') { if (i.server !== 'simul') this.action({ id: i.id, kind: 'tool', title: `${i.server}: ${i.tool}`, status }); }
    else if (i.type === 'webSearch') this.action({ id: i.id, kind: 'search', title: i.query || 'the web', status });
  }

  // What is left of the plan, asked from the program that is running already. That asks no model.
  async getUsage() { return this.agent.key ? null : this.rpc.request(...ASK).then(answer, () => null); }

  async closeSession() {
    this.closed = true;
    await this.rpc.close();
  }
}

export class Codex extends Agent {
  static id = 'codex';
  static program = 'codex';
  static title = 'Codex';
  static maker = 'OpenAI';
  static override = 'SIMUL_CODEX_BIN';
  static needs = ['app-server'];
  static install = { url: 'https://learn.chatgpt.com/docs/codex/cli', login: 'codex login', update: 'codex update' };

  getCapabilities() { return { live: true, resume: true, cancel: true, sandbox: true, usage: true, models: true, commands: true }; }
  keyEnv() { return { SIMUL_OPENAI_KEY: this.key }; }
  keyConfig() { return { model_provider: 'simul_key', model_providers: { simul_key: { name: 'OpenAI, paid with your API key', base_url: this.base.SIMUL_OPENAI_URL ? `${this.base.SIMUL_OPENAI_URL}/v1` : 'https://api.openai.com/v1', env_key: 'SIMUL_OPENAI_KEY', wire_api: 'responses' } } }; }

  // A short conversation with the program about itself. It costs nothing, because no model is asked.
  async ask(questions) {
    const rpc = new Rpc(this.path, ['app-server'], { cwd: this.home, env: this.env });
    try {
      await rpc.request('initialize', { clientInfo: { name: 'simul_ai', title: 'simul ai', version: VERSION } }, 20000);
      rpc.tell('initialized', {});
      return await questions(rpc);
    } finally { await rpc.close(1000); }
  }

  async checkAuthentication(ask = (f) => this.ask(f)) {
    if (this.key) return { state: 'in', pays: 'key', account: `…${this.key.slice(-4)}` };
    try {
      const { account: a } = await ask((r) => r.request('account/read', { refreshToken: false }, 20000));
      if (!a) return { state: 'out' };
      return a.type === 'chatgpt' ? { state: 'in', pays: 'plan', account: a.email || '', plan: a.planType || '' } : { state: 'in', pays: 'key', account: a.type };
    } catch (e) { return { state: 'unknown', why: e.message }; }
  }

  async getUsage(ask = (f) => this.ask(f)) {
    if (this.key) return null;
    return ask((r) => r.request(...ASK)).then(answer, () => null);
  }

  // Both questions go to the same program, so it is only started once.
  async getAccount() {
    if (this.key) return { auth: await this.checkAuthentication(), usage: null };
    return this.ask(async (r) => {
      const same = (f) => f(r), usage = this.getUsage(same), auth = await this.checkAuthentication(same);
      return { auth, usage: auth.state === 'in' ? await usage : null };
    }).catch((e) => ({ auth: { state: 'unknown', why: e.message }, usage: null }));
  }

  // Its list marks the model that OpenAI recommends. When nobody chooses here, it works with the one in the settings of
  // the user, so that one is the usual one, also when the list does not have it.
  async listModels() {
    const [{ data }, set] = await this.ask((r) => Promise.all([r.request('model/list', { limit: 50 }, 20000), this.key ? '' : r.request('config/read', { cwd: this.home }, 20000).then((x) => x.config?.model || '', () => '')]));
    const all = data.map((m) => ({ id: m.model || m.id, name: m.displayName, about: m.description || '', efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort), main: set ? (m.model || m.id) === set : !!m.isDefault, hidden: !!m.hidden })).filter((m) => !m.hidden || m.id === set).map(({ hidden, ...m }) => m);
    return set && !all.some((m) => m.main) ? [{ id: set, name: set, about: '', efforts: [], main: true }, ...all] : all;
  }

  open(options, id) { return new CodexSession(this, options).open(id); }
}

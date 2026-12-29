// Google Antigravity, through "agy acp": the Agent Client Protocol server that Google ships in the Antigravity CLI for
// use from other apps. https://antigravity.google/docs/cli and https://agentclientprotocol.com
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { runProgram, toolFolders } from './find.mjs';
import { Guard } from './guard.mjs';
import { Agent, AgentError, Session, VERSION, clip, kindOf, noUsage } from './session.mjs';
import { fromAntigravity, plus } from './usage.mjs';
import { Rpc } from './wire.mjs';

const TROUBLE = /^\s*⚠ agent executor error:\s*/;
const REFUSALS = 3;
const EFFORT = /-(none|minimal|low|medium|high|xhigh|max)$/;
const quoted = (x) => (process.platform === 'win32' ? `"${x}"` : `'${x.replaceAll("'", "'\\''")}'`);

// It reads the descriptions of its tools from files in its own settings folder, and that one lies in a closed folder. Its
// deny rules always win, so there the closed folder is not named, but everything beside the way to these files. What
// comes later is not named: it asks simul ai for that and gets a no, and its sandbox hides it from commands.
async function around(closed, open) {
  if (!open.startsWith(closed + path.sep)) return [closed];
  const out = [];
  for (let at = closed; at !== open;) {
    const next = path.join(at, path.relative(at, open).split(path.sep)[0]);
    out.push(...(await fs.readdir(at).catch(() => [])).map((f) => path.join(at, f)).filter((f) => f !== next));
    at = next;
  }
  return out;
}

class AntigravitySession extends Session {
  async open(id) {
    const { agent, options: o } = this;
    this.guard = new Guard(o);
    this.waiting = 0;
    this.doing = new Map();
    try {
      try { await this.start(id, true); } catch (e) {
        // The sign-in is kept by the system, but on some computers it belongs to the usual settings folder. Those
        // settings stay unchanged, so commands get the stricter sandbox: they can read the project, not write to it.
        if (e.code !== -32000 || agent.key) throw e;
        await this.rpc.close(500);
        await this.start(id, false);
        if (o.access === 'write') this.notes.push('Antigravity uses its usual settings here, so its commands cannot write files. It edits files with its own tools instead.');
      }
    } catch (e) {
      await this.rpc.close(500);
      if (e.code === -32000) throw new AgentError('signin', 'Antigravity is not signed in.');
      if (id && !this.rpc.closed && /read session|not found/i.test(e.message)) throw new AgentError('lost', e.message);
      throw e.kind ? e : new AgentError(id && /read session|not found/i.test(e.message) ? 'lost' : kindOf(e.message), e.message);
    }
    if (agent.key) this.notes.push('Antigravity gets your API key through its environment, and the commands it runs can see it there.');
    return this;
  }

  async start(id, own) {
    const { agent, options: o } = this;
    this.calls = '';
    const args = ['acp', '--disable-telemetry', '--sandbox', ...(own ? ['--gemini-dir', await this.settings()] : [])];
    const rpc = this.rpc = new Rpc(agent.path, args, { cwd: o.cwd, env: agent.env });
    this.id = id || null;
    rpc.on('note', (method, p) => { if (method === 'session/update' && p.sessionId === this.id && this.ready) this.update(p.update); });
    rpc.answer = async (method, p) => { if (method !== 'session/request_permission') throw new Error('not supported'); return this.permit(p); };
    rpc.on('end', (how) => {
      if (rpc !== this.rpc || !this.ready) return;
      this.closed = true;
      this.fail(rpc.lost(how));
      this.tell({ type: 'closed' });
    });
    await rpc.request('initialize', { protocolVersion: 1, clientInfo: { name: 'simul-ai', title: 'simul ai', version: VERSION }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }, 30000);
    const params = {
      cwd: o.cwd,
      mcpServers: o.tools ? [{ type: 'http', name: 'simul', url: o.tools.url, headers: [{ name: 'Authorization', value: `Bearer ${o.tools.token}` }] }] : [],
      _meta: { antigravity: { systemPrompt: { append: o.brief } } },
    };
    const r = await rpc.request(id ? 'session/resume' : 'session/new', { ...(id ? { sessionId: id } : {}), ...params }, 60000);
    this.id = r.sessionId || id;
    this.choices = r.configOptions || [];
    if (o.model) await this.choose('model', o.model);
    if (o.effort) await this.choose('thought_level', o.effort);
    const now = this.choices.find((c) => c.id === 'model')?.currentValue;
    this.model = now || o.model;
    this.told = !!now;
    this.ready = true;
  }

  // Settings of its own for this one conversation. The settings of the user are neither read nor changed.
  async settings() {
    const { agent, options: o } = this, write = `write_file(${o.cwd})`;
    // Its sandbox hides everything it does not know, so it is shown where Node, Python and the like are installed.
    const programs = await toolFolders(agent.env, agent.home);
    const name = `antigravity/${path.basename(o.cwd)}-${o.access}`, about = path.join(agent.state, name, 'antigravity-cli', 'mcp', 'simul');
    const closed = (await Promise.all((o.secrets || []).map((d) => around(d, about)))).flat();
    await agent.keep(`${name}/antigravity-cli/settings.json`, {
      enableTerminalSandbox: true, toolPermission: 'proceed-in-sandbox', useG1Credits: false, trustedWorkspaces: [o.cwd],
      ...(agent.key ? { modelProvider: 'gemini' } : {}),
      permissions: {
        allow: [...(o.access === 'write' ? [write] : []), 'mcp(simul/*)', ...[...programs, ...(o.readable || []), about].map((d) => `read_file(${d})`), ...(o.hosts || []).map((h) => `read_url(${h})`)],
        deny: [...(o.access === 'write' ? [] : [write]), ...closed.map((d) => `read_file(${d})`)],
      },
    });
    // Its official way to be told about each call of a model. It names the model that was called. When the service answers
    // with another one, it does not notice (tried with 1.6.4), so this is no proof of who answered.
    this.calls = path.join(agent.state, name, 'calls.jsonl');
    await agent.keep(`${name}/calls.jsonl`, '');
    await agent.keep(`${name}/config/hooks.json`, { 'simul-ai': { PostInvocation: [{ type: 'command', command: [process.execPath, path.join(import.meta.dirname, 'called.mjs'), this.calls].map(quoted).join(' '), timeout: 10 }] } });
    return path.join(agent.state, name);
  }

  // The answer says how everything is set now.
  async choose(configId, value) {
    const r = await this.rpc.request('session/set_config_option', { sessionId: this.id, configId, value }, 15000);
    if (r?.configOptions?.length) this.choices = r.configOptions; else this.choices = this.choices.map((c) => (c.id === configId ? { ...c, currentValue: value } : c));
  }

  // A message during a turn is a second prompt. The first one is then answered at once, and the rest of the work belongs
  // to the second, so the turn is over only when every prompt has its answer.
  prompt(text) {
    this.waiting++;
    this.rpc.request('session/prompt', { sessionId: this.id, prompt: [{ type: 'text', text }] }).then((r) => {
      this.waiting--;
      if (!this.turn) return;
      // The answer to a prompt has the sum of all its calls, and takes the place of what was told on the way.
      if (r.usage) { this.sure = plus(this.sure, fromAntigravity(r.usage)); this.turn.usage = this.sure; this.turn.reported.push(r.usage); }
      this.tell({ type: 'usage', turn: { ...this.turn.usage } });
      if (!this.waiting) this.over(r.stopReason);
    }, (e) => { this.waiting--; this.fail(e.code === -32000 ? new AgentError('signin', 'Antigravity is not signed in any more.') : e); });
  }

  async begin(text) {
    this.words = '';
    this.step = null;
    this.sure = noUsage();
    this.denied = [];
    this.trouble = '';
    this.prompt(text);
  }

  // The models that were called since the last turn. A name can have the effort behind it. Helpers that Antigravity starts
  // by itself have conversations of their own, and may use another model.
  finish(result) {
    if (this.turn && this.calls) {
      const has = this.choices.find((c) => c.id === 'model')?.options?.map((o) => o.value) || [], plain = (m) => (!has.includes(m) && (has.includes(m.replace(EFFORT, '')) || m.replace(EFFORT, '') === this.model) ? m.replace(EFFORT, '') : m);
      let lines = [];
      try { lines = readFileSync(this.calls, 'utf8').split('\n').filter(Boolean).slice(this.read || 0).map((l) => JSON.parse(l)); } catch {}
      this.read = (this.read || 0) + lines.length;
      for (const { id, root, model } of lines) if (model && id === this.id) this.worked(plain(model), 'call'); else if (model && root === this.id) this.helped(plain(model));
    }
    super.finish(result);
  }

  async steer(text) { this.prompt(text); return true; }
  async cancel() { this.rpc.tell('session/cancel', { sessionId: this.id }); }

  // The pieces of one message share an id. A message is whole when something else begins.
  flush() {
    const text = this.words.trim();
    this.words = '';
    if (!text) return;
    if (TROUBLE.test(text)) this.trouble = text.replace(TROUBLE, ''); else this.say(text);
  }

  update(u) {
    if (u.sessionUpdate === 'agent_message_chunk') {
      if (u.messageId !== this.step) { this.flush(); this.step = u.messageId; }
      this.words += u.content.text || '';
      if (!TROUBLE.test(this.words)) this.tell({ type: 'text', text: u.content.text || '' });
    } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') this.tool(u);
    else if (u.sessionUpdate === 'plan') this.tell({ type: 'steps', steps: (u.entries || []).map((s) => ({ text: s.content, status: { completed: 'done', in_progress: 'now' }[s.status] || 'open' })) });
    else if (u.sessionUpdate === 'usage_update') {
      // After each call of its model it tells the sum of this prompt so far.
      const now = u._meta?.antigravity?.turnUsage;
      if (now && this.turn) this.turn.usage = plus(this.sure, fromAntigravity(now));
      this.tell({ type: 'usage', turn: this.turn && { ...this.turn.usage }, context: { used: u.used, size: u.size } });
    }
  }

  tool(u) {
    this.flush();
    this.step = null;
    const a = u.rawInput || u.args || {}, name = u.name || '';
    if (a.ServerName === 'simul' || /^mcp_simul/.test(name)) return;
    const file = u.locations?.[0]?.path || a.Path;
    const kind = u.kind === 'edit' ? 'edit' : a.CommandLine !== undefined ? 'command' : u.kind === 'read' || name === 'read_file' ? 'read' : u.kind === 'search' ? 'search' : u.kind === 'fetch' ? 'web' : 'tool';
    const act = { id: u.toolCallId, kind, title: a.CommandLine || (file ? this.short(file) : u.title || name), ...(kind === 'edit' && file ? { files: [this.short(file)] } : {}) };
    if (!this.doing.has(act.id)) { this.doing.set(act.id, act); this.action({ ...act, status: 'started' }); }
    if (u.status !== 'completed' && u.status !== 'failed') return;
    this.doing.delete(act.id);
    const out = u.rawOutput?.output, code = u.rawOutput?.exit_code;
    this.action({ ...act, status: u.status === 'failed' || code ? 'failed' : 'done', ...(kind === 'command' ? { output: clip(out || ''), code } : {}) });
  }

  permit({ toolCall: t, options = [] }) {
    const a = t.rawInput || t.args || {}, file = t.locations?.[0]?.path || a.Path;
    const what = a.CommandLine !== undefined ? { kind: 'command', command: a.CommandLine, boxed: !a.RunOutsideSandbox && !a.BypassSandbox }
      : a.ServerName ? { kind: 'tool', server: a.ServerName }
        : t.kind === 'edit' ? { kind: 'edit', path: file }
          : t.kind === 'read' || /^(read_file|list_dir|view_file)$/.test(t.name) ? { kind: 'read', path: file || a.DirectoryPath }
            : a.Url || t.kind === 'fetch' ? { kind: 'host', host: hostOf(a.Url) } : { kind: t.name };
    const { ok, why } = this.guard.check(what);
    if (!ok) { const name = a.CommandLine || file || a.Url || t.name; this.denied?.push(`${name}: ${why}`); this.refuse(name, why); }
    const choice = options.find((o) => o.kind === (ok ? 'allow_once' : 'reject_once'));
    return choice ? { outcome: { outcome: 'selected', optionId: choice.optionId } } : { outcome: { outcome: 'cancelled' } };
  }

  over(reason) {
    this.flush();
    if (this.trouble) return this.fail(new AgentError(kindOf(this.trouble), clip(this.trouble, 600)));
    // Antigravity ends its turn after a refusal. It is told what was refused and why, so that it can find another way.
    if (this.denied.length && !this.turn.stopping && reason === 'end_turn' && this.turn.refused.length <= REFUSALS) {
      const why = this.denied.splice(0).join('\n');
      return this.prompt(`simul ai refused this:\n${why}\nGo on with your task in a way that is allowed.`);
    }
    if (reason === 'cancelled') return this.finish({ status: 'stopped' });
    if (reason === 'refusal') return this.fail(new AgentError('other', 'Antigravity declined to answer.'));
    this.finish({ status: 'done' });
  }

  async closeSession() {
    this.closed = true;
    await this.rpc.close();
  }
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return String(url || ''); } };

export class Antigravity extends Agent {
  static id = 'antigravity';
  static program = 'agy';
  static title = 'Antigravity';
  static maker = 'Google';
  static override = 'SIMUL_AGY_BIN';
  static needs = ['acp'];
  static install = { url: 'https://antigravity.google/docs/cli/install', login: 'agy login', update: 'agy update' };

  // servers: whether its commands can connect to a server that they started. On Linux the sandbox has a network of its own,
  // in which that works. On a Mac it is refused, also when read_url allows this computer (tried with 1.6.5). Windows is untried.
  getCapabilities() { return { live: true, resume: true, cancel: true, sandbox: true, usage: true, models: true, commands: true, servers: process.platform === 'linux' }; }
  keyEnv() { return { GEMINI_API_KEY: this.key, ...(this.base.SIMUL_GEMINI_URL ? { GOOGLE_GEMINI_BASE_URL: this.base.SIMUL_GEMINI_URL } : {}) }; }

  async checkAuthentication() {
    if (this.key) return { state: 'in', pays: 'key', account: `…${this.key.slice(-4)}` };
    const r = await runProgram(this.path, ['login', '--status'], { env: this.env });
    if (r.late || r.code === -1) return { state: 'unknown', why: clip(r.err, 300) || 'Antigravity did not say whether it is signed in.' };
    if (r.code) return { state: 'out' };
    return { state: 'in', pays: 'plan', account: `${r.out}\n${r.err}`.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0] || '', plan: '' };
  }

  // Every model has a limit of its own.
  async getUsage() {
    if (this.key) return null;
    const r = await runProgram(this.path, ['usage', '--json'], { env: this.env });
    let u;
    try { u = JSON.parse(r.out); } catch { return null; }
    const windows = (u.models || []).filter((m) => m.remainingFraction != null).map((m) => ({ name: m.displayName || m.model || 'limit', used: Math.round((1 - m.remainingFraction) * 100), only: m.displayName || m.model || '', ...(m.resetTime ? { until: Date.parse(m.resetTime) } : {}) }));
    return { plan: u.tier || '', reached: windows.length > 0 && windows.every((w) => w.used >= 100), windows };
  }

  // A conversation that is opened and closed again without a prompt, so no model is asked.
  async listModels() {
    const s = await this.open({ cwd: this.home, access: 'read', brief: 'x', hosts: [], secrets: [] });
    const pick = (id) => s.choices.find((c) => c.id === id || c.category === id);
    await s.closeSession();
    const model = pick('model'), efforts = (pick('thought_level')?.options || []).map((e) => e.value);
    return (model?.options || []).map((m) => ({ id: m.value, name: m.name, about: m.description || '', efforts, main: m.value === model.currentValue }));
  }

  open(options, id) { return new AntigravitySession(this, options).open(id); }
}

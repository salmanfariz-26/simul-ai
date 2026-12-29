// The three agents on this computer: which ones are here, how each one is doing, and what to do when one is not ready.
// Nothing in this file asks a model, except the full connection test, and only when the user presses it.
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { Antigravity } from './antigravity.mjs';
import { ClaudeCode } from './claude-code.mjs';
import { Codex } from './codex.mjs';
import { findProgram } from './find.mjs';
import { counting, reached } from './limits.mjs';

export const AGENTS = [Antigravity, ClaudeCode, Codex];
const KEYS = { antigravity: 'gemini', 'claude-code': 'claude', codex: 'openai' };

export class Roster {
  // choices, per agent: { path, pay: 'plan' | 'key', paid: true when the user agreed to a sign-in that is paid per use }
  constructor({ home = homedir(), state, env = process.env, keys = {}, choices = {}, folders = true, kinds = AGENTS, platform = process.platform }) {
    Object.assign(this, { home, state, env, keys, choices, folders, kinds, platform });
    this.seen = new Map();
  }

  keyName(id) { return KEYS[id]; }
  agent(id) { return this.seen.get(id)?.agent || null; }
  usable() { return this.kinds.map((Kind) => this.seen.get(Kind.id)).filter((s) => s?.info.state === 'ready').map((s) => s.agent); }

  // told: hears about each agent as soon as it is found. Some programs answer at once, others take seconds.
  async look(only, told = () => {}) {
    return Promise.all(this.kinds.map(async (Kind) => {
      if (only && Kind.id !== only) return this.seen.get(Kind.id)?.info;
      const { agent, info } = await this.inspect(Kind);
      this.seen.set(Kind.id, { agent, info });
      told(info);
      return info;
    })).then((all) => all.filter(Boolean));
  }

  async inspect(Kind) {
    const choice = this.choices[Kind.id] || {}, key = choice.pay === 'key' ? this.keys[this.keyName(Kind.id)] || '' : '';
    const info = { id: Kind.id, title: Kind.title, maker: Kind.maker, program: Kind.program, path: '', version: '', state: 'ready', hint: '', command: '', pays: choice.pay || 'plan', account: '', plan: '', usage: null };
    const not = (state, hint, command = '') => ({ agent, info: { ...info, state, hint, command } });
    const file = choice.path || this.env[Kind.override] || await findProgram(Kind.program, { env: this.env, home: this.home, usual: this.folders });
    let agent = null;
    if (!file) return not('missing', `${Kind.title} is not installed on this computer. Get it from ${Kind.install.url}`);
    info.path = file;
    if (choice.pay === 'key' && !key) return not('key', `You chose to pay ${Kind.title} with an API key, but no key is saved.`);
    agent = new Kind({ path: file, home: this.home, state: this.state, env: this.env, key });
    // Both only read. The question about the sign-in comes after them, because an old program could understand it wrongly.
    const [version, missing] = await Promise.all([agent.getVersion(), agent.missing()]);
    info.version = version;
    if (!info.version) { const a = agent; agent = null; return a && not('broken', `${file} did not start.`); }
    const unlocked = Kind.unlocked?.(this.platform);
    if (unlocked) return not('nobox', unlocked);
    if (missing.length) return not('old', `${Kind.title} ${info.version} is too old for simul ai. It has no ${missing.join(', ')}.`, Kind.install.update);
    const { auth, usage } = await agent.getAccount();
    Object.assign(info, { pays: auth.pays || info.pays, account: auth.account || '', plan: auth.plan || usage?.plan || '', usage });
    if (auth.state === 'out') return not('signin', `${Kind.title} is not signed in. Sign in with its own command, simul ai never sees your sign-in.`, Kind.install.login);
    if (auth.state === 'unknown') return not('unknown', auth.why);
    if (auth.pays === 'key' && !key && !choice.paid) return not('paid', `${Kind.title} is signed in with an API key, so every use costs money. It stays out until you agree to that.`);
    if (reached(usage, choice.model)) { info.until = Math.max(0, ...counting(usage.windows, choice.model).filter((w) => w.used >= 100).map((w) => w.until || 0)) || undefined; return not('limit', `${Kind.title} has used up its plan for now.`); }
    return { agent, info };
  }

  // Tests the whole way in small steps. Without talk no model is asked, so it costs nothing.
  async test(id, { talk = false, tools, model, effort } = {}) {
    const agent = this.agent(id), steps = [];
    if (!agent) return { ok: false, steps: [{ name: 'start', ok: false, why: this.seen.get(id)?.info.hint || 'This agent is not here.' }] };
    const cwd = await fs.mkdtemp(path.join(this.state, 'test-')), before = Date.now();
    let session;
    try {
      session = await agent.createSession({ cwd, access: 'read', brief: 'This is a short connection test. Answer in one short sentence and use no tools.', hosts: [], secrets: [], tools, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
      steps.push({ name: 'start', ok: true }, { name: 'locked', ok: true });
      if (!talk) return { ok: true, steps, notes: session.notes, ms: Date.now() - before };
      const r = await session.executeTask('Say hello to your new teammates and name one thing you are good at.', { ms: 120000 });
      steps.push({ name: 'answer', ok: r.status === 'done' && !!r.text, ...(r.error ? { why: r.error.message } : {}) });
      return { ok: steps.at(-1).ok, steps, answer: r.text, model: r.model || null, usage: r.usage, notes: session.notes, ms: Date.now() - before };
    } catch (e) {
      steps.push({ name: 'start', ok: false, why: e.message, kind: e.kind });
      return { ok: false, steps, ms: Date.now() - before };
    } finally {
      await session?.closeSession();
      await fs.rm(cwd, { recursive: true, force: true });
    }
  }
}

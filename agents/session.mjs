// What all agents have in common. An Agent is a program on this computer; a Session is one ongoing conversation with
// it, in one folder. Every program has its own language, and here they all become the same few events:
//   text (a piece of a sentence), say (a whole message), action (a command, an edit, a search, a tool), heard (a
//   teammate's message arrived in the running turn), refused, retry, usage, limits, note
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { sameModel } from './models.mjs';
import { runProgram } from './find.mjs';

export const VERSION = '0.7.1';

// kind: limit (a plan limit was reached), signin, busy, network, model, gone (the program ended), late, lost (the saved
// conversation is not there any more), context (too long), disk (it is full), other
export class AgentError extends Error {
  constructor(kind, message, more = {}) { super(message); this.kind = kind; Object.assign(this, more); }
}

const WORDS = [
  ['disk', /ENOSPC|EDQUOT|no space left|not enough space on the disk|disk (is )?full/i],
  ['limit', /usage limit|rate limit|quota|limit (has been )?reached|hit your limit|out of credits|RESOURCE_EXHAUSTED|\b429\b/i],
  ['signin', /not signed in|sign in again|log ?in again|authentication|unauthorized|unauthenticated|invalid.{0,12}(api.?key|token)|expired.{0,20}(token|session|login)|\b401\b/i],
  ['context', /context (window|length)|prompt is too long|too many tokens/i],
  ['model', /model.{0,40}(not found|not available|does not exist|not supported|unsupported)|unknown model/i],
  ['busy', /overloaded|over capacity|unavailable|internal server error|\b(500|502|503|529)\b/i],
  ['network', /network|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|socket|could not resolve|connection/i],
];
export const kindOf = (text) => WORDS.find(([, re]) => re.test(text))?.[0] || 'other';

export const noUsage = () => ({ input: 0, cached: 0, output: 0, total: 0 });
export const clip = (s, n = 4000) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n / 2)}\n…\n${s.slice(-n / 2)}` : s; };

export class Session extends EventEmitter {
  constructor(agent, options) {
    super();
    this.agent = agent;
    this.options = options;
    this.id = null;
    this.closed = false;
    this.turn = null;
    this.told = false; // whether the program itself said which model it is set to
    this.notes = []; // what the user should know about how this conversation works
  }

  get busy() { return !!this.turn; }
  tell(event) { this.emit('event', { at: Date.now(), ...event }); }

  // One turn: the agent gets a text, works for as long as it needs, and the promise resolves with what came out.
  // It never rejects, because a failed turn is something the team has to deal with, not a crash.
  // task: what this turn belongs to. Only an agent on another computer needs it, for files that were left there.
  async executeTask(text, { signal, ms = 0, task = '' } = {}) {
    if (this.closed) return this.failed(new AgentError('gone', 'This conversation is closed.'));
    if (this.turn) throw new Error('This agent is still working on its last turn.');
    const turn = this.turn = { task, started: Date.now(), last: '', actions: 0, refused: [], usage: noUsage(), reported: [], stopping: '' };
    const result = new Promise((resolve) => { turn.resolve = resolve; });
    const stop = () => this.stop('stopped');
    signal?.addEventListener('abort', stop, { once: true });
    const timer = ms && setTimeout(() => this.stop('late'), ms);
    try { if (signal?.aborted) this.finish({ status: 'stopped' }); else await this.begin(text); } catch (e) { this.fail(e); }
    const r = await result;
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    return r;
  }

  async stop(why) {
    const { turn } = this;
    if (!turn || turn.stopping) return;
    turn.stopping = why;
    await this.cancel().catch(() => {});
    // A program that does not stop when asked is ended. Its conversation is saved and can be continued.
    const hard = setTimeout(() => { if (this.turn === turn) { this.finish({ status: 'stopped' }); this.closeSession(); } }, 8000);
    turn.after = () => clearTimeout(hard);
  }

  cancelTask() { return this.stop('stopped'); }

  // Which model did the work of this turn. The programs do not all say the same about it, so it is kept with where it
  // is from:
  //   answer    the service named it in its answer
  //   program   the program says which one it uses, and tells when the service answers with another one
  //   call      the program names it for each call, but would not notice when the service answers with another one
  //   setting   the program only says which one it is set to. Who really answered is not known then
  // set: the model it was set to, when another one did the work. ids: all of them, when there was more than one.
  worked(id, from, set = this.model) {
    // Claude Code gives a name like "<synthetic>" to what it wrote by itself. That is no model.
    if (!this.turn || !id || /^<.*>$/.test(id)) return;
    const ids = [...new Set([...(this.turn.model?.ids || [this.turn.model?.id].filter(Boolean)), id])];
    this.turn.model = { id, from, ...(set && sameModel(set, id) === false ? { set } : {}), ...(ids.length > 1 ? { ids } : {}) };
  }

  // A helper that the program started by itself worked with this model.
  helped(id) { const { turn } = this; if (turn && id) turn.helpers = [...new Set([...(turn.helpers || []), id])]; }

  // Called by the program's own part when a turn is over. reported: the numbers of the program itself, as it told them.
  // untold: a call of its model may have been cut off, and no program tells what such a call has used.
  finish({ status, text, error }) {
    const { turn } = this;
    if (!turn) return;
    this.turn = null;
    turn.after?.();
    if (turn.stopping === 'late') { status = 'failed'; error = new AgentError('late', `No result after ${Math.round((Date.now() - turn.started) / 1000)} seconds.`); } else if (turn.stopping) { status = 'stopped'; error = undefined; }
    const model = turn.model || (this.model ? { id: this.model, from: 'setting' } : null);
    if (model && turn.helpers) model.helpers = turn.helpers;
    turn.resolve({ status, ...(model ? { model } : {}), text: (text ?? turn.last).trim(), ...(error ? { error: { kind: error.kind || 'other', message: error.message, ...(error.until ? { until: error.until } : {}) } } : {}), usage: turn.usage, ...(turn.reported.length ? { reported: turn.reported } : {}), ...(status === 'done' ? {} : { untold: true }), ms: Date.now() - turn.started, actions: turn.actions, refused: turn.refused });
  }

  fail(e) { this.finish({ status: 'failed', error: e.kind ? e : new AgentError(kindOf(e.message), e.message) }); }
  failed(error) { return { status: 'failed', text: '', error: { kind: error.kind, message: error.message }, usage: noUsage(), ms: 0, actions: 0, refused: [] }; }

  say(text) { if (this.turn && text.trim()) { this.turn.last = text; this.tell({ type: 'say', text }); } }
  action(a) { if (this.turn && a.status !== 'started') this.turn.actions++; this.tell({ type: 'action', ...a }); }
  refuse(what, why) { this.turn?.refused.push({ what, why }); this.tell({ type: 'refused', what, why }); }
  short(file) { const rel = path.relative(this.options.cwd, file); return rel && !rel.startsWith('..') ? rel : file; }

  // Sends a teammate's message into the running turn. Returns false when it has to wait for the next turn.
  async sendMessage(text) { return this.busy && !this.turn.stopping ? this.steer(text) : false; }
}

const SECRET = /key|token|secret|passw|credential|^SSH_AUTH_SOCK$/i;

export class Agent {
  // state: a private folder for files simul ai gives to the program. key: only when the user chose to pay with an API key.
  constructor({ path: file, home, state, env = process.env, key = '' }) {
    this.path = file;
    this.home = home;
    this.state = state;
    this.key = key;
    this.base = env;
  }

  get id() { return this.constructor.id; }
  get title() { return this.constructor.title; }
  get family() { return this.id; } // which program it is, on whatever computer

  // The commands of an agent can read its environment, so nothing that looks like a password or a key goes in there.
  // An API key that happens to be set would also quietly change who pays: without a chosen key, the plan does.
  get env() {
    const env = { ...this.base };
    for (const k of Object.keys(env)) if ((SECRET.test(k) && k !== this.constructor.signIn) || /^CLAUDE_CODE_USE_|^CLAUDECODE$/.test(k)) delete env[k];
    return { ...env, ...(this.key ? this.keyEnv() : {}) };
  }

  async getVersion() {
    const r = await runProgram(this.path, ['--version'], { env: this.env });
    return r.out.match(/\d+\.\d+\.\d+\S*/)?.[0] || '';
  }

  // The features this program has to have for the connection to work, read from its own help text.
  async missing() {
    const r = await runProgram(this.path, ['--help'], { env: this.env });
    const words = new Set(`${r.out}\n${r.err}`.match(/[-\w]+/g) || []);
    return this.constructor.needs.filter((w) => !words.has(w));
  }

  // The sign-in and what is left of the plan. Whoever is not signed in has no plan to wait for.
  async getAccount() {
    const usage = this.getUsage().catch(() => null), auth = await this.checkAuthentication();
    return { auth, usage: auth.state === 'in' ? await usage : null };
  }

  // Files for a program (settings, addresses with a pass word in them) are only readable by this user.
  async keep(name, data) {
    const file = path.join(this.state, name);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2), { mode: 0o600 });
    return file;
  }

  async createSession(options) { return this.open(options); }
  async resumeSession(id, options) { return this.open(options, id); }
}

// An agent without any AI behind it: a script plays its part. It is used by the tests, and by the practice run with
// which people can try simul ai without an account. The app always shows it as practice, never as a real agent.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runProgram } from './find.mjs';
import { Agent, Session } from './session.mjs';

let count = 0;

class PracticeSession extends Session {
  open(id) {
    this.id = id || `practice-${++count}`;
    this.model = this.options.model;
    this.inbox = [];
    return this;
  }

  begin(text) {
    const { turn, options: o } = this, stop = this.halt = new AbortController();
    const still = () => { if (this.turn !== turn || stop.signal.aborted) throw new Error('stopped'); };
    const at = (p) => path.join(o.cwd, p);
    const s = {
      text, cwd: o.cwd, brief: o.brief, session: this, signal: stop.signal, agent: this.agent.id,
      say: (t) => { still(); for (const w of t.match(/\s*\S+/g) || []) this.tell({ type: 'text', text: w }); this.say(t); },
      wait: (ms) => new Promise((ok, no) => { const t = setTimeout(ok, ms * this.agent.speed); stop.signal.addEventListener('abort', () => { clearTimeout(t); no(new Error('stopped')); }, { once: true }); }),
      read: (p) => fs.readFile(at(p), 'utf8').catch(() => null),
      write: async (p, content) => {
        still();
        const a = { id: `a${++count}`, kind: 'edit', title: p, files: [p] };
        this.action({ ...a, status: 'started' });
        await fs.mkdir(path.dirname(at(p)), { recursive: true });
        await fs.writeFile(at(p), content);
        this.action({ ...a, status: 'done' });
      },
      remove: (p) => fs.rm(at(p), { recursive: true, force: true }),
      run: async (file, ...args) => {
        still();
        const a = { id: `a${++count}`, kind: 'command', title: args[0] === '-c' ? args[1] : [path.basename(file), ...args].join(' ') };
        this.action({ ...a, status: 'started' });
        const r = await runProgram(file, args, { cwd: o.cwd, ms: 60000, env: { PATH: process.env.PATH, HOME: o.cwd } });
        this.action({ ...a, status: r.code ? 'failed' : 'done', output: (r.out + r.err).slice(-4000), code: r.code });
        return r;
      },
      // The real way: over HTTP to simul ai's own tools, with the pass word of this conversation.
      tool: async (name, args = {}) => {
        still();
        const r = await fetch(o.tools.url, { method: 'POST', signal: stop.signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${o.tools.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++count, method: 'tools/call', params: { name, arguments: args } }) });
        const { result, error } = await r.json();
        if (error || result.isError) throw new Error(error?.message || result.content[0].text);
        return result.content[0].text;
      },
      // The next message that arrives while this turn runs.
      news: async (ms = 5000) => {
        for (const end = Date.now() + ms; Date.now() < end;) { if (this.inbox.length) return this.inbox.shift(); await s.wait(10 / this.agent.speed); }
        return '';
      },
    };
    this.agent.play(s).then((t) => {
      if (this.turn !== turn) return;
      if (typeof t === 'string') s.say(t);
      this.finish({ status: 'done' });
    }).catch((e) => { if (this.turn === turn) this.fail(e); });
  }

  steer(text) { this.inbox.push(text); this.tell({ type: 'heard' }); return true; }
  async cancel() { this.halt.abort(); this.finish({ status: 'stopped' }); }
  async closeSession() { this.closed = true; this.halt?.abort(); this.fail(Object.assign(new Error('closed'), { kind: 'gone' })); }
}

export class Practice extends Agent {
  constructor({ id, title, maker = 'practice', play, speed = 1, state = '' }) {
    super({ path: '', home: '', state });
    Object.assign(this, { who: { id, title, maker }, play, speed, practice: true });
  }

  get id() { return this.who.id; }
  get title() { return this.who.title; }
  async getVersion() { return 'practice'; }
  async missing() { return []; }
  getCapabilities() { return { live: true, resume: true, cancel: true, sandbox: false, usage: false, models: false, commands: true }; }
  async checkAuthentication() { return { state: 'in', pays: 'nothing', account: 'a script, not an AI', plan: '' }; }
  async getUsage() { return null; }
  async listModels() { return []; }
  async open(options, id) { return new PracticeSession(this, options).open(id); }
}

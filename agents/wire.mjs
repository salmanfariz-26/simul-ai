// A running program that talks in lines of JSON, and the question-and-answer rules (JSON-RPC) on top of it.
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { startable } from './find.mjs';
import { hold } from './leash.mjs';

const running = new Set();
const LONGEST = 64e6;

// The program and everything it started end together: they share one process group.
function end(pid, signal) {
  if (process.platform === 'win32') { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }); return; }
  try { process.kill(-pid, signal); } catch {}
}
process.on('exit', () => { for (const w of running) end(w.pid, 'SIGKILL'); });

export class Wire extends EventEmitter {
  constructor(file, args, { cwd, env = process.env } = {}) {
    super();
    const s = startable(file, args);
    this.errors = '';
    this.closed = false;
    const p = this.program = spawn(s.file, s.args, { cwd, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...s.options });
    this.pid = p.pid;
    if (this.pid) running.add(this);
    const free = hold(this.pid);
    let rest = '', why = '';
    p.stdout.setEncoding('utf8').on('data', (d) => {
      rest += d;
      const lines = rest.split('\n');
      rest = lines.pop();
      if (rest.length > LONGEST) { why = 'The program sent a line without an end.'; rest = ''; this.close(0); }
      for (const line of lines) this.read(line.trim());
    });
    p.stderr.setEncoding('utf8').on('data', (d) => { this.errors = (this.errors + d).slice(-8000); });
    p.stdin.on('error', () => {});
    this.ended = new Promise((resolve) => {
      p.on('error', (e) => { why = e.message; if (!this.pid) { this.closed = true; resolve({ code: -1, error: why }); this.emit('end', { code: -1, error: why }); } });
      p.on('close', (code, signal) => {
        if (rest.trim()) this.read(rest.trim());
        end(this.pid, 'SIGKILL');
        free();
        running.delete(this);
        this.closed = true;
        const how = { code, signal, error: why };
        resolve(how);
        this.emit('end', how);
      });
    });
  }

  read(line) {
    if (!line) return;
    let m;
    try { m = JSON.parse(line); } catch { this.emit('noise', line); return; }
    this.emit('message', m);
  }

  send(m) {
    if (!this.closed) this.program.stdin.write(`${JSON.stringify(m)}\n`);
  }

  // Closing its input lets a program finish properly. After the wait it is ended.
  async close(wait = 2000) {
    if (this.closed || !this.pid) return this.ended;
    this.program.stdin.end();
    const soft = setTimeout(() => end(this.pid, 'SIGTERM'), wait / 2);
    const hard = setTimeout(() => end(this.pid, 'SIGKILL'), wait);
    const how = await this.ended;
    clearTimeout(soft);
    clearTimeout(hard);
    return how;
  }
}

// Questions and answers over anything that has send(message), closed, and the events "message" and "end".
export const asking = (Base) => class extends Base {
  constructor(...args) {
    super(...args);
    this.next = 0;
    this.waiting = new Map();
    this.answer = async () => { throw new Error('not supported'); };
    this.on('message', (m) => this.route(m));
    this.on('end', (how) => { for (const w of this.waiting.values()) w.no(this.lost(how)); this.waiting.clear(); });
  }

  // How a trouble travels: as what JSON-RPC knows, and back.
  pack(e) { return { code: -32601, message: e.message }; }
  unpack({ message, code, data }) { return Object.assign(new Error(message || 'The program refused.'), { code, data }); }

  async route(m) {
    if (m.method && m.id !== undefined) {
      try { this.send({ jsonrpc: '2.0', id: m.id, result: await this.answer(m.method, m.params || {}) ?? {} }); } catch (e) { this.send({ jsonrpc: '2.0', id: m.id, error: this.pack(e) }); }
    } else if (m.method) this.emit('note', m.method, m.params || {});
    else {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.no(this.unpack(m.error)); else w?.ok(m.result);
    }
  }

  request(method, params, ms = 0) {
    return new Promise((ok, no) => {
      if (this.closed) return no(this.lost());
      const id = ++this.next;
      const timer = ms && setTimeout(() => { this.waiting.delete(id); no(new Error(`No answer to ${method} within ${ms / 1000} seconds.`)); }, ms);
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  tell(method, params) { this.send({ jsonrpc: '2.0', method, params }); }
};

export class Rpc extends asking(Wire) {
  lost(how) {
    const last = this.errors.trim().split('\n').slice(-3).join(' ').slice(-400);
    return Object.assign(new Error(`The program closed${how?.error ? `: ${how.error}` : last ? `: ${last}` : '.'}`), { kind: 'gone' });
  }
}

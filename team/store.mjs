// The memory of a project on the disk: one line per event, only ever added at the end. After a crash or a restart
// the state is worked out again from these lines.
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export class Store extends EventEmitter {
  // again: after how many milliseconds it is tried again when the disk is full.
  static async open(dir, { empty, reduce, again = 3000 }) {
    await fs.mkdir(dir, { recursive: true });
    const s = new Store();
    s.setMaxListeners(100);
    Object.assign(s, { file: path.join(dir, 'events.jsonl'), reduce, again, state: empty(), n: 0, all: [], writing: Promise.resolve(), rows: [], trouble: '' });
    const text = await fs.readFile(s.file, 'utf8').catch(() => '');
    let good = 0;
    for (const line of text.split('\n')) {
      if (line) {
        let e;
        try { e = JSON.parse(line); } catch { break; }
        s.take(e);
      }
      good += Buffer.byteLength(line) + 1;
    }
    // The program was ended while it wrote the last line. What is left of that line is taken away.
    if (good < Buffer.byteLength(text)) await fs.truncate(s.file, good);
    else if (text && !text.endsWith('\n')) await fs.appendFile(s.file, '\n');
    s.handle = await fs.open(s.file, 'a', 0o600);
    s.size = (await s.handle.stat()).size;
    return s;
  }

  take(e) {
    this.n = e.n;
    this.all.push(e);
    this.reduce(this.state, e);
  }

  events(after = 0) { return after ? this.all.filter((e) => e.n > after) : this.all; }

  add(type, data = {}) {
    if (this.closed) return null;
    const e = { n: this.n + 1, at: Date.now(), type, ...data };
    this.take(e);
    this.rows.push(JSON.stringify(e));
    if (!this.trouble) this.flush();
    this.emit('event', e);
    return e;
  }

  flush() { return (this.writing = this.writing.then(() => this.write())); }

  // Pieces of a sentence while it is being written. They are shown, and not kept.
  show(type, data) { this.emit('event', { at: Date.now(), type, ...data }); }

  // When the disk is full, nothing gets lost: what waits stays here, the half line that was written is taken away, and it
  // is tried until it works. "unsaved" and "saved" tell about it.
  async write() {
    if (!this.rows.length) return;
    const { length } = this.rows, text = `${this.rows.join('\n')}\n`;
    try {
      if (this.trouble) await fs.truncate(this.file, this.size);
      await this.handle.appendFile(text);
    } catch (e) {
      await fs.truncate(this.file, this.size).catch(() => {});
      if (!this.closed) this.timer = setTimeout(() => this.flush(), this.again);
      if (!this.trouble) { this.trouble = e.message; this.emit('unsaved', e.message); }
      return;
    }
    this.rows.splice(0, length);
    this.size += Buffer.byteLength(text);
    if (this.trouble) { this.trouble = ''; this.emit('saved'); }
  }

  close() {
    this.closed = true;
    return (this.ending ||= (async () => {
      clearTimeout(this.timer);
      await this.writing;
      try { await this.write(); await this.handle.sync().catch(() => {}); } finally { await this.handle.close(); }
    })());
  }
}

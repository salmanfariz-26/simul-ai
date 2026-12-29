// The API keys that the user saved, in a file that only this user can read. They are optional: the three coding agents
// work with their own sign-in. A key is never sent to the page, only its last four characters.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { providers } from '../classroom/providers.mjs';
import { replaceFile } from '../files.mjs';

export class Keys {
  constructor(file, env) { Object.assign(this, { file, env, saved: {} }); }
  async load() { Object.assign(this.saved, await fs.readFile(this.file, 'utf8').then(JSON.parse).catch(() => ({}))); return this; }

  // For the classroom, a key may also come from the environment.
  of(id) { return this.saved[id] || this.env[providers[id].env] || ''; }
  // The address of a local model is no secret.
  shown(id) { const key = this.of(id); return key && !providers[id].address ? `…${key.slice(-4)}` : key; }

  // One after the other. A key counts from the moment when it is really saved. Until then it is in a folder that no
  // agent can read, like the file itself.
  save(id, key) {
    return this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(async () => {
      const { [id]: _, ...rest } = this.saved, own = path.join(path.dirname(this.file), '.agents');
      await fs.mkdir(own, { recursive: true, mode: 0o700 });
      await replaceFile(this.file, JSON.stringify(key ? { ...rest, [id]: key } : rest), 0o600, path.join(own, 'keys.new'));
      if (key) this.saved[id] = key; else delete this.saved[id];
    });
  }
}

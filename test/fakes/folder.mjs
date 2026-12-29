// A folder for one test. It is removed when the test file ends, so that nothing stays behind on the computer.
// KEEP=1 keeps the folders, for looking into them.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const made = [];
process.on('exit', () => { if (!process.env.KEEP) for (const dir of made) try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the computer cleans its temporary folder itself */ } });
export function folder(name = 'test', base = tmpdir()) {
  const dir = realpathSync(mkdtempSync(path.join(base, `simul-${name}-`)));
  made.push(dir);
  return dir;
}

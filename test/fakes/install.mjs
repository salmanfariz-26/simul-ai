// Puts the stand-ins where an installation would have put the real programs. On Windows that is a .cmd file, as npm
// makes it.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname, WINDOWS = process.platform === 'win32';
export const NAMES = ['agy', 'claude', 'codex'];
export const installed = (bin, name) => path.join(bin, WINDOWS ? `${name}.cmd` : name);

export async function install(bin, programs = NAMES) {
  await fs.mkdir(bin, { recursive: true });
  const put = (name, file) => (WINDOWS ? fs.writeFile(installed(bin, name), `@"${process.execPath}" "${file}" %*\r\n`) : fs.symlink(file, installed(bin, name)));
  if (!WINDOWS) await put('node', process.execPath).catch(() => {});
  for (const p of programs) await put(p, path.join(HERE, `${p}.mjs`)).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  return bin;
}

// What only the user may read. Windows has no such marks: there the folder of the user is closed for others anyway.
export const mode = async (file) => (WINDOWS ? 0o600 : (await fs.stat(file)).mode & 0o777);

// The folder that a person names for a project. It has to be the one of the project itself: out of a folder above it, or
// out of a whole disk, everything would be copied and read by the AIs.
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { Bad } from './http.mjs';

const inside = (p, dir) => { const way = path.relative(dir, p); return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way); };

// home: where simul ai keeps its projects. Gives the real place of the folder, or null when none was named.
export async function projectFolder(text, { home, userHome = homedir() }) {
  // As people copy it out of a Terminal: with quotes around it, or with a \ before each blank.
  let dir = String(text || '').trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\\ /g, ' ');
  if (!dir) return null;
  if (/^~(?=$|[\\/])/.test(dir)) dir = path.join(userHome, dir.slice(1));
  if (!path.isAbsolute(dir)) throw new Bad('Give the full path of the folder.');
  const real = await fs.realpath(dir).catch(() => null);
  if (!real || !(await fs.stat(real)).isDirectory()) throw new Bad('This folder was not found.');
  const [user, own] = await Promise.all([userHome, home].map((d) => fs.realpath(d)));
  if (path.dirname(real) === real || inside(user, real)) throw new Bad('Choose the project folder itself, not a folder above it.');
  if (real === own || inside(own, real) || inside(real, path.join(own, '_teams')) || inside(real, path.join(own, '.agents'))) throw new Bad('In this folder simul ai keeps its own files. Choose another one.');
  return real;
}

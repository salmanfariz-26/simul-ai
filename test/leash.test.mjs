// When simul ai is ended the hard way, nobody is left to tell the agents. They would go on alone, use up the plan, and
// write into a folder in which the next start works already.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { folder } from './fakes/folder.mjs';

const ROOT = path.join(import.meta.dirname, '..'), skip = process.platform === 'win32' && 'Windows ends them by their closed input';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await new Promise((r) => { setTimeout(r, 50); }); } return null; };

// A program of its own that starts others like simul ai does. Each one writes down its number.
async function engine(code) {
  const dir = folder('leash'), file = path.join(dir, 'engine.mjs');
  await fs.writeFile(file, `import { Wire } from ${JSON.stringify(path.join(ROOT, 'agents/wire.mjs'))};\nimport { limited } from ${JSON.stringify(path.join(ROOT, 'box/box.mjs'))};\nconst dir = ${JSON.stringify(dir)};\n${code}\nsetInterval(() => {}, 1000);\n`);
  const p = spawn(process.execPath, [file], { stdio: ['ignore', 'inherit', 'inherit'] });
  return { p, pid: (name) => until(async () => Number(await fs.readFile(path.join(dir, name), 'utf8').catch(() => 0))) };
}

test('when simul ai is killed, its agents and the tests in the box end too, with everything they started', { skip }, async () => {
  // The agent does not care about its closed input or a polite request, like one that is in the middle of its work.
  const { p, pid } = await engine(`
new Wire('/bin/sh', ['-c', 'trap "" TERM; echo $$ > agent; sleep 600 & echo $! > child; wait; sleep 600'], { cwd: dir });
limited('/bin/sh', ['-c', 'echo $$ > test; sleep 600; true'], { cwd: dir, ms: 600000 });`);
  const all = [await pid('agent'), await pid('child'), await pid('test')];
  assert.ok(all.every(alive), String(all));
  p.kill('SIGKILL');
  assert.ok(await until(() => !all.some(alive)), 'nothing goes on alone');
});

test('a program that ended by itself is forgotten, so its number can belong to somebody else later', { skip }, async () => {
  const { p, pid } = await engine(`
import { hold } from ${JSON.stringify(path.join(ROOT, 'agents/leash.mjs'))};
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
// Stands for another program of the user that got the number.
const other = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
hold(other.pid)();
writeFileSync(dir + '/other', String(other.pid));`);
  const other = await pid('other');
  p.kill('SIGKILL');
  await new Promise((r) => { setTimeout(r, 6000); });
  assert.equal(alive(other), true);
  process.kill(other);
});

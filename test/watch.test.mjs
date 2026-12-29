// How much memory programs need together. What they share is in the memory of the computer once, so it counts once.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { footprints } from '../box/box.mjs';
import { list, memoryOf, watch } from '../trial/watch.mjs';

const LINUX = process.platform === 'linux';

test('what several programs share is counted once', { skip: !LINUX && 'Linux tells it exactly' }, async (t) => {
  // Three times the same program: its own code is in the memory once.
  const all = [1, 2, 3].map(() => spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1e3)'], { stdio: ['ignore', 'pipe', 'ignore'] }));
  t.after(() => all.forEach((p) => p.kill('SIGKILL')));
  await Promise.all(all.map((p) => new Promise((r) => { p.stdout.once('data', r); })));
  const pids = all.map((p) => p.pid), simple = (await list()).filter((p) => pids.includes(p.pid)).reduce((n, p) => n + p.mb, 0), m = await memoryOf(pids);
  assert.equal(m.way, 'shared once');
  const sum = [...m.mb.values()].reduce((a, b) => a + b, 0);
  assert.ok(sum > 15 && sum < simple * 0.85, `${sum} of ${simple}`);
});

test('macOS tells the memory of a program in several units', () => {
  const text = 'Processes: 3 total\nPID    MEM\n812    45M+\n9931   3392K-\n44     1.5G\n45     0B\n7      N/A\n';
  assert.deepEqual([...footprints(text)].map(([pid, mb]) => [pid, Math.round(mb * 10) / 10]), [[812, 45], [9931, 3.3], [44, 1536], [45, 0]]);
});

test('a program that has ended in between does not stop the measurement, and the way is told', async () => {
  const m = await memoryOf([process.pid, 2 ** 22 - 3]);
  assert.ok(m.mb.get(process.pid) > 5);
  assert.equal(m.mb.size, 1);
  const w = watch({ every: 100 });
  await new Promise((r) => { setTimeout(r, 350); });
  const end = await w.end();
  assert.ok(end.memory > 5);
  assert.equal(end.way, process.platform === 'win32' ? 'shared each time' : 'shared once');
});

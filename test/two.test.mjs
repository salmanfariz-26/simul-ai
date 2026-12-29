// The acceptance test with two computers, rehearsed on one. It has to go through all of its points, and it must never
// say that it is passed.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { asPage, help, main, marks, POINTS } from '../trial/two.mjs';
import { folder } from './fakes/folder.mjs';

test('the test with two computers goes through every point on one computer, and does not count as passed there', async (t) => {
  const dir = folder('two'), stopped = { n: 0 }, pace = { beat: 200, lease: 2000, hello: 3000 }, waits = [100, 300];
  let helper;
  const start = async (line) => { helper = await help({ dir: path.join(dir, 'there'), line, name: 'Studio', pace, waits, stopped, restart: () => { const old = helper; old.close().then(() => start()); } }); };
  t.after(() => helper?.close());
  const r = await main({ dir: path.join(dir, 'here'), port: 0, where: () => ['127.0.0.1'], pace, patience: 15e3, invited: start, unplug: { off: () => helper.line.close(), on: () => {} } });
  assert.deepEqual(r.points.filter((p) => p.ok !== true), []);
  assert.equal(r.points.length, POINTS.length);
  assert.deepEqual([r.one, r.passed], [true, false]);
  assert.match(asPage(r), /Not passed: this was a rehearsal/);
});

test('one computer is known by its network cards, which are never told themselves', () => {
  const cards = { en0: [{ mac: 'aa:bb:cc:dd:ee:ff', internal: false }, { mac: 'aa:bb:cc:dd:ee:ff', internal: false }], lo: [{ mac: '00:00:00:00:00:00', internal: true }] };
  assert.equal(marks('x', cards).length, 1);
  assert.deepEqual(marks('x', cards), marks('x', cards));
  assert.notDeepEqual(marks('x', cards), marks('y', cards));
  assert.doesNotMatch(marks('x', cards)[0], /aa|:/);
});

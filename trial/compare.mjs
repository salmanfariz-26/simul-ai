// Two runs of the same test beside each other, from what each one left in its folder:
//
//   node trial/compare.mjs <folder of the first> <folder of the second>
//
// Two single runs show what happened, and no more. Models do not do the same twice, so a difference between them can also
// be chance. Simulated runs are never put beside live ones.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measure } from '../team/measure.mjs';
import { PHASES } from '../team/budget.mjs';
import { spending } from './spending.mjs';

export const read = async (dir) => ({ result: JSON.parse(await fs.readFile(path.join(dir, 'result.json'), 'utf8')), events: (await fs.readFile(path.join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)) });
const num = (x) => (x == null ? 'not known' : Math.round(x * 10) / 10).toLocaleString('en-US'), WORD = { planning: 'planning', building: 'building', talking: 'questions and answers', reviewing: 'reviews', joining: 'bringing together', final: 'the last check' };

// Files that more than one agent made without knowing of each other.
const twice = (events) => { const by = {}; for (const e of events.filter((x) => x.type === 'commit')) for (const f of e.files) if (f.status === 'new') (by[f.path] ||= new Set()).add(e.by); return Object.values(by).filter((s) => s.size > 1).length; };

export function compare(one, two) {
  if ((one.result.kind === 'live') !== (two.result.kind === 'live')) throw new Error('A live run and a simulated one cannot be compared.');
  const both = [one, two].map((x) => ({ r: x.result, m: measure(x.events), s: spending(x.events), again: twice(x.events), checks: x.events.filter((e) => e.type === 'check' && !e.skipped && !e.reused), reviews: new Set(x.events.filter((e) => e.type === 'verdict' && e.ok).map((e) => e.task)).size }));
  const rows = [], add = (what, f, better = 0) => { const [a, b] = both.map(f), diff = typeof a === 'number' && typeof b === 'number' && a ? `${b > a ? '+' : ''}${Math.round((b - a) * 1000 / a) / 10}%` : ''; rows.push({ what, a, b, diff, good: better && typeof a === 'number' && typeof b === 'number' && a !== b ? (b > a) === (better > 0) : null }); };
  add('Finished', (x) => x.r.state === 'done');
  add('Points of the finished app met', (x) => x.r.accepted?.met ?? null, 1); add('of', (x) => x.r.accepted?.of ?? null);
  add('Parts finished and brought together by simul ai', (x) => x.m.finished, 1); add('Parts with a complete review', (x) => x.reviews, 1);
  add('Seconds from the instruction to the end', (x) => x.m.seconds, -1); add('Seconds with at least two at work', (x) => x.m.together, 1);
  add('Turns', (x) => x.m.turns, -1);
  add('Tokens that count for the limit', (x) => x.s.used, -1); add('Tokens read again from the cache', (x) => x.s.cached, -1); add('Tokens of all kinds', (x) => x.s.total, -1);
  for (const k of PHASES) add(`Tokens for ${WORD[k]}`, (x) => x.s.phases[k].tokens);
  add('Tokens for each finished part', (x) => (x.m.finished ? x.s.used / x.m.finished : null), -1);
  add('Turns that were cut off', (x) => x.s.cut, -1);
  add('Files asked for', (x) => x.s.requests.all); add('of these the same file again', (x) => x.s.requests.again, -1); add('Files made twice', (x) => x.again, -1);
  add('Messages between the agents', (x) => x.m.messages.between); add('of these with a visible effect', (x) => x.m.messages.useful, 1);
  add('Test runs of the project', (x) => x.checks.length); add('of these passed', (x) => x.checks.filter((c) => c.ok).length); add('Corrections', (x) => x.m.corrections);
  return rows;
}

export const asTable = (rows, names = ['First run', 'Second run']) => ['| | ' + names.join(' | ') + ' | Difference |', '|---|---|---|---|', ...rows.map((x) => `| ${x.what} | ${[x.a, x.b].map((v) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : num(v))).join(' | ')} | ${x.diff} |`)].join('\n');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [a, b] = process.argv.slice(2);
  if (!a || !b) { console.error('Name the folders of two runs.'); process.exit(1); }
  console.log(`# Two runs beside each other\n\nTwo single runs show what happened in them. Models do not do the same twice, so a difference can also be chance.\n\n${asTable(compare(await read(a), await read(b)))}`);
}

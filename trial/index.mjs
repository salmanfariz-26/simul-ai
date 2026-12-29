// Trials from the command line. Without --live nobody's plan is used and no model is asked.
//
//   node trial/index.mjs                              A to E with simulated developers, and the comparison
//   node trial/index.mjs --setups AE --times 3        only some, more than once
//   node trial/index.mjs --setups S                   rehearses the small test with all three
//   node trial/index.mjs --live --setups E            says what a live run would do, and starts nothing
//   node trial/index.mjs --live --setups E --approved <code>      does it
//
//   node trial/index.mjs --live --setups S --continue <folder>    says what going on with an unfinished run would do
//
// --anyway starts also when locked programs get stuck on this Mac at the moment.
// --out <folder>, --minutes, --turns, --tokens, --reserve, --model <agent>=<name>, --effort <agent>=<level>,
// --need <agent>=any, or a manufacturer (google, anthropic, openai), or families (gemini, claude, gpt,reasoning), or model:<name>
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { AGENTS, Roster } from '../agents/index.mjs';
import { cleanNeed, NEEDS } from '../agents/models.mjs';
import { Practice } from '../agents/practice.mjs';
import { shellPath } from '../agents/find.mjs';
import { stuck } from '../box/box.mjs';
import { Checks } from '../team/checks.mjs';
import { Tools } from '../team/tools.mjs';
import { ROLES } from './app.mjs';
import { allowed, hindrances, limitsFor, workload } from './live.mjs';
import { developer } from './practice.mjs';
import { run, SETUPS } from './run.mjs';
import { asComparison } from './words.mjs';

const args = process.argv.slice(2), has = (k) => args.includes(`--${k}`), get = (k) => (has(k) ? args[args.indexOf(`--${k}`) + 1] : undefined);
const pairs = (k) => Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === `--${k}` ? [a.split(/=(.*)/s).slice(0, 2)] : [])));
const live = has('live'), setups = [...new Set((get('setups') || 'ABCDE').toUpperCase())], times = Math.max(1, Math.min(10, Number(get('times')) || 1));
if (!setups.length || setups.some((s) => !SETUPS[s])) { console.error(`The setups are ${Object.entries(SETUPS).map(([k, s]) => `${k} (${s.title})`).join(', ')}.`); process.exit(1); }
const limits = Object.fromEntries(Object.entries(limitsFor(setups)).map(([k, v]) => [k, Number(get(k)) || v])), models = pairs('model'), efforts = pairs('effort');
const fail = (text) => { console.error(text); process.exit(1); };
const needOf = (x = '') => (x === 'any' ? {} : x.startsWith('model:') ? { model: x.slice(6) } : /^(google|anthropic|openai)$/.test(x) ? { maker: x } : { families: x.split(',') });
let needs;
try { needs = { ...NEEDS, ...Object.fromEntries(Object.entries(pairs('need')).map(([id, x]) => [id, cleanNeed(needOf(x))])) }; } catch (e) { fail(e.message); }
// An unfinished run goes on in its own folder, which is the one with its report.md.
const from = has('continue') ? path.resolve(get('continue') || '') : '';
if (from && (setups.length !== 1 || times !== 1)) fail('Only one run can go on: name its setup with --setups, and its folder.');
const before = from && JSON.parse(await fs.readFile(path.join(from, 'result.json'), 'utf8').catch(() => 'null'));
if (from && (!before || before.setup !== setups[0] || before.state === 'done' || !before.used)) fail(!before ? `There is no result.json in ${from}.` : before.setup !== setups[0] ? `That is a run of setup ${before.setup}.` : before.state === 'done' ? 'That run is finished.' : 'That run is from an older version and cannot go on.');
if (from && (before.kind === 'live') !== live) fail(before.kind === 'live' ? 'That was a live run, so it goes on with --live.' : 'That was no live run, so it goes on without --live.');
const work = { setups, times, models, efforts, limits, needs, ...(from ? { goOn: { folder: from, ...before.used } } : {}) };

const out = path.resolve(get('out') || path.join(homedir(), 'simul-ai-trials', `${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}-${live ? 'live' : 'simulated'}`));
const simulHome = process.env.SIMUL_HOME || path.join(homedir(), 'simul-ai-projects');
let known, agents = () => null;
if (live) {
  if (process.platform !== 'win32') process.env.PATH = await shellPath();
  // Beside the files of the app, where no agent may look.
  const state = path.join(simulHome, '.agents', 'trial'), look = await fs.mkdtemp(path.join(tmpdir(), 'simul-look-'));
  const roster = new Roster({ state: look });
  known = await roster.look();
  // Which model each one uses when nobody chooses, as its own list says. That asks no model either.
  await Promise.all(known.map(async (a) => { const main = models[a.id] ? null : (await roster.agent(a.id)?.listModels().catch(() => []) || []).find((m) => m.main); if (main) a.model = main.full || main.id; }));
  const bad = hindrances(setups, known, limits, models, needs);
  console.log(`Live trials\n\n${workload({ ...work, known }).lines.map((l) => `- ${l}`).join('\n')}\n\nThe agents now:\n${known.map((a) => `- ${a.title} ${a.version}: ${a.state}, pays with ${a.pays}${a.plan ? ` (${a.plan})` : ''}, ${(a.usage?.windows || []).filter((w) => w.used != null).map((w) => `${w.name} ${Math.round(w.used)}% used`).join(', ') || 'does not tell what is left'}`).join('\n')}\n`);
  await fs.rm(look, { recursive: true, force: true });
  const { hung, of } = await stuck();
  if (hung) console.log(`This Mac now: ${hung} of ${of} programs that were locked in for a try got stuck. That is a fault of macOS and not of the agents. Commands that Claude Code and Antigravity run in their own sandboxes can hang in the same way, and that costs time and tokens. A restart of the Mac may clear it, which was not tried so far.\n`);
  if (bad.length) fail(`This cannot start:\n${bad.map((b) => `- ${b}`).join('\n')}`);
  try { allowed({ ...work, known, approved: get('approved') }); } catch (e) { fail(e.message); }
  if (hung && !has('anyway')) fail('Nothing was started, because locked programs get stuck on this Mac at the moment. With --anyway it starts all the same.');
  await fs.mkdir(state, { recursive: true, mode: 0o700 });
  const real = new Roster({ state });
  await real.look();
  agents = () => real.usable();
}

if (!from) await fs.mkdir(out, { recursive: true });
const tools = new Tools({ handlers: {} }), server = http.createServer((q, r) => tools.serve(q, r)), checks = new Checks();
await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
tools.url = `http://127.0.0.1:${server.address().port}/mcp`;

const TITLES = Object.fromEntries(AGENTS.map((K) => [K.id, K.title])), results = [];
const one = async (setup, n) => {
  const ids = SETUPS[setup].agents, dir = from || path.join(out, times > 1 ? `${setup}-${n}` : setup);
  const r = await run(setup, {
    kind: live ? 'live' : 'simulated', dir, goOn: !!from, tools, checks, simulHome, known: live ? known : undefined, say: (t) => console.log(t),
    agents: live ? agents() : ids.map((id) => new Practice({ id, title: TITLES[id], play: developer(ids, { small: SETUPS[setup].small }) })),
    settings: live ? { turns: limits.turns, tokens: limits.tokens, reserve: limits.reserve, ms: limits.minutes * 60000, models, efforts, needs, ...(setups.length === 1 && setup === 'E' ? { roles: ROLES } : {}) } : { ms: 600000, ...(SETUPS[setup].small ? { turns: limits.turns } : {}) },
  });
  results.push(r);
  console.log(`${setup} ${SETUPS[setup].title}: ${r.accepted.met} of ${r.accepted.of} points met${r.evidence ? `, ${r.evidence.points.filter((p) => p.shown).length} of ${r.evidence.points.length} points of evidence shown` : ''}. ${path.join(dir, 'report.md')}`);
  if (live && r.error && !/^(late|stopped)$/.test(r.error.kind)) console.log(`  ${r.error.kind}: ${r.error.message}`);
};
// One after another, so that the runs do not take time from each other.
for (let n = 1; n <= times; n++) for (const s of setups) await one(s, n);
results.sort((a, b) => a.setup.localeCompare(b.setup));
if (results.length > 1) { const text = asComparison(results, { times, note: live ? '' : 'Building takes the simulated developers about 23 s for all parts together. A proposal, the plan, a review or an answer takes them between 0.3 and 1.2 s.' }); await fs.writeFile(path.join(out, 'comparison.md'), text); console.log(`\n${text}\n${path.join(out, 'comparison.md')}`); }
await checks.close();
server.close();
process.exit(results.every((r) => r.state === 'done') ? 0 : 1);

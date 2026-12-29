// A room for tests: a whole team with a project of its own in a temporary folder. The three developers are scripts, and
// everything else (the team, the messages, the copies of the project, the merging, the checks) is the real thing.
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Computers } from '../../link/computers.mjs';
import { Helper } from '../../link/helper.mjs';
import { Practice } from '../../agents/practice.mjs';
import { Team } from '../../team/team.mjs';
import { Tools } from '../../team/tools.mjs';
import { folder } from './folder.mjs';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Slow computers get more time. A test that works does not take longer because of it.
export const until = async (f, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await wait(10); } throw new Error('waited too long'); };
export const json = (o) => JSON.stringify(o);
export const TITLES = { antigravity: 'Antigravity', 'claude-code': 'Claude Code', codex: 'Codex' };
export const kindOf = (s) => s.text.split('\n')[0].replace(/^# /, '');
export const versions = (s) => [...s.text.matchAll(/^- (\S+) \(version (\w+),/gm)].map((m) => ({ path: m[1], version: m[2] }));
export const approve = (s, more = {}) => json({ status: 'APPROVED', reviewedFiles: versions(s), issues: [], checked: ['read it'], notChecked: [], ...more });
export const DONE = json({ requirements: [{ text: 'all', met: 'yes', proof: 'ran it' }], issues: [], summary: 'It is finished.', how_to_use: 'npm start' });

// play: { '<agent>': async (s, kind) => reply } on top of what a sensible developer would do.
export const PLAN = { summary: 'A small server and a page.', decisions: [{ title: 'Storage', decision: 'A JSON file', reason: 'simple' }], interfaces: [{ name: 'tasks API', owner: 'claude-code', content: 'GET /tasks gives a list' }], commands: { test: 'node --test' },
  tasks: [
    { id: 'T1', title: 'Server', kind: 'backend', owner: 'claude-code', goal: 'A server', files: ['server.js'], needs: [], uses: ['tasks API'], done_when: ['it answers'] },
    { id: 'T2', title: 'Page', kind: 'frontend', owner: 'antigravity', goal: 'A page', files: ['index.html'], needs: [], uses: ['tasks API'], done_when: ['it shows'] },
    { id: 'T3', title: 'Tests', kind: 'tests', owner: 'codex', goal: 'Tests', files: ['tests/'], needs: [], uses: ['tasks API'], done_when: ['they pass'] }] };
const sensible = {
  Proposal: (s) => json({ size: 'medium', understanding: 'tasks', approach: `${s.agent} way`, parts: [], agree_first: [], risks: [], strengths: 'x' }),
  Comparison: (s) => json({ best: s.agent === 'claude-code' ? 'codex' : 'claude-code', because: 'clear', take: [], objections: [] }),
  Plan: () => json(PLAN),
  'Final check': () => DONE,
};
async function sense(s, kind, plan) {
  if (sensible[kind]) return kind === 'Plan' && plan ? json(plan) : sensible[kind](s);
  if (/^Review/.test(kind)) return approve(s);
  if (/^Task (T\d+)/.test(kind)) { const id = kind.match(/T\d+/)[0], t = (plan || PLAN).tasks.find((x) => x.id === id); const f = t?.files[0] || `${id}.txt`; await s.write(f.endsWith('/') ? `${f}${id}.txt` : f, `${id} by ${s.agent}\n`); return `${id} is done.`; }
  return 'Fine.';
}

// Two computers that know each other: the main one, and "Studio", which lends its agents.
export async function studio({ dir, tools, agents, pace, waits = [20], start = true }) {
  const state = path.join(dir, 'main'), there = path.join(dir, 'studio');
  await Promise.all([state, path.join(there, 'state')].map((d) => fs.mkdir(d, { recursive: true })));
  const crew = { look: async () => agents.map((a) => ({ id: a.id, title: a.title, maker: 'practice', state: 'ready', hint: '', version: '1', plan: 'pro', pays: 'plan', usage: null })), agent: (id) => agents.find((a) => a.id === id) || null, models: async (id) => agents.find((a) => a.id === id).listModels(), test: async () => ({ ok: true, steps: [] }), paid: () => false };
  const computers = await Computers.open({ state, tools, name: 'MacBook', port: 0, pace, where: () => ['127.0.0.1'] });
  const open = () => Helper.open({ state: path.join(there, 'state'), lent: path.join(there, 'lent'), crew, home: there, simulHome: there, name: 'Studio', pace, waits });
  const r = { computers, helper: await open(), there, crew, again: async () => { r.helper = await open(); }, close: async () => { await r.helper.close(); await computers.close(); } };
  if (start) { await r.helper.join((await computers.invite()).line); await until(() => computers.agents().length); }
  return r;
}

// far: these agents work on another computer. Here that is a second home on this one, with a real line between them.
export async function room(t, play = {}, { files = {}, plan, agents = Object.keys(TITLES), far = [], settings = {}, dir, ...more } = {}) {
  dir ||= folder('work');
  const project = path.join(dir, 'project');
  await fs.mkdir(project, { recursive: true });
  for (const [p, t] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(project, p)), { recursive: true }); await fs.writeFile(path.join(project, p), t); }
  const turns = [];
  // For the scripts: they wait for what has to happen first, instead of a number of milliseconds.
  const here = { turns, begun: (re) => until(() => turns.some((x) => re.test(x.kind))), ended: (re) => until(() => turns.some((x) => re.test(x.kind) && x.to)), message: (f) => until(() => Object.values(here.state().messages).find(f)), wrote: (id, file) => until(() => fs.stat(path.join(dir, 'simul', 'work', id, file)).catch(() => null)) };
  let list = agents.map((id) => new Practice({ id, title: TITLES[id], play: async (s) => {
    const kind = kindOf(s), t = { agent: id, kind, from: Date.now(), text: s.text, brief: s.brief, conversation: s.session.id };
    turns.push(t);
    const { news } = s;
    s.news = (ms = 60000) => news(ms);
    try { const r = await play[id]?.(s, kind, here); return r ?? await sense(s, kind, plan); } finally { t.to = Date.now(); }
  } }));
  const tools = new Tools({ handlers: {} });
  const server = http.createServer((q, r) => tools.serve(q, r));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  tools.url = `http://127.0.0.1:${server.address().port}/mcp`;
  const two = far.length ? await studio({ dir, tools, agents: list.filter((a) => far.includes(a.id)) }) : null;
  if (two) list = list.map((a) => two.computers.agent(`${a.id}-on-studio`) || a);
  const team = await Team.open({ dir: path.join(dir, 'simul'), project, agents: list, tools, settings: { retryMs: [20, 20], liveMs: 150, askMs: 3000, ...settings }, checks: { run: async () => ({ skipped: true, why: 'no tests in this test' }) }, ...more });
  const state = here.state = () => team.store.state;
  here.team = team;
  let closed;
  const close = () => (closed ||= team.close().then(() => two?.close()).then(() => new Promise((r) => { server.close(r); server.closeAllConnections(); })));
  t.after(close);
  return { ...two, team, dir, project, turns, state, list, agents: Object.fromEntries(list.map((a) => [a.id, a])), out: (p) => fs.readFile(path.join(project, p), 'utf8').catch(() => null), close };
}
export const go = async (r, request = 'Build a task manager with a server, a page and tests.', mode = 'team') => { await r.team.start({ request, mode }); await r.team.finished; return r.state(); };


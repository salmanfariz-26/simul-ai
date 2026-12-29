// What the text of a turn is made of, and how much of it the conversation had already. The prompts say it themselves:
// as('changes', text) puts invisible marks around a piece, and open() takes them out again and counts. So the numbers
// come from the text that was really sent, and nothing is guessed from headings.
import { randomBytes } from 'node:crypto';

export const KINDS = {
  introduction: 'Who is in the team', rules: 'How the team works', request: 'What the user wants', project: 'The files of the project', proposals: 'Proposals', votes: 'What the others said about them', plan: 'The plan and the parts of the others',
  task: 'The task itself', settled: 'Interfaces, decisions and facts', messages: 'Messages', files: 'Which files were changed', changes: 'The changes themselves', tests: 'Results of tests', format: 'How to answer', instructions: 'What to do in this turn', tools: 'Descriptions of the tools', results: 'Answers of the tools',
};
// The stage of the work that a turn belongs to, by the words that say what the agent is doing.
const STAGES = [
  ['proposal', /^making a proposal/], ['comparison', /^comparing the proposals/], ['plan', /^(writing|correcting) the plan|^fitting in/], ['building', /^(building|bringing it together|taking over good ideas|solving a conflict|talking with)/], ['correction', /^fixing/],
  ['review', /^(reviewing|looking at the work|judging)/], ['final check', /^checking the whole project/], ['answering', /^(answering|helping)/], ['discussion', /./],
];
export const stageOf = (what) => STAGES.find(([, r]) => r.test(what || ''))?.[0] || 'other';

// The marks cannot come from outside: nobody else knows the key of this start.
const KEY = randomBytes(6).toString('hex'), FROM = `\uE000${KEY}`, TO = `\uE001${KEY}`, MARK = new RegExp(`\uE000${KEY}(\\w+)\uE002|\uE001${KEY}`, 'g');
export const as = (kind, text) => (text ? `${FROM}${kind}\uE002${text}${TO}` : '');

// The text without marks, and how many characters each kind has in it. The innermost mark counts.
export function open(marked) {
  const parts = {}, stack = ['instructions'];
  let text = '', last = 0;
  const add = (s) => { if (s) { text += s; parts[stack.at(-1)] = (parts[stack.at(-1)] || 0) + s.length; } };
  for (const m of String(marked).matchAll(MARK)) {
    add(marked.slice(last, m.index));
    if (m[1]) stack.push(m[1]); else if (stack.length > 1) stack.pop();
    last = m.index + m[0].length;
  }
  add(String(marked).slice(last));
  return { text, parts };
}

// The lines that one conversation has got. Short lines say nothing about a repetition, so they are left out.
export class Lines {
  constructor() { this.seen = new Set(); }
  // How many characters of this text were there before. From then on it counts as known.
  again(text) {
    let n = 0;
    for (const line of text.split('\n').map((l) => l.trim())) { if (line.length < 40) continue; if (this.seen.has(line)) n += line.length; else this.seen.add(line); }
    return n;
  }
}

// Where all the text of a run came from, by the stage of the work and by kind.
export function overhead(events) {
  const from = events.findLastIndex((e) => e.type === 'run'), run = events.slice(Math.max(0, from)), ends = run.filter((e) => e.type === 'turn-end'), stages = {}, kinds = {}, agents = {};
  const open = {};
  const all = { turns: 0, sent: 0, repeated: 0, tools: 0 };
  for (const e of run) {
    if (e.type === 'turn') open[`${e.agent} ${e.seat}`] = e.what;
    if (e.type !== 'turn-end' || !e.parts) continue;
    const stage = stageOf(open[`${e.agent} ${e.seat}`]), row = (stages[stage] ||= { turns: 0, sent: 0, repeated: 0, tools: 0, kinds: {} }), who = (agents[e.agent] ||= { turns: 0, sent: 0, repeated: 0, tools: 0 });
    const back = (e.parts.tools || 0) + (e.parts.results || 0);
    for (const x of [all, row, who]) { x.turns++; x.sent += e.sent; x.repeated += e.repeated || 0; x.tools += back; }
    for (const [k, n] of Object.entries(e.parts)) { kinds[k] = (kinds[k] || 0) + n; row.kinds[k] = (row.kinds[k] || 0) + n; }
  }
  return { ...all, stages, kinds, agents, known: ends.length > 0 && ends.every((e) => e.parts) };
}

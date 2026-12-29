// What a run may use, and what the rest of the work is likely to need. An agent decides by itself how much it reads and
// thinks, so nobody can know before a turn what it will cost. But earlier turns are known, and a turn that is likely to
// go beyond the limit does not start. The aim is never to be left with parts that are built and that nobody may bring
// together any more: before a new part begins, enough stays reserved for its review, for bringing it together and for the
// last check. Required reviews and tests are never left out to save something. When they do not fit, the work pauses.
import { kindOfTurn } from './measure.mjs';

export const BUDGET = {
  // How the tokens are divided, in percent. What a kind of work has not used yet is kept for it while it still lies ahead.
  shares: { planning: 10, building: 45, talking: 5, reviewing: 22, joining: 6, final: 12 },
  // From which percent on something changes: look at what is left to do, leave out what is optional, only what is needed,
  // and save everything. What still runs counts with what it is likely to need.
  steps: { look: 50, save: 70, needed: 85, end: 95 },
  // What a turn is likely to need when nobody has done one like it yet. The numbers of the three agents are the
  // middle of what they needed in the two real runs so far (29 December 2026). The one for talking and the one for
  // bringing parts together are careful guesses, because neither happened there in a turn of its own.
  guess: {
    planning: 21000, building: 42000, talking: 8000, reviewing: 29000, joining: 12000, final: 32000,
    'claude-code': { planning: 21000, building: 36000, reviewing: 27500 }, codex: { building: 29000 }, antigravity: { building: 61000, reviewing: 30000 },
  },
};
export const PHASES = Object.keys(BUDGET.shares);
const ORDER = ['look', 'save', 'needed', 'end'];
// Turns that make the work better, but without which it is complete too.
const OPTIONAL = /^(thinking about|comparing the proposals)/;

export const phaseOf = (what) => (/^(solving a conflict|bringing it together)/.test(what) ? 'joining' : /^checking the whole project/.test(what) ? 'final' : kindOfTurn({ what }) || 'talking');
// Other shares and steps, as the user wants them. Whatever they say, a review or a test that is required is never left out.
export function asked({ shares, steps } = {}) {
  const out = {}, all = (name, most, least, given) => Object.fromEntries(Object.entries(BUDGET[name]).map(([k, usual]) => {
    const x = given[k] === undefined || given[k] === '' ? usual : Number(given[k]);
    if (!(x >= least && x <= most)) throw new Error(`Each number of the budget has to be between ${least} and ${most}.`);
    return [k, x];
  }));
  if (shares) {
    out.shares = all('shares', 100, 0, shares);
    const sum = Object.values(out.shares).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 0.01) throw new Error(`The shares of the budget have to add up to 100 percent. Now they are ${sum}.`);
  }
  if (steps) {
    out.steps = all('steps', 100, 1, steps);
    if (ORDER.some((k, i) => i && out.steps[k] < out.steps[ORDER[i - 1]])) throw new Error('The percentages at which something changes have to rise from one to the next.');
  }
  return out;
}

// What a run has used, by kind of work, beside the share that each kind has. For the page.
export function divided(run) {
  const { tokens, shares } = run?.budget || {};
  if (!tokens || !shares) return [];
  return PHASES.map((phase) => { const l = run.history.filter((h) => h.to && phaseOf(h.what) === phase); return { phase, share: Math.round(tokens * shares[phase] / 100), used: l.reduce((n, h) => n + (h.fresh || 0), 0), turns: l.length }; });
}
const middle = (list) => { const l = [...list].sort((a, b) => a - b), n = l.length; return n % 2 ? l[(n - 1) / 2] : Math.round((l[n / 2 - 1] + l[n / 2]) / 2); };
export const say = (n) => Math.round(n).toLocaleString('en-US');
const about = (n) => say(Math.round(n / 1000) * 1000 || Math.round(n));

export class Budget {
  constructor(team) { this.team = team; }
  get own() { const b = this.team.settings.budget || {}; return Object.fromEntries(Object.keys(BUDGET).map((k) => [k, { ...BUDGET[k], ...b[k] }])); }
  get run() { return this.team.run; }
  get limit() { return this.run?.budget?.tokens || 0; }
  get most() { return this.run?.budget?.turns || 0; }
  get seats() { return Object.values(this.team.seats || {}).flatMap((s) => Object.values(s)); }
  get running() { return this.seats.filter((s) => s.plans); }

  // ---- what was used, and what is on its way ----

  // expected: what a running turn is likely to need altogether. Nobody knows it when it has used more than that already.
  get waiting() { return this.running.reduce((n, s) => n + Math.max(0, s.plans.tokens - s.used), 0); }
  // Parts that were given to somebody whose turn has not begun yet, because its folder is still being prepared.
  // A part whose turn is over, and whose files are only being saved, has used what it needs.
  starting(not = null) {
    const now = new Set(this.running.map((s) => s.task)), had = (t) => (this.run?.history || []).some((h) => h.task === t.id && h.seat === 'work' && h.from >= t.began);
    return this.team.board.all.filter((t) => t.id !== not && t.state === 'RUNNING' && t.stage !== 'check' && !t.wip && !now.has(t.id) && !had(t));
  }
  needs(tasks) { return tasks.reduce((n, t) => n + this.guess('building', t.owner).tokens, 0); }
  get committed() { return this.team.spent() + this.waiting + this.needs(this.starting()); }
  used(phase) { return (this.run?.history || []).filter((h) => h.to && phaseOf(h.what) === phase).reduce((n, h) => n + (h.fresh || 0), 0) + this.running.filter((s) => s.plans.phase === phase).reduce((n, s) => n + Math.max(s.used, s.plans.tokens), 0); }

  // What a turn of this kind is likely to need. from: where that is known from.
  guess(phase, agent) {
    const { team } = this, { guess } = this.own, family = team.family(agent), done = (this.run?.history || []).filter((h) => h.to && h.status === 'done' && h.fresh && phaseOf(h.what) === phase), mine = done.filter((h) => h.agent === agent);
    if (mine.length) return { tokens: middle(mine.map((h) => h.fresh || 0)), from: 'run', n: mine.length };
    const before = team.history?.spent?.(family, phase) || [];
    if (before.length) return { tokens: middle(before), from: 'before', n: before.length };
    return { tokens: guess[family]?.[phase] ?? guess[phase], from: 'table', n: 0 };
  }
  usual(phase, not = []) { const l = this.team.agents.filter((a) => !not.includes(a.id)); return middle((l.length ? l : this.team.agents).map((a) => this.guess(phase, a.id).tokens)); }

  // ---- what still lies ahead ----

  // Parts that were begun and still need a review. The one that is being reviewed right now is counted as running.
  open(more = []) {
    const { state, board, agents } = this.team;
    if (agents.length < 2) return [];
    const now = new Set(this.running.filter((s) => s.plans.phase === 'reviewing').map((s) => s.task));
    return board.all.filter((t) => (more.includes(t.id) || t.began) && !t.merged && t.review !== false && !now.has(t.id) && !/^(VERIFIED|PENDING|FAILED|CANCELLED|SKIPPED)$/.test(state.tasks[t.id].state));
  }
  get last() { const { board } = this.team; return board.all.length > 1 && !this.run.result && !this.running.some((s) => s.plans.phase === 'final'); }

  // What has to stay when a new part begins: what the user keeps for each kind of work, and at least what the parts that
  // were begun are likely to need. bare: only the second. That is enough when nothing else is being done, because then
  // waiting would save nothing.
  kept(more = [], bare = false) {
    const { shares } = this.own, share = (k) => (bare ? 0 : Math.max(0, this.limit * shares[k] / 100 - this.used(k))), reviews = this.open(more), several = this.team.board.all.length > 1;
    return {
      reviewing: this.team.agents.length > 1 && this.team.board.all.some((t) => !t.merged && t.review !== false) ? Math.max(share('reviewing'), reviews.reduce((n, t) => n + this.usual('reviewing', [t.owner]), 0)) : 0,
      joining: several ? share('joining') : 0, talking: several ? share('talking') : 0, final: this.last ? Math.max(share('final'), this.usual('final')) : 0,
    };
  }

  // How many turns there would be when this part begins too, and everything that was begun is finished.
  turnsFor(t) { return this.run.turns + this.starting(t.id).length + 1 + this.open([t.id]).length + (this.last ? 1 : 0); }

  // Whether this part may begin now, so that it can also be finished.
  may(t, agent, alone = false) {
    const { limit, most, run } = this;
    if (most && this.turnsFor(t) > most) return false;
    return !limit || this.committed + (t.stage === 'check' && t.commit ? 0 : this.guess('building', agent).tokens) + Object.values(this.kept([t.id], alone)).reduce((a, b) => a + b, 0) <= limit;
  }

  // Before several agents think about the same thing, whether that fits beside the work itself.
  room(phase, turns) {
    if (!this.limit) return true;
    const { shares } = this.own, rest = PHASES.filter((k) => k !== phase).reduce((n, k) => n + shares[k], 0);
    return this.committed + turns * this.usual(phase) <= this.limit * (1 - rest / 100);
  }

  // Asked right before a turn begins: 'go', 'skip' (it is not needed), 'wait' (what runs now may need less than expected)
  // or 'pause' (the user has to allow more).
  admit(seat, what) {
    const { limit, team } = this, phase = phaseOf(what), g = this.guess(phase, seat.agent.id), taken = team.spent() + this.waiting + this.needs(this.starting(seat.task));
    if (OPTIONAL.test(what) && this.at('save')) return 'skip';
    if (limit && taken + g.tokens > limit) {
      if (OPTIONAL.test(what)) return 'skip';
      if (this.running.length || team.testing) return 'wait';
      this.pause('tokens', `${seat.agent.title} would need about ${about(g.tokens)} for ${what || 'the next step'}, and ${about(Math.max(0, limit - taken))} are left.`);
      return 'pause';
    }
    seat.plans = { phase, ...g };
    return 'go';
  }

  // No part can begin any more, and nothing else runs.
  short(tasks) {
    const { limit, most, run, team } = this, t = tasks[0], turns = most && this.turnsFor(t) > most, names = tasks.map((x) => `${x.id} ${x.title}`).join(', ');
    this.pause(turns ? 'turns' : 'tokens', turns ? `${names} could be begun, but not finished: a review and the last check need turns too, and ${most - run.turns} are left.` : `${names} could be begun, but not finished: building it takes about ${about(this.guess('building', t.owner).tokens)}, and about ${about(Object.values(this.kept([t.id], true)).reduce((a, b) => a + b, 0))} are needed for its review and for the last check. ${about(Math.max(0, limit - this.committed))} are left.`);
    return team.gate();
  }
  pause(over, why) { if (this.run?.state === 'running') this.team.store.add('run-state', { state: 'paused', why: 'budget', over, text: `The budget of ${say(this.run.budget[over])} ${over} does not reach for the next step. ${why} Allow more to go on.` }); this.team.tidy(); }

  // ---- step by step ----

  get percent() { const { limit, most } = this; return Math.max(limit ? this.committed * 100 / limit : 0, most ? this.run.turns * 100 / most : 0); }
  at(step) { return !!this.run && this.percent >= this.own.steps[step]; }

  // What the rest of the work is likely to need, piece by piece. Corrections are not in it, because nobody knows them.
  forecast() {
    const { team, run } = this, { board } = team, list = [], add = (what, tokens) => list.push({ what, tokens });
    if (!run) return { tokens: 0, turns: 0, list };
    if (!board.all.length && !run.result) add('the plan', this.usual('planning'));
    const open = new Set(this.open().map((t) => t.id));
    for (const t of board.all) {
      if (t.merged || /^(CANCELLED|SKIPPED)$/.test(t.state)) continue;
      const now = this.running.some((s) => s.task === t.id && s.plans.phase === 'building'), built = (t.stage === 'check' && t.commit) || (!now && t.state === 'RUNNING' && !this.starting().includes(t));
      if (!built && !now) add(`${t.wip || t.commit ? 'finishing' : 'building'} ${t.id}`, this.guess('building', t.owner).tokens);
      if (t.review !== false && team.agents.length > 1 && (open.has(t.id) || !t.began || t.state === 'FAILED' || t.state === 'READY')) add(`the review of ${t.id}`, this.usual('reviewing', [t.owner]));
    }
    if (this.last) add('the last check of everything', this.usual('final'));
    return { tokens: list.reduce((n, x) => n + x.tokens, 0), turns: list.length, list };
  }

  // Looked at whenever something was used. Every step happens once for each budget that the user gave.
  look() {
    const { team, run, limit, most } = this;
    if (run?.state !== 'running' || (!limit && !most)) return;
    const key = `${limit}/${most}`, percent = this.percent, { steps } = this.own;
    for (const step of ORDER) {
      // Before there is a plan nobody knows how much work is left.
      if (percent < steps[step] || (step === 'look' && !team.board.all.length) || run.steps.some((s) => s.step === step && s.key === key)) continue;
      const f = this.forecast(), left = limit ? Math.max(0, limit - this.committed) : null;
      team.store.add('budget-step', { step, key, percent: Math.round(percent), spent: team.spent(), committed: this.committed, forecast: f, left, turnsLeft: most ? most - run.turns : null });
      if (step === 'look' && limit) team.tell(`${Math.round(percent)}% of the budget is used or taken by what runs now. The rest of the work needs about ${about(f.tokens)} tokens, and ${about(left)} are left, so it ${f.tokens <= left ? 'is likely to fit' : 'is not likely to fit'}.`, { level: f.tokens <= left ? 'info' : 'warn' });
      if (step === 'save') team.tell('From now on optional discussions are left out, to save tokens and turns. Reviews and tests stay as they are.');
      if (step === 'end') team.ending();
    }
  }
}

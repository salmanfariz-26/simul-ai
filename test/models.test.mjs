// Which model was asked for, which one the program is set to, and which one really answered. These are different things,
// and what nobody told stays unknown.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cleanNeed, identify, meets, needText, sameModel } from '../agents/models.mjs';
import { factsOf, identities, turnModel, unsure } from '../team/identity.mjs';
import { empty, reduce } from '../team/state.mjs';
import { go, PLAN, room } from './fakes/team.mjs';

const who = (id) => { const { maker, family } = identify(id); return `${maker} ${family}`; };

test('a name tells the maker and the family, two different things', () => {
  assert.deepEqual(['gemini-3.1-pro', 'Gemini 3 Flash', 'gemma-3', 'claude-opus-5-6', 'opus', 'gpt-5.5-codex', 'gpt-oss-120b', 'o4-mini', 'grok-code'].map(who),
    ['google gemini', 'google gemini', 'google gemma', 'anthropic claude', 'anthropic claude', 'openai gpt', 'openai gpt', 'openai reasoning', 'other other']);
  assert.deepEqual(['gemini-77-something-new', 'claude-newname-9', 'gpt-12-xyz', 'o9'].map(who), ['google gemini', 'anthropic claude', 'openai gpt', 'openai reasoning'], 'a new version needs no change here');
});

test('a name that is not known stays unknown, and is never guessed from a word inside of it', () => {
  for (const id of ['unlisted-v1', '', undefined, null, 'fast-gemini-clone', 'not-claude', 'my-gpt-5', 'geminix-1', 'best']) assert.equal(who(id), 'unknown unknown', String(id));
});

test('the address in front of a name counts too, and a contradiction makes it unknown', () => {
  assert.deepEqual(['models/gemini-3-pro', 'google/gemma-3', 'us.anthropic.claude-opus-5-6', 'openai/new-thing-1', 'openai/claude-x'].map(who), ['google gemini', 'google gemma', 'anthropic claude', 'openai unknown', 'unknown unknown']);
});

test('what an agent must have: any model, a maker, a family, or exactly one', () => {
  const of = (need, ...ids) => ids.map((id) => meets(need, id));
  assert.deepEqual(of({}, 'gemini-3', 'unlisted-v1', ''), [true, true, null], 'any, but it has to be told');
  assert.deepEqual(of({ maker: 'openai' }, 'gpt-5.5', 'o4-mini', 'openai/new-1', 'claude-x', 'unlisted-v1'), [true, true, true, false, null]);
  assert.deepEqual(of({ families: ['gemini'] }, 'gemini-3', 'gemma-3', 'google/new-1', 'claude-x', 'grok-4', 'unlisted-v1'), [true, false, null, false, false, null]);
  assert.deepEqual(of({ maker: 'openai', families: ['gpt'] }, 'gpt-5.5', 'o4-mini'), [true, false]);
  assert.deepEqual(of({ model: 'gemini-3-pro' }, 'gemini-3-pro', 'Gemini 3 Pro', 'gemini-3-pro-preview', 'gemini-3-flash'), [true, true, false, false]);
  assert.deepEqual([{}, { maker: 'openai' }, { families: ['gemini'] }, { maker: 'openai', families: ['gpt', 'reasoning'] }, { model: 'gpt-5.5' }].map(needText), ['any model', 'a model of OpenAI', 'a Gemini model', 'a GPT model or an OpenAI reasoning model', 'exactly the model "gpt-5.5"']);
});

test('what the page sends as a requirement is checked', () => {
  assert.deepEqual([null, { maker: 'openai', families: ['gpt'] }, {}, { model: ' gpt-5.5 ' }].map(cleanNeed), [null, { maker: 'openai', families: ['gpt'] }, {}, { model: 'gpt-5.5' }]);
  for (const bad of ['x', [], { maker: 'nobody' }, { maker: 'unknown' }, { families: ['nothing'] }, { families: 'gpt' }, { model: '--danger' }, { model: 5 }, { maker: 'openai', families: ['claude'] }]) assert.throws(() => cleanNeed(bad), /requirement|model/i, JSON.stringify(bad));
});

// true: the same, or what a short name stands for. false: another one. null: the names do not settle it.
const compare = (wanted, ...has) => has.map((x) => sameModel(wanted, x));

test('the same model can have a short name, a date, or a size of its memory', () => {
  assert.ok(sameModel('opus', 'claude-opus-5-6') && sameModel('claude-opus-5-6[1m]', 'claude-opus-5-6') && sameModel('claude-haiku-5-5', 'claude-haiku-5-5-20261001') && sameModel('Gemini 3 Flash', 'gemini-3-flash') && sameModel('default', 'claude-opus-5-6'));
  assert.deepEqual([sameModel('opus', 'claude-sonnet-5-6'), sameModel('gpt-5.5', 'gpt-5.5-mini'), sameModel('gemini-3-pro', 'gemini-3-flash')], [false, false, false]);
});

// The cases that the independent review of 0.6.1 asked for.
test('a release with a date is another one than the release of another day', () => {
  assert.deepEqual(compare('gemini-3-pro-20260101', 'gemini-3-pro-20260101', 'gemini-3-pro-20260201', 'Gemini 3 Pro 20260101'), [true, false, true]);
  assert.deepEqual(compare('gpt-5.5-2026-04-01', 'gpt-5.5-2026-04-01', 'gpt-5.5-2026-05-01', 'gpt-5.5-20260401'), [true, false, true], 'the way in which OpenAI writes a date');
  assert.deepEqual(compare('claude-haiku-5-5-20261001', 'claude-haiku-5-5@20261001', 'claude-haiku-5-5@20261101'), [true, false], 'the way in which Google Cloud writes it');
  assert.deepEqual([meets({ model: 'gemini-3-pro-20260101' }, 'gemini-3-pro-20260101'), meets({ model: 'gemini-3-pro-20260101' }, 'gemini-3-pro-20260201')], [true, false]);
  assert.deepEqual(compare('new-model-99999999', 'new-model-99999999', 'new-model-99999998', 'new-model'), [true, false, false], 'eight digits that are no day belong to the name');
});

test('a name without a date stands for each release, but does not prove a certain one', () => {
  assert.equal(sameModel('gemini-3-pro', 'gemini-3-pro-20260201'), true);
  assert.equal(sameModel('gemini-3-pro-20260101', 'gemini-3-pro'), null, 'which release answered was not said');
  assert.deepEqual([meets({ model: 'gemini-3-pro' }, 'gemini-3-pro-20260201'), meets({ model: 'gemini-3-pro-20260101' }, 'gemini-3-pro')], [true, null]);
  assert.deepEqual(compare('gemini-3-pro-20260101', 'gemini-3-flash', 'gemini-3-pro-preview'), [false, false]);
});

test('short names count only as far as their makers document them', () => {
  assert.deepEqual(compare('opus', 'claude-opus-5-6', 'claude-opus-5-5-20260901', 'claude-sonnet-5-6', 'gpt-5.5'), [true, true, false, false]);
  assert.deepEqual([...compare('opus[1m]', 'claude-opus-5-6'), ...compare('best', 'claude-opus-5-6', 'claude-sonnet-5-6'), ...compare('opusplan', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5')], [true, true, false, true, true, false]);
  assert.deepEqual(compare('gemini-flash-latest', 'gemini-3.6-flash', 'gemini-4-flash-preview', 'gemini-3.6-flash-lite', 'gemini-3-pro'), [true, true, false, false]);
  assert.deepEqual(compare('claude-3-5-sonnet-latest', 'claude-3-5-sonnet-20241022', 'claude-3-7-sonnet-20250219'), [true, false], 'the version in a short name counts');
  assert.deepEqual(compare('mistral', 'mistral:latest', 'mistral:7b'), [true, false], 'Ollama adds this to a name without a tag');
  assert.deepEqual(compare('mini', 'gpt-5.5-mini'), [false], 'a word out of a name is no short name');
  assert.equal(sameModel('claude-opus-5-6', 'opus'), null, 'a program that only says the short name does not say which one it is');
  assert.equal(sameModel('claude-sonnet-5-6', 'opus'), false);
  assert.deepEqual([meets({ model: 'opus' }, 'claude-opus-5-6'), meets({ model: 'opus' }, 'claude-sonnet-5-6'), meets({ model: 'default' }, 'claude-opus-5-6')], [true, false, null]);
  assert.match(needText({ model: 'opus' }), /"opus" stands for/);
});

test('the maker in front of a name does not make it another model', () => {
  assert.deepEqual(compare('claude-haiku-4-5-20251001', 'anthropic/claude-haiku-4-5-20251001', 'us.anthropic.claude-haiku-4-5-20251001-v1:0', 'us.anthropic.claude-haiku-4-5-20250901-v1:0'), [true, true, false]);
  assert.deepEqual(compare('models/gemini-3-pro', 'gemini-3-pro', 'publishers/google/models/gemini-3-pro', 'google/gemini-3-flash'), [true, true, false]);
  assert.deepEqual(compare('openai/new-1', 'openai/new-1', 'google/new-1', 'new-1'), [true, false, null], 'whose "new-1" is, nobody said');
  assert.equal(sameModel('openai/claude-x', 'claude-x'), null);
});

test('models that nobody knows are compared by their whole name, and nothing is no answer', () => {
  assert.deepEqual(compare('unlisted-v1', 'unlisted-v1', 'unlisted-v2'), [true, false]);
  assert.deepEqual([sameModel('gemini-3-pro', ''), meets({ model: 'gemini-3-pro' }, ''), meets({ model: 'gemini-3-pro' }, 'unlisted-v1')], [null, null, false]);
  assert.deepEqual(['gemini-3-pro', 'gemma-3'].map((x) => meets({ maker: 'google', model: 'gemma-3' }, x)), [false, true], 'one maker, two families');
});

const turn = (x) => turnModel({ program: 'codex', wanted: '', configured: '', told: false, model: null, ...x });

test('each way of knowing a model has a name of its own', () => {
  const of = (x) => turn(x).state;
  assert.equal(of({}), 'unknown');
  assert.equal(of({ model: { id: 'gpt-a', from: 'setting' } }), 'requested', 'only what simul ai asked for');
  assert.equal(of({ model: { id: 'gpt-a', from: 'setting' }, told: true }), 'configured', 'the program says that it is set to it');
  assert.equal(of({ model: { id: 'gpt-a', from: 'call' }, told: true }), 'called', 'the program names it for each call, but would not notice another answer');
  assert.equal(of({ model: { id: 'gpt-a', from: 'program' } }), 'reported');
  assert.equal(of({ model: { id: 'gpt-a', from: 'answer' } }), 'observed');
  assert.equal(of({ wanted: 'gpt-b', model: { id: 'gpt-a', from: 'answer' } }), 'fallback');
  assert.equal(of({ model: { id: 'gpt-a', from: 'program', set: 'gpt-b' } }), 'fallback');
});

// The cases that the independent review of 0.6.0 asked for. verified: true, false for a wrong model, null when nobody knows.
test('a turn is verified only when the maker, the family and the way of knowing are all established', () => {
  const agy = (id, from = 'program', more = {}) => { const t = turn({ program: 'antigravity', model: id === null ? null : { id, from }, ...more }); return [t.maker, t.family, t.verified]; };
  assert.deepEqual(agy('unlisted-v1'), ['unknown', 'unknown', null], 'a maker and a name that nobody knows');
  assert.deepEqual(agy(''), ['unknown', 'unknown', null], 'an empty name');
  assert.deepEqual(agy(null), ['unknown', 'unknown', null], 'nothing was said');
  assert.deepEqual(agy('google/new-line-1'), ['google', 'unknown', null], 'the right maker, but a family that nobody knows');
  assert.deepEqual(agy('gemma-3'), ['google', 'gemma', false], 'the right maker and the wrong family');
  assert.deepEqual(agy('claude-sonnet-5-6'), ['anthropic', 'claude', false], 'a wrong maker');
  assert.deepEqual(agy('grok-4'), ['other', 'other', false], 'somebody else');
  assert.deepEqual(agy('gemini-4-pro', 'setting', { told: true }), ['google', 'gemini', null], 'only set, and never seen at work');
  assert.deepEqual(agy('gemini-4-pro', 'call', { told: true }), ['google', 'gemini', null], 'asked for in each call, but the answer was not named');
  assert.deepEqual(agy('gemini-4-pro', 'program'), ['google', 'gemini', true]);
  assert.deepEqual(agy('gemini-4-pro', 'answer'), ['google', 'gemini', true]);
  assert.deepEqual([turn({ model: { id: 'openai/new-1', from: 'program' } }).met, turn({ model: { id: 'openai/new-1', from: 'program' } }).verified], [true, null], 'Codex may use it, but nobody can call it established');
  assert.equal(turn({ program: 'antigravity', wanted: 'unlisted-v1', model: { id: 'unlisted-v1', from: 'answer' } }).verified, null, 'that it was asked for does not tell whose it is');
  assert.equal(turn({ program: 'antigravity', wanted: 'claude-sonnet-5-6', model: { id: 'claude-sonnet-5-6', from: 'answer' } }).verified, true, 'the user chose this one');
  assert.equal(turn({ program: 'antigravity', need: { families: ['gemini'] }, wanted: 'claude-sonnet-5-6', model: { id: 'claude-sonnet-5-6', from: 'answer' } }).verified, false, 'what must be counts more than what was chosen');
});

test('another model in the middle of a turn is seen, also when the first one comes back', () => {
  const t = turn({ program: 'claude-code', configured: 'claude-opus-5-6', told: true, model: { id: 'claude-opus-5-6', from: 'answer', ids: ['claude-opus-5-6', 'claude-haiku-5-5'] } });
  assert.deepEqual([t.state, t.verified, t.ids], ['fallback', false, ['claude-opus-5-6', 'claude-haiku-5-5']]);
});

test('how sure it is does not hide behind a change of the model', () => {
  assert.deepEqual(['answer', 'program', 'call', 'setting'].map((from) => turn({ model: { id: 'gpt-a', from }, told: true }).sure), ['high', 'medium', 'low', 'low']);
  assert.equal(turn({}).sure, 'none');
  assert.deepEqual([turn({ wanted: 'gpt-b', model: { id: 'gpt-a', from: 'answer' } }).state, turn({ wanted: 'gpt-b', model: { id: 'gpt-a', from: 'answer' } }).sure], ['fallback', 'high']);
});

test('strict: what it promises', () => {
  const no = (x) => unsure({ title: 'Antigravity', program: 'antigravity', model: null, ...x });
  const say = (id, from = 'program') => ({ model: { id, from } });
  assert.equal(no(say('gemini-4-pro')), '');
  assert.match(no(say('unlisted-v1')), /a Gemini model.*unlisted-v1.*not known/is);
  assert.match(no(say('gemma-3')), /a Gemini model.*gemma-3/s);
  assert.match(no(say('google/new-line-1')), /not known/i);
  assert.match(no(say('')), /did not say which model/);
  assert.equal(no({ ...say('unlisted-v1'), need: {} }), '', 'you allowed any model');
  assert.match(no({ need: {} }), /did not say which model/, 'any model, but one that is told');
  assert.equal(no({ ...say('unlisted-v1'), need: { model: 'unlisted-v1' } }), '', 'you asked for exactly this one');
  assert.match(no({ configured: 'unlisted-v1', told: true, before: true }), /not known/i, 'stopped before anything is asked');
  assert.equal(no({ before: true }), '', 'a program that names its model only with its first sign of life may begin');
});

test('another release than the one that was asked for is a wrong model, and an unnamed release is not checked', () => {
  const wanted = 'gemini-3-pro-20260101', of = (id, x = {}) => turn({ program: 'antigravity', wanted, model: { id, from: 'program' }, ...x });
  assert.deepEqual([of(wanted), of('gemini-3-pro-20260201'), of('gemini-3-pro')].map((t) => [t.state, t.verified]), [['reported', true], ['fallback', false], ['reported', null]]);
  const no = (id, x = {}) => unsure({ title: 'Antigravity', program: 'antigravity', wanted, model: { id, from: 'program' }, ...x });
  assert.equal(no(wanted), '');
  assert.match(no('gemini-3-pro-20260201'), /should use "gemini-3-pro-20260101", but.*"gemini-3-pro-20260201"/);
  assert.match(no('gemini-3-pro'), /does not say which release/);
  assert.match(no('gemini-3-pro', { wanted: '', need: { model: wanted } }), /does not say which release/);
  assert.match(no('gemini-3-pro-20260201', { wanted: '', need: { model: wanted } }), /should use exactly the model "gemini-3-pro-20260101", but/);
});

const state = (turns) => {
  const s = empty(); let at = 0;
  const add = (type, e) => reduce(s, { type, at: at += 10, ...e });
  add('team', { agents: ['antigravity', 'claude-code', 'codex'].map((id) => ({ id, title: id })) }); add('run', { id: 1 });
  for (const [agent, e] of turns) { add('turn', { agent, seat: 'work', what: 'building' }); add('turn-end', { agent, seat: 'work', status: 'done', ...e }); }
  return s;
};

test('the models of a run: what was asked for, what answered, and a change in between', () => {
  const a = { model: { id: 'gpt-5.5', from: 'program' }, wanted: 'gpt-5.5', configured: 'gpt-5.5', told: true };
  const r = identities(state([['codex', a], ['codex', { ...a, model: { id: 'gpt-5.4', from: 'program', set: 'gpt-5.5' } }], ['antigravity', { model: { id: 'gemini-3-pro', from: 'setting' }, configured: 'gemini-3-pro', told: true }]]));
  const codex = r.agents.find((x) => x.id === 'codex'), agy = r.agents.find((x) => x.id === 'antigravity');
  assert.deepEqual([codex.requested, codex.configured, codex.reported, codex.observed, codex.state, codex.turns], ['gpt-5.5', 'gpt-5.5', ['gpt-5.5', 'gpt-5.4'], [], 'fallback', { reported: 1, fallback: 1 }]);
  assert.deepEqual([agy.requested, agy.configured, agy.reported, agy.state, agy.maker, agy.family, agy.verified], ['', 'gemini-3-pro', [], 'configured', 'google', 'gemini', null]);
  assert.equal(r.agents.find((x) => x.id === 'claude-code').state, 'unknown');
  assert.deepEqual(r.same, []);
});

test('a release that changes in the middle of the work stays visible', () => {
  const day = (id) => ['antigravity', { wanted: 'gemini-3-pro-20260101', model: { id, from: 'program' } }], a = identities(state([day('gemini-3-pro-20260101'), day('gemini-3-pro-20260201'), day('gemini-3-pro-20260101')])).agents.find((x) => x.id === 'antigravity');
  assert.deepEqual([a.verified, a.state, a.wrong.map((x) => [x.turn, x.id])], [false, 'fallback', [[2, 'gemini-3-pro-20260201']]]);
  assert.deepEqual(a.models.map((m) => [m.id, m.turns, m.verified]), [['gemini-3-pro-20260101', 2, true], ['gemini-3-pro-20260201', 1, false]]);
});

test('two apps that ended up with models of one maker are told', () => {
  const r = identities(state([['claude-code', { model: { id: 'claude-opus-5-6', from: 'answer' } }], ['antigravity', { model: { id: 'claude-sonnet-5-6', from: 'setting' }, told: true }]]));
  assert.deepEqual(r.same, [{ maker: 'anthropic', agents: ['antigravity', 'claude-code'] }]);
  assert.equal(r.agents.find((x) => x.id === 'antigravity').verified, false);
});

test('a wrong or unknown model stays visible when the right one works later', () => {
  const gem = (id, from = 'program') => ['antigravity', { model: { id, from } }], of = (...turns) => identities(state(turns)).agents.find((x) => x.id === 'antigravity');
  const wrong = of(gem('gemma-3'), gem('gemini-4-pro'), gem('gemini-4-pro'));
  assert.deepEqual([wrong.verified, wrong.maker, wrong.family], [false, 'google', '']);
  assert.deepEqual(wrong.models.map((m) => [m.id, m.family, m.turns, m.verified]), [['gemma-3', 'gemma', 1, false], ['gemini-4-pro', 'gemini', 2, true]]);
  assert.deepEqual(wrong.wrong.map((x) => [x.turn, x.id]), [[1, 'gemma-3']]);
  assert.equal(of(gem('unlisted-v1'), gem('gemini-4-pro')).verified, null, 'unknown is not wrong');
  assert.equal(of(gem('gemini-4-pro'), gem('gemini-4-flash')).verified, true, 'two models that are both allowed');
  assert.equal(of(gem('gemini-4-pro'), ['antigravity', { status: 'failed', model: { id: 'gemini-4-pro', from: 'setting' } }]).verified, true, 'a turn in which no model answered proves nothing against it');
  assert.equal(identities(state([])).agents[0].verified, null, 'nobody worked');
});

test('a helper that the program started by itself has to be what is needed too', () => {
  const t = (helpers) => turn({ program: 'antigravity', model: { id: 'gemini-4-pro', from: 'call', helpers }, told: true });
  assert.deepEqual([t(['gemini-4-flash']).met, t(['gemini-4-flash']).state, t(['claude-opus-5-6']).verified, t(['unlisted-v1']).met], [true, 'called', false, null]);
  const a = identities(state([['antigravity', { model: { id: 'gemini-4-pro', from: 'call', helpers: ['claude-opus-5-6'] }, told: true }]])).agents.find((x) => x.id === 'antigravity');
  assert.deepEqual([a.models.map((m) => [m.id, m.verified]), a.wrong.length], [[['gemini-4-pro', null], ['claude-opus-5-6', false]], 1]);
});

test('what the page and the report show about an agent: every way of knowing in a row of its own', () => {
  const facts = (list, id) => { const x = identities(state(list)); return Object.fromEntries(factsOf(x.agents.find((a) => a.id === id), x.fallbacks).map((f) => [f.name, f])); };
  const agy = facts([['antigravity', { configured: 'gemini-4-neon', told: true, model: { id: 'gemini-4-neon', from: 'call' } }]], 'antigravity');
  assert.deepEqual(Object.entries(agy).map(([k, f]) => `${k}: ${f.value}`), ['Must be: a Gemini model', 'Asked for: its own default', 'Set to: gemini-4-neon', 'Named for its calls: gemini-4-neon', 'Told by its program: not told', 'Named in the answers: not told',
    'Family: Gemini', 'Manufacturer: Google', 'How sure: low, nobody named the model that answered', 'Changes: none seen', 'Checked: could not be checked']);
  assert.equal(agy.Checked.tone, 'wait', 'neither right nor wrong');
  const bad = facts([['antigravity', { model: { id: 'gemma-3', from: 'program' } }], ['antigravity', { model: { id: 'gemini-4-neon', from: 'program' } }]], 'antigravity');
  assert.deepEqual([bad.Checked.tone, bad.Family.value, bad.Changes.value], ['bad', 'Gemma and Gemini', 'nobody told one, but 2 models worked']);
  assert.match(bad.Checked.value, /no, in 1 of 2 turns.*turn 1.*gemma-3 instead of a Gemini model/);
  const good = facts([['claude-code', { model: { id: 'claude-opus-5-6', from: 'answer' } }]], 'claude-code');
  assert.deepEqual([good.Checked.value, good.Checked.tone], ['yes, in every turn', 'good']);
  const odd = facts([['codex', { model: { id: 'unlisted-v1', from: 'program' } }]], 'codex');
  assert.deepEqual([odd.Family.value, odd.Manufacturer.value, odd.Checked.value, odd.Checked.tone], ['unknown', 'unknown', 'could not be checked', 'wait']);
  const none = facts([], 'codex');
  assert.deepEqual([none.Checked.value, none['How sure'].value], ['it did not work', 'none, no model was named']);
});

test('the requirement of each turn is the one that held at that time', () => {
  const r = identities(state([['antigravity', { model: { id: 'claude-opus-5-6', from: 'answer' }, need: {} }], ['antigravity', { model: { id: 'gemini-4-pro', from: 'answer' }, need: { families: ['gemini'] } }]])).agents.find((x) => x.id === 'antigravity');
  assert.deepEqual([r.verified, r.need], [true, 'any model, then a Gemini model']);
});

// The scripts of the tests say which model they are, like a real program does.
const as = (id, from, set) => (s) => { s.session.model = set || id; s.session.told = true; s.session.worked(id, from, set || id); };
const OWN = { antigravity: as('gemini-3-pro', 'program'), 'claude-code': as('claude-opus-5-6', 'answer'), codex: as('gpt-5.5', 'program') };
const play = (more = {}) => Object.fromEntries(Object.entries({ ...OWN, ...more }).map(([k, f]) => [k, async (s, kind) => { f(s, kind); return undefined; }]));

describe('in a team', { concurrency: 3 }, () => {
test('a service that answers with another model is told and written down', async (t) => {
  const r = await room(t, play({ codex: as('gpt-5.4', 'program', 'gpt-5.5') }), { plan: PLAN, settings: { models: { codex: 'gpt-5.5' } } }), s = await go(r);
  assert.equal(s.run.state, 'done');
  assert.deepEqual(s.run.fallbacks.map((f) => [f.agent, f.from, f.to, f.by]), [['codex', 'gpt-5.5', 'gpt-5.4', 'service']], 'once, and not for every turn');
  assert.ok(s.log.some((l) => l.level === 'warn' && /Codex.*gpt-5\.5.*gpt-5\.4/.test(l.text)));
});

test('an app that answers with the model of another maker is told, and so are two apps with the same one', async (t) => {
  const r = await room(t, play({ antigravity: as('claude-sonnet-5-6', 'program') }), { plan: PLAN }), s = await go(r);
  assert.equal(s.run.state, 'done');
  assert.ok(s.log.some((l) => /Antigravity and Claude Code.*Anthropic/.test(l.text)), JSON.stringify(s.log.map((l) => l.text)));
});

test('usually the work goes on with a wrong or unknown model, and the user is told', async (t) => {
  const r = await room(t, play({ antigravity: as('gemma-3', 'program'), codex: as('unlisted-v1', 'program') }), { plan: PLAN }), s = await go(r), said = s.log.filter((l) => l.level === 'warn').map((l) => l.text).join('\n');
  assert.equal(s.run.state, 'done', s.run.text);
  assert.match(said, /Antigravity should use a Gemini model.*gemma-3/);
  assert.match(said, /Codex.*unlisted-v1.*cannot tell/);
  const { agents } = identities(s), of = (id) => agents.find((a) => a.id === id).verified;
  assert.deepEqual(['antigravity', 'claude-code', 'codex'].map(of), [false, true, null]);
});

test('the user decides what a model has to be', async (t) => {
  const r = await room(t, play({ antigravity: as('gemma-3', 'program'), codex: as('o4-mini', 'program') }), { plan: PLAN, settings: { strictModels: true, needs: { antigravity: { maker: 'google' }, codex: { families: ['gpt'] } } } }), s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.deepEqual([s.agents.antigravity.state, s.agents.codex.state], ['ready', 'broken']);
  assert.match(s.agents.codex.hint, /a GPT model.*o4-mini/);
});

test('strict: an agent whose model cannot be established gets no work, and the others go on', async (t) => {
  const r = await room(t, play({ antigravity: () => {} }), { plan: PLAN, settings: { strictModels: true } });
  for (const a of r.list) { const make = a.createSession.bind(a); a.createSession = async (o) => { const x = await make(o); if (a.id !== 'antigravity') Object.assign(x, { model: { 'claude-code': 'claude-opus-5-6', codex: 'gpt-5.5' }[a.id], told: true }); return x; }; }
  const s = await go(r);
  assert.equal(s.run.state, 'done', s.run.text);
  assert.equal(s.agents.antigravity.state, 'broken');
  assert.match(s.agents.antigravity.hint, /did not say which model/i);
  assert.ok(Object.values(s.tasks).every((x) => x.owner !== 'antigravity' || !x.changed.length));
});

test('strict: a known wrong model is stopped before it is asked anything', async (t) => {
  let asked = 0;
  const r = await room(t, play({ antigravity: () => { asked++; } }), { plan: PLAN, settings: { strictModels: true, models: { antigravity: 'gemini-3-pro' } } });
  for (const a of r.list) { const make = a.createSession.bind(a); a.createSession = async (o) => Object.assign(await make(o), { model: { antigravity: 'gemini-3-flash', 'claude-code': 'claude-opus-5-6', codex: 'gpt-5.5' }[a.id], told: true }); }
  const s = await go(r);
  assert.deepEqual([s.run.state, asked, s.agents.antigravity.state], ['done', 0, 'broken']);
  assert.match(s.agents.antigravity.hint, /gemini-3-pro.*gemini-3-flash/);
});

test('strict: another model in the middle of the work takes the agent out, and its answer is not used', async (t) => {
  let n = 0;
  const r = await room(t, play({ codex: (s, kind) => { n++; return (n > 1 ? as('gpt-5.4', 'program', 'gpt-5.5') : OWN.codex)(s, kind); } }), { plan: PLAN, settings: { strictModels: true } });
  for (const a of r.list) { const make = a.createSession.bind(a); a.createSession = async (o) => Object.assign(await make(o), { model: { antigravity: 'gemini-3-pro', 'claude-code': 'claude-opus-5-6', codex: 'gpt-5.5' }[a.id], told: true }); }
  const s = await go(r);
  assert.deepEqual([s.run.state, n, s.agents.codex.state], ['done', 2, 'broken'], s.run.text);
});
});

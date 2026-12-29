// Names of models. A name can tell three different things: who made the model, which family it belongs to, and which one
// it is exactly. Gemma is made by Google like Gemini, and is still another family. What a name does not clearly say stays
// unknown: an unknown one is not wrong, and it is never taken for the right one.
export const MAKERS = { google: 'Google', anthropic: 'Anthropic', openai: 'OpenAI', other: 'another maker', unknown: 'unknown' };
// The names begin with these words. The numbers and words behind them are not looked at, so a new version is known at once.
export const FAMILIES = {
  gemini: { title: 'Gemini', maker: 'google', is: /^gemini(?![a-z])/ }, gemma: { title: 'Gemma', maker: 'google', is: /^gemma(?![a-z])/ },
  claude: { title: 'Claude', maker: 'anthropic', is: /^(claude|opus|sonnet|haiku|fable|mythos)(?![a-z])/ },
  gpt: { title: 'GPT', maker: 'openai', is: /^(gpt|chatgpt|codex)(?![a-z])/ }, reasoning: { title: 'OpenAI reasoning', maker: 'openai', is: /^o\d/ },
  other: { title: 'another family', maker: 'other', is: /^(grok|llama|qwen|deepseek|mistral|mixtral|codestral|devstral|kimi|glm)(?![a-z])/ }, unknown: { title: 'unknown', maker: 'unknown', is: /^\b$/ },
};
// What each program is there for, as long as the user asks for nothing else.
export const NEEDS = { antigravity: { families: ['gemini'] }, 'claude-code': { families: ['claude'] }, codex: { maker: 'openai' } };

// A name in its two parts: the maker that some services put in front, and the rest.
function split(name) {
  const id = String(name ?? '').trim().toLowerCase().replace(/^(us|eu|apac|jp|au|global)\./, '').replace(/^publishers\//, ''), front = id.match(/^(google|anthropic|openai)[/.:](?=.)/)?.[1] || '';
  return { front, rest: (front ? id.slice(front.length + 1) : id).replace(/^models\//, '') };
}
export function identify(name) {
  const { front, rest } = split(name), family = Object.keys(FAMILIES).find((k) => rest && FAMILIES[k].is.test(rest)) || 'unknown', maker = FAMILIES[family].maker;
  // "openai/claude-x" can mean a way of speaking and not a maker. Nobody can tell, so nothing is claimed.
  if (front && family !== 'unknown' && maker !== front) return { maker: 'unknown', family: 'unknown' };
  return { maker: front || maker, family };
}

// ---- comparing two names ----
// A name and the day of its release, which some have behind them: -20260101, -2026-01-01 or @20260101. What does not
// change the model is left out: capitals, spaces for people, the size of the memory in brackets, Ollama's ":latest" and
// the version that Amazon adds.
function release(name) {
  const { front, rest } = split(name), id = rest.replace(/\s*\[.*\]$/, '').replace(/\s+/g, '-').replace(/:latest$|-v\d+:\d+$/, '');
  const [, base, y, , m, d] = id.match(/^(.+?)[-@](20\d\d)(-?)(0[1-9]|1[0-2])\3(0[1-9]|[12]\d|3[01])$/) || [];
  return { front, base: base || id, day: base ? y + m + d : '' };
}

// Short names, only those that their makers document: Claude Code's own, and names that end with "-latest".
const SHORT = { opus: ['opus'], sonnet: ['sonnet'], haiku: ['haiku'], fable: ['fable'], best: ['opus'], opusplan: ['opus', 'sonnet'] };
const parts = (id) => { const l = id.split('-').filter((x) => !/^(preview|exp|experimental)$/.test(x)), number = /^\d+(\.\d+)*$/; return { words: l.filter((x) => !number.test(x)).join('-'), numbers: l.filter((x) => number.test(x)).join('-') }; };
const isShort = (id) => Object.hasOwn(SHORT, release(id).base) || /.-latest$/.test(release(id).base);
function covers(short, base) {
  if (Object.hasOwn(SHORT, short)) return /^claude-/.test(base) && SHORT[short].some((x) => base.split('-').includes(x));
  if (!/.-latest$/.test(short)) return false;
  const a = parts(short.slice(0, -7)), b = parts(base);
  return a.words === b.words && (!a.numbers || a.numbers === b.numbers);
}

// How a model that is named relates to the one that was asked for:
//   same      the same name, also the same day      dated     a release of the name that was asked for without a day
//   short     what the short name stands for        undated   a day was asked for, and none was named
//   release   the same name, but of another day     unclear   the names do not settle it      other   another model
function relation(wanted, has) {
  const a = release(wanted), b = release(has);
  if (!a.base || !b.base) return 'unclear';
  if (a.base === 'default') return 'short';
  if (a.front && b.front && a.front !== b.front) return 'other';
  if (a.base === b.base) {
    if (a.front !== b.front && identify(wanted).maker !== identify(has).maker) return 'unclear';
    return a.day === b.day ? 'same' : !a.day ? 'dated' : b.day ? 'release' : 'undated';
  }
  return covers(a.base, b.base) ? 'short' : covers(b.base, a.base) ? 'unclear' : 'other';
}

// Whether a program that was asked for one model has it: true, false for another one, null when the names do not tell.
const SAME = { same: true, dated: true, short: true, undated: null, unclear: null, release: false, other: false };
export const sameModel = (wanted, has) => SAME[relation(wanted, has)];

// Why nobody can tell, as a sentence.
export const unclear = (wanted, has) => (relation(wanted, has) === 'undated' ? `"${has}" does not say which release it is.` : `"${has}" does not say which model it is exactly.`);

// ---- what an agent must have ----
//   {}                              any model, but one that is told
//   { maker }                       a maker
//   { families: [...] }             one of these families. With a maker, only those of that maker
//   { model }                       exactly this one. With a date, only this release. A short name: what it stands for

// Whether a model is what is needed: true, false, or null when its name does not tell.
export function meets(need, id) {
  if (!id) return null;
  const { maker, family } = identify(id), out = [], { families = [] } = need;
  if (need.model) out.push(release(need.model).base === 'default' ? null : sameModel(need.model, id));
  if (need.maker) out.push(maker === 'unknown' ? null : maker === need.maker);
  if (families.length) out.push(families.includes(family) ? true : family === 'unknown' && (maker === 'unknown' || families.some((f) => FAMILIES[f].maker === maker)) ? null : false);
  return out.includes(false) ? false : out.includes(null) ? null : true;
}

export function needText({ maker, families = [], model }) {
  if (model) return isShort(model) ? `a model that "${model}" stands for` : `exactly the model "${model}"`;
  if (families.length) return families.map((f) => `${f === 'reasoning' ? 'an' : 'a'} ${FAMILIES[f].title} model`).join(' or ');
  return maker ? `a model of ${MAKERS[maker]}` : 'any model';
}

// What the page sends. null: the usual one of the program.
export function cleanNeed(x) {
  if (x === null) return null;
  const no = () => { throw new Error('This is not a requirement for a model.'); }, known = (o, k) => typeof k === 'string' && Object.hasOwn(o, k) && !/^(other|unknown)$/.test(k);
  if (typeof x !== 'object' || Array.isArray(x)) no();
  const { maker, families, model } = x, name = typeof model === 'string' ? model.trim() : model;
  if ((maker && !known(MAKERS, maker)) || (families && !(Array.isArray(families) && families.every((f) => known(FAMILIES, f) && (!maker || FAMILIES[f].maker === maker))))) no();
  if (name !== undefined && (typeof name !== 'string' || (name && !/^[\w][\w. :/[\]()-]{0,99}$/.test(name)))) no();
  return { ...(maker ? { maker } : {}), ...(families?.length ? { families: [...new Set(families)] } : {}), ...(name ? { model: name } : {}) };
}

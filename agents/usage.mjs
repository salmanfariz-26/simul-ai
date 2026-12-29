// How many tokens a turn needed, in one form for all programs. Each one counts in its own words, and they do not mean the
// same. What was measured with the real programs and with services whose numbers were known (docs/report.md):
//                 text that is new                     read again from the cache   the answer
//   Antigravity   inputTokens                          cachedReadTokens            outputTokens, thinking included
//   Claude Code   input_tokens + cache_creation_...    cache_read_input_tokens     output_tokens, thinking included
//   Codex         inputTokens - cachedInputTokens      cachedInputTokens           outputTokens, reasoning included
// Here: input is new text, output is all that the model wrote, and total is input, cached and output together. written
// (the part of the input that was put into the cache) and thought (the part of the output that was only thinking) are
// inside of these already and are never added. They are only there when the program told them. differs: how much the sum
// that the program itself gives is away from this one, when it is.
const KEYS = ['input', 'cached', 'output', 'total', 'written', 'thought'];

const form = ({ input = 0, cached = 0, output = 0, written, thought }, own) => {
  const total = input + cached + output;
  return { input, cached, output, total, ...(written === undefined ? {} : { written }), ...(thought === undefined ? {} : { thought }), ...(own !== undefined && own !== total ? { differs: own - total } : {}) };
};

export const fromAntigravity = (u) => form({ input: u.inputTokens, cached: u.cachedReadTokens, output: u.outputTokens, written: u.cachedWriteTokens, thought: u.thoughtTokens }, u.totalTokens);

export const fromClaude = (u) => form({ input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens, output: u.output_tokens, written: u.cache_creation_input_tokens, thought: u.output_tokens_details?.thinking_tokens });

// Codex counts the whole conversation. before: its count when the turn began.
export function fromCodex(now, before) {
  const d = (k) => (now[k] === undefined ? undefined : Math.max(0, now[k] - (before?.[k] || 0)));
  return form({ input: (d('inputTokens') || 0) - (d('cachedInputTokens') || 0), cached: d('cachedInputTokens'), output: d('outputTokens'), written: d('cacheWriteInputTokens'), thought: d('reasoningOutputTokens') }, d('totalTokens'));
}

// Several counts of one turn together. What one of them did not tell stays unknown only when none of them told it.
export function plus(...list) {
  const out = {};
  for (const u of list) for (const k of [...KEYS, 'differs', 'cost']) if (u?.[k] !== undefined) out[k] = (out[k] || 0) + u[k];
  for (const k of KEYS.slice(0, 4)) out[k] ??= 0;
  return out;
}

// What counts for a limit: text that is only read again from the cache costs little, so it is left out.
export const fresh = (u) => (u?.input || 0) + (u?.output || 0);

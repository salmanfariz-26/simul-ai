// Makes a text short enough for a title or one line. It ends after a whole word when that does not lose much.
export function short(text, n = 200) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1), word = cut.replace(/\s+\S*$/, '');
  return `${(word.length > n * 0.6 ? word : cut).replace(/[\s,;:.]+$/, '')}…`;
}
// A title, which does not end like a sentence.
export const firstLine = (text, n = 70) => short(String(text ?? '').trim().split('\n')[0], n).replace(/[.,;:]+$/, '');

const words = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\d]+/gu) || []);
// Two questions that ask for the same thing in nearly the same words.
export function alike(a, b) { const x = words(a), y = words(b), both = [...x].filter((w) => y.has(w)).length; return both >= 3 && both / (x.size + y.size - both) >= 0.75; }

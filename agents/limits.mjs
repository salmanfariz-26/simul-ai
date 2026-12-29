// The limits of a plan, as the programs tell them: a list of windows like { name: '5 hours', used: 42, until: a time }.
// only: this limit counts for one model and not for the whole plan.
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Which of them count now for this model. When it cannot be told which one belongs to it, the one with the most left
// counts, so that nobody is stopped by a limit that may not be its own.
export function counting(windows, model) {
  const now = (windows || []).filter((w) => w.used != null && !(w.until && w.until <= Date.now())), all = now.filter((w) => !w.only), some = now.filter((w) => w.only);
  const own = some.filter((w) => plain(model).includes(plain(w.only))).sort((a, b) => plain(b.only).length - plain(a.only).length)[0];
  if (own) return [...all, own];
  return all.length || !some.length ? all : [some.reduce((a, b) => (b.used < a.used ? b : a))];
}

export const reached = (usage, model) => !!usage && (usage.reached || counting(usage.windows, model).some((w) => w.used >= 100));

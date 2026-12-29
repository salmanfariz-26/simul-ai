// Reads the verdict of an AI that checked something. Only a clear one counts. Anything else comes back with a reason
// and without a state, so an unusable reply can never pass for an approval.
import { cleanPath, parseJSON } from '../files.mjs';

const STATES = { APPROVED: 'approved', CHANGES_REQUIRED: 'changes', VERIFICATION_FAILED: 'failed' };
const LINE = /^[^A-Za-z0-9]*VERDICT:[^A-Za-z0-9]*(APPROVED|CHANGES_REQUIRED|VERIFICATION_FAILED)[^A-Za-z0-9?]*$/;

export const VERDICT_RULES = `Start your reply with exactly one of these lines, and nothing else on that line:
VERDICT: APPROVED
VERDICT: CHANGES_REQUIRED
VERDICT: VERIFICATION_FAILED
Approve only what you have really read and found right. Use VERIFICATION_FAILED, with the reason, when you could not check it.`;

export const withoutJSON = (text) => text.replace(/```(?:json)?\s*\n[\s\S]*?```/g, '').trim();

// list: the reply also has to contain its problems as JSON, and they have to agree with the verdict.
// Returns { state: 'approved' | 'changes' | 'failed', text, problems } or { why }.
export function readVerdict(reply, list = false) {
  const lines = reply.trim().split(/\r?\n/);
  const given = lines.map((l) => l.match(LINE)?.[1]);
  if (!given[0]) return { why: 'it did not start with one clear verdict' };
  if (new Set(given.filter(Boolean)).size > 1) return { why: 'it gave two different verdicts' };
  const state = STATES[given[0]];
  const rest = lines.slice(1).join('\n').trim();
  if (!list || state === 'failed') return state === 'approved' || rest ? { state, text: rest, problems: [] } : { why: 'it did not say what is wrong' };

  const found = parseJSON(rest)?.problems;
  if (!Array.isArray(found)) return { why: 'its list of problems was missing or not valid JSON' };
  const problems = found.map((p) => ({ file: cleanPath(p?.file || '') || '', problem: String(p?.problem || '').trim() }));
  if (problems.some((p) => !p.problem)) return { why: 'a problem in its list had no description' };
  if (state === 'approved' && problems.length) return { why: 'it approved the work and listed problems at the same time' };
  if (state === 'changes' && !problems.length) return { why: 'it asked for changes without listing a problem' };
  return { state, text: withoutJSON(rest), problems };
}

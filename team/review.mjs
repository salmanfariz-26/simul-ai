// Reads the review of an agent. A review can only be an approval when it is clear, complete, and about the exact
// version of every changed file. Whatever cannot be read never counts as one.
import { createHash } from 'node:crypto';
import { parseJSON } from '../files.mjs';

export const STATUSES = ['APPROVED', 'CHANGES_REQUIRED', 'PARTIALLY_VERIFIED', 'VERIFICATION_FAILED'];
// Whether a review says anything about the work. REVIEW_TIMEOUT: its reviewer gave no answer in time.
export const says = (r) => !/^(VERIFICATION_FAILED|REVIEW_TIMEOUT)$/.test(r.status);
const words = (x) => (typeof x === 'string' ? x.trim() : '');
const lines = (x) => (Array.isArray(x) ? x : [x]).map(words).filter(Boolean);

// files: [{ path, version }], everything that changed.
export function readReview(reply, files) {
  const failed = (why) => ({ status: 'VERIFICATION_FAILED', why, files: files.map((f) => ({ ...f, seen: false })), issues: [], checked: [], notChecked: [], missing: files.map((f) => f.path) });
  const o = parseJSON(reply || '');
  if (!o || typeof o !== 'object') return failed('The review was not valid JSON.');
  if (!STATUSES.includes(o.status)) return failed(`The review has no clear status (${String(o.status).slice(0, 40)}).`);
  if (!Array.isArray(o.issues) || !Array.isArray(o.reviewedFiles)) return failed('The review has no list of issues or files.');
  const issues = o.issues.map((i) => ({ severity: ['critical', 'major', 'minor'].includes(i?.severity) ? i.severity : 'major', file: words(i?.file), ...(Number.isInteger(i?.line) ? { line: i.line } : {}), description: words(i?.description), recommendation: words(i?.recommendation) }));
  if (issues.some((i) => !i.description)) return failed('A problem in the review has no description.');
  // The version has to be exactly the one that simul ai worked out for this file ("deleted" and "missing" are versions
  // too). A part of it, or more than it, is another version. So are two different versions of one file.
  const exact = (f) => { const named = o.reviewedFiles.filter((r) => words(r?.path) === f.path); return !!f.version && named.length > 0 && named.every((r) => r.version === f.version); };
  const seen = files.map((f) => ({ ...f, seen: exact(f) }));
  const missing = seen.filter((f) => !f.seen).map((f) => f.path), serious = issues.some((i) => i.severity !== 'minor');
  let { status } = o, why = '';
  if (serious) status = 'CHANGES_REQUIRED';
  else if (status === 'CHANGES_REQUIRED') { if (!issues.length) return failed('The review asks for changes without saying which.'); status = 'APPROVED'; }
  if (status === 'APPROVED' && missing.length) { status = 'PARTIALLY_VERIFIED'; why = `Not looked at in this version: ${missing.join(', ')}`; }
  return { status, why, files: seen, issues, checked: lines(o.checked), notChecked: lines(o.notChecked), missing };
}

// Everybody who wrote something of a part. When it was handed over, that is more than one, and none of them can say of it
// what somebody else could.
export const writers = (t) => [...new Set([...(t.authors || []), t.owner])];

// How many approvals a part needs, and from whom. The depth and the risk of the part decide how many. The user can also
// name reviewers who have to approve everything that is not their own work.
export function quorum(t, { depth, reviewers = [] }) {
  const must = reviewers.filter((id) => !writers(t).includes(id)), usual = t.reviewers || (depth === 'deep' || (depth !== 'fast' && t.risk === 'high') ? 2 : 1);
  return { need: Math.max(usual, must.length), must };
}

// What all reviews of one version say together. state is one of
//   APPROVED                  as many others approved as were asked for, and everyone who has to
//   APPROVED_WITH_EXCEPTIONS  somebody else approved, but reviews that were asked for are not there
//   PARTIALLY_VERIFIED        others read every file and found nothing wrong, but could not check everything
//   SELF_REVIEWED             only somebody who wrote it looked at it again
//   CHANGES_REQUIRED          somebody wants a change
//   VERIFICATION_FAILED       nobody gave a review that counts
// full: nothing is lacking. ok: the work may go on. strict: it only may when nothing is lacking.
export function judge(reviews, { need, must = [], strict = false }) {
  const settled = reviews.findLastIndex((r) => r.settles), last = (list) => [...new Map(list.filter(says).map((r) => [r.by, r])).values()], all = last(reviews);
  const by = (list) => list.map((r) => r.by), others = all.filter((r) => !r.self), yes = by(others.filter((r) => r.status === 'APPROVED')), lacks = must.filter((id) => !yes.includes(id));
  const read = others.filter((r) => r.status === 'PARTIALLY_VERIFIED' && !r.missing?.length), self = all.filter((r) => r.self && (r.status === 'APPROVED' || (r.status === 'PARTIALLY_VERIFIED' && !r.missing?.length)));
  // When two could not agree, a third one settled it. What was held against the work before does not count any more.
  const no = by(last(reviews.slice(Math.max(0, settled))).filter((r) => r.status === 'CHANGES_REQUIRED')), against = no.length > 0, full = !against && yes.length >= need && !lacks.length;
  const state = against ? 'CHANGES_REQUIRED' : full ? 'APPROVED' : yes.length ? 'APPROVED_WITH_EXCEPTIONS' : read.length ? 'PARTIALLY_VERIFIED' : self.length ? 'SELF_REVIEWED' : 'VERIFICATION_FAILED';
  return { state, full, ok: full || (!strict && !/^(CHANGES_REQUIRED|VERIFICATION_FAILED)$/.test(state)), need, by: yes, no, lacks };
}

// What fails, without times, places and numbers, so that two runs can be compared. Lines that only count are left out.
const plain = (s) => s.replace(/\([\d.]+ ?m?s\)|\b[\d.]+ ?ms\b/g, '').replace(/(?:file:\/\/)?\/[^\s:)]+\//g, '').replace(/:\d+(:\d+)?/g, '').replace(/\b0x[\da-f]+\b|\d{4,}/gi, '').replace(/not ok \d+/g, 'not ok').replace(/\s+/g, ' ').trim();
const COUNTS = /^\W*(#|tests?\b.*\d|test (files|suites)|ℹ|\d+ (failed|failing|passed|passing)|ran \d+)/i;
export const failures = (output) => [...new Set(String(output || '').split('\n').filter((l) => /not ok|✖|✗|FAIL|Error|expected|actual/i.test(l) && !COUNTS.test(l)).map(plain).filter(Boolean))];

// The core of a failure. The same core twice means that the last fix did not help.
export function fingerprint({ checks = [], issues = [] }) {
  return createHash('sha1').update(JSON.stringify([checks.flatMap(failures).sort(), issues.map((i) => `${i.file} ${plain(i.description).toLowerCase().slice(0, 60)}`).sort()])).digest('hex').slice(0, 12);
}

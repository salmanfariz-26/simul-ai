// How two computers get to know each other. The main computer shows one line of text. Somebody has to bring it to the
// other computer, and that is the permission. It holds a code that nobody can guess, and it works once.
import { createHash, hkdfSync, randomInt } from 'node:crypto';

// No letters that look like numbers. https://www.crockford.com/base32.html
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LINE = /\bsimul\s+(\d{1,5})\s+((?:[0-9A-Z]{5}-){4}[0-9A-Z]{5})((?:\s+[\w:][\w.:%-]*)+)/i;

// Both ends make the same key from the code. The identity is sent before the line is locked, so it says nothing.
const secret = (code) => ({
  key: Buffer.from(hkdfSync('sha256', code, 'simul ai', 'invitation', 32)),
  identity: `invitation-${createHash('sha256').update(`simul ai ${code}`).digest('hex').slice(0, 24)}`,
});

export function invitation({ port, addresses }) {
  const code = Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(32)]).join('')).join('-');
  return { line: ['simul', port, code, ...addresses].join(' '), ...secret(code) };
}

export function readInvitation(text) {
  const [, port, code, rest] = String(text || '').match(LINE) || [];
  if (!port || Number(port) < 1 || Number(port) > 65535) throw new Error('This is not an invitation. Copy the whole line that the other computer shows. It begins with "simul".');
  return { port: Number(port), addresses: rest.trim().split(/\s+/).slice(0, 6), ...secret(code.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0')) };
}

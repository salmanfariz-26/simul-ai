// An encrypted line between two computers of the same person. Both ends know the same secret key. Without it nobody can
// connect, listen in, or pretend to be the other end. https://nodejs.org/api/tls.html#pre-shared-keys
import { createHmac, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { BlockList, isIPv4, isIPv6 } from 'node:net';
import tls from 'node:tls';
import { asking } from '../agents/wire.mjs';

// Only ciphers that work with a shared key, and that keep old conversations safe when the key gets known one day.
export const CIPHERS = 'TLS_AES_128_GCM_SHA256:TLS_CHACHA20_POLY1305_SHA256:ECDHE-PSK-CHACHA20-POLY1305';
const SAFE = { ciphers: CIPHERS, minVersion: 'TLSv1.2' };
const LONGEST = 64e6;
// beat: how often both ends show that they are there. lease: after so long without a sign the other end counts as gone.
const PACE = { beat: 5e3, lease: 25e3, hello: 10e3 };

// The networks at home and at work, and private ones between a person's own computers. Nobody else comes near.
const NEAR = new BlockList();
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10]]) NEAR.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['fc00::', 7], ['fe80::', 10]]) NEAR.addSubnet(net, bits, 'ipv6');
NEAR.addAddress('::1', 'ipv6');
export function near(address) {
  const a = String(address || '').replace(/^::ffff:(?=[\d.]+$)/i, '').replace(/%.*$/, '');
  return isIPv4(a) ? NEAR.check(a, 'ipv4') : isIPv6(a) ? NEAR.check(a, 'ipv6') : false;
}

const refused = () => Object.assign(new Error('The other computer refused the connection. It does not know this key.'), { kind: 'refused' });
const offline = (why = 'The other computer is not connected.') => Object.assign(new Error(why), { kind: 'offline' });

class Socket extends EventEmitter {
  constructor(socket, { beat, lease }) {
    super();
    this.closed = false;
    this.socket = socket;
    let rest = '', heard = Date.now();
    socket.setNoDelay(true);
    socket.setEncoding('utf8').on('data', (d) => {
      heard = Date.now();
      if (!d.includes('\n')) { rest += d; if (rest.length > LONGEST) this.close(); return; }
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) if (l && !this.closed) { let m; try { m = JSON.parse(l); } catch { this.close(); return; } if (m.beat) continue; this.emit('message', m); }
    });
    socket.on('error', () => {}).on('close', () => this.close());
    this.pulse = setInterval(() => { if (Date.now() - heard > lease) this.close(); else this.send({ beat: 1 }); }, beat);
    this.pulse.unref?.();
  }

  send(m) { if (!this.closed) this.socket.write(`${JSON.stringify(m)}\n`); }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pulse);
    this.socket.destroy();
    this.emit('end', {});
  }
}

// Asks and answers like the line to a program, so what a trouble means (kind, until) comes along.
export class Line extends asking(Socket) {
  lost() { return offline(); }
  pack(e) { return { code: -32000, message: e.message, data: { kind: e.kind, until: e.until } }; }
  unpack({ message, data }) { return Object.assign(new Error(String(message || 'The other computer refused.')), data?.kind ? { kind: String(data.kind) } : {}, data?.until > 0 ? { until: Number(data.until) } : {}); }
}

// Both ends prove that they have the key, and that they talk about this very connection. The lock of the connection
// already needs the key. This is the second look, because a certificate could open a connection too.
const proof = (socket, key, role) => createHmac('sha256', key).update(role).update(socket.exportKeyingMaterial(32, 'simul ai')).digest();
const right = (text, wanted) => { const got = Buffer.from(String(text || ''), 'hex'); return got.length === wanted.length && timingSafeEqual(got, wanted); };

// The first words on a new connection. me and other: which end is which, so that a proof cannot be sent back as it came.
function greet(socket, key, me, other, ms) {
  return new Promise((ok, no) => {
    const end = (e) => { clearTimeout(timer); socket.off('data', read); if (e) { socket.destroy(); no(e); } else ok(); };
    const timer = setTimeout(() => end(new Error('The other computer did not answer.')), ms);
    let text = '';
    const read = (d) => {
      text += d.toString('latin1');
      const at = text.indexOf('\n');
      if (at < 0) { if (text.length > 1000) end(new Error('This is not simul ai.')); return; }
      socket.pause();
      let hello;
      try { hello = JSON.parse(text.slice(0, at)); } catch { return end(new Error('This is not simul ai.')); }
      if (!right(hello.proof, proof(socket, key, other))) return end(new Error('The other computer does not have the same key.'));
      if (hello.simul !== 1) return end(new Error('The two computers have different versions of simul ai. Use the same one on both.'));
      // The one that was called shows its proof first. Only then does the caller show theirs.
      if (me === 'helper') say();
      if (text.length > at + 1) socket.unshift(Buffer.from(text.slice(at + 1), 'latin1'));
      end();
    };
    const say = () => socket.write(`${JSON.stringify({ simul: 1, proof: proof(socket, key, me).toString('hex') })}\n`);
    socket.on('data', read);
    socket.once('close', () => end(refused()));
    if (me === 'main') say();
  });
}

// Waits for the other computers. keyFor(identity): the key of somebody who may come in, or null.
export async function listen({ port = 0, host, keyFor, onLine, pace = {}, near: ok = near }) {
  const p = { ...PACE, ...pace }, lines = new Set();
  const server = tls.createServer({ ...SAFE, handshakeTimeout: p.hello, pskCallback: (socket, identity) => { socket.who = identity; socket.key = keyFor(identity); return socket.key || null; } });
  server.maxConnections = 50;
  server.prependListener('connection', (raw) => { if (!ok(raw.remoteAddress)) raw.destroy(); });
  server.on('tlsClientError', () => {});
  server.on('secureConnection', async (socket) => {
    socket.on('error', () => {});
    if (!socket.key) return socket.destroy();
    try { await greet(socket, socket.key, 'main', 'helper', p.hello); } catch { return; }
    const line = new Line(socket, p);
    lines.add(line);
    line.once('end', () => lines.delete(line));
    onLine(line, socket.who);
    socket.resume();
  });
  await new Promise((done, no) => { server.once('error', no); server.listen(port, host, () => { server.off('error', no); done(); }); });
  return { port: server.address().port, close: () => { server.close(); for (const l of lines) l.close(); } };
}

// Calls the other computer at each of its addresses, and takes the first one that answers.
export async function dial({ addresses, port, identity, key, pace = {} }) {
  const p = { ...PACE, ...pace };
  let last = offline();
  for (const host of addresses) {
    try {
      // No certificate is trusted, whoever signed it: only the key counts.
      const socket = tls.connect({ ...SAFE, host, port, ca: [], checkServerIdentity: () => undefined, pskCallback: () => ({ psk: key, identity }) });
      await new Promise((ok, no) => {
        const timer = setTimeout(() => { socket.destroy(); no(offline('The other computer did not answer.')); }, p.hello);
        socket.once('secureConnect', () => { clearTimeout(timer); ok(); });
        socket.once('error', (e) => { clearTimeout(timer); no(/ALERT|SSL|CERT/.test(e.code || '') ? refused() : offline(`The other computer cannot be reached (${e.code || e.message}).`)); });
      });
      socket.on('error', () => {});
      await greet(socket, key, 'helper', 'main', p.hello);
      const line = new Line(socket, p);
      line.host = host;
      socket.resume();
      return line;
    } catch (e) { last = e.kind === 'offline' && last.kind !== 'offline' ? last : e; }
  }
  throw last;
}

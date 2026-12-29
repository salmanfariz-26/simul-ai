// The encrypted line between two computers of the same person, and the invitation with which it begins.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { describe, test } from 'node:test';
import tls from 'node:tls';
import { invitation, readInvitation } from '../link/invite.mjs';
import { CIPHERS, dial, listen, near } from '../link/line.mjs';
import { until, wait } from './fakes/team.mjs';

const key = randomBytes(32);
// Two ends of a line: what the main computer sees, and what the helper sees.
async function pair(t, { pace = {}, keyFor = (id) => (id === 'studio' ? key : null), ...more } = {}) {
  const lines = [], server = await listen({ port: 0, keyFor, pace, onLine: (line, id) => lines.push({ line, id }), ...more });
  t.after(() => server.close());
  const call = (o = {}) => dial({ addresses: ['127.0.0.1'], port: server.port, identity: 'studio', key, pace, ...o });
  return { server, lines, call, both: async () => { const far = await call(); t.after(() => far.close()); await until(() => lines.length); return { main: lines[0].line, far }; } };
}

describe('the line', { concurrency: 4 }, () => {
  test('both ends can ask, answer and tell', async (t) => {
    const { lines, both } = await pair(t), { main, far } = await both(), heard = [];
    assert.equal(lines[0].id, 'studio');
    main.answer = async (method, p) => { if (method === 'fail') throw Object.assign(new Error('No.'), { kind: 'limit', until: 5 }); return { method, twice: p.n * 2 }; };
    far.answer = async (method) => method.toUpperCase();
    far.on('note', (method, p) => heard.push([method, p]));
    assert.deepEqual(await far.request('double', { n: 21 }), { method: 'double', twice: 42 });
    assert.equal(await main.request('hello'), 'HELLO');
    await assert.rejects(far.request('fail'), (e) => e.message === 'No.' && e.kind === 'limit' && e.until === 5, 'the kind of a trouble comes along');
    main.tell('news', { text: 'ünïcode 🙂', big: 'x'.repeat(3e6) });
    await until(() => heard.length);
    assert.equal(heard[0][1].text, 'ünïcode 🙂');
    assert.equal(heard[0][1].big.length, 3e6);
  });

  test('an answer that comes twice counts once, and one that nobody asked for changes nothing', async (t) => {
    const { both } = await pair(t), { main, far } = await both(), { send } = main;
    main.answer = async (method, p) => ({ n: p.n });
    main.send = (m) => { send.call(main, m); if (m.id && !m.method) { send.call(main, { ...m, result: { n: 'late' } }); send.call(main, { ...m, id: m.id + 100, result: { n: 'strange' } }); } };
    assert.deepEqual(await Promise.all([1, 2, 3].map((n) => far.request('give', { n }))), [{ n: 1 }, { n: 2 }, { n: 3 }]);
    assert.deepEqual(await far.request('give', { n: 4 }), { n: 4 });
    assert.deepEqual([far.closed, far.waiting.size], [false, 0]);
  });

  test('when one end closes, the other one knows it, and open questions end', async (t) => {
    const { both } = await pair(t), { main, far } = await both();
    main.answer = () => new Promise(() => {});
    const open = assert.rejects(far.request('wait'), (e) => e.kind === 'offline'), ended = new Promise((r) => far.once('end', r));
    await wait(30);
    main.close();
    await Promise.all([open, ended]);
    await assert.rejects(far.request('more'), (e) => e.kind === 'offline');
  });

  test('a line on which nothing is heard any more ends by itself', async (t) => {
    // A plain door in the middle, so that the way can be cut without either end noticing.
    const { server, lines } = await pair(t, { pace: { beat: 40, lease: 800 } }), held = [];
    const door = net.createServer((a) => { const b = net.connect(server.port, '127.0.0.1'); held.push(a, b); a.pipe(b); b.pipe(a); for (const s of [a, b]) s.on('error', () => {}); });
    await new Promise((r) => door.listen(0, '127.0.0.1', r));
    t.after(() => { door.close(); for (const s of held) s.destroy(); });
    const far = await dial({ addresses: ['127.0.0.1'], port: door.address().port, identity: 'studio', key, pace: { beat: 40, lease: 800 } });
    await until(() => lines.length);
    await wait(1200);
    assert.equal(far.closed, false, 'the heartbeats keep it open, although nobody says anything');
    const ends = Promise.all([far, lines[0].line].map((l) => new Promise((r) => l.once('end', r))));
    held[0].unpipe(held[1]); held[1].unpipe(held[0]); held[0].pause(); held[1].pause();
    await ends;
  });

  test('nobody gets in without the key', async (t) => {
    const { server, lines, call } = await pair(t);
    await assert.rejects(call({ key: randomBytes(32) }), /key|refused/i);
    await assert.rejects(call({ identity: 'somebody' }), /key|refused/i);
    const plain = net.connect(server.port, '127.0.0.1');
    plain.on('error', () => {});
    plain.write('GET / HTTP/1.1\r\n\r\n');
    const said = await new Promise((r) => { let s = ''; plain.on('data', (d) => { s += d.toString('latin1'); }); plain.on('close', () => r(s)); });
    assert.doesNotMatch(said, /simul/i);
    const none = tls.connect({ port: server.port, host: '127.0.0.1', rejectUnauthorized: false });
    await new Promise((r) => none.on('error', r));
    assert.equal(lines.length, 0);
  });

  test('a computer that cannot prove that it has the key learns nothing', async (t) => {
    const got = [];
    const fake = tls.createServer({ ciphers: CIPHERS, pskCallback: () => key }, (c) => { c.on('error', () => {}); c.on('data', (d) => got.push(d.toString())); c.write(`${JSON.stringify({ simul: 1, proof: 'x' })}\n`); });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    t.after(() => fake.close());
    await assert.rejects(dial({ addresses: ['127.0.0.1'], port: fake.address().port, identity: 'studio', key }), /key|refused/i);
    assert.deepEqual(got, []);
  });

  test('only computers in the own network come near', async (t) => {
    for (const a of ['127.0.0.1', '::1', '192.168.1.20', '10.1.2.3', '172.16.0.9', '172.31.255.1', '169.254.3.4', '100.64.0.7', '::ffff:192.168.0.3', 'fe80::1', 'fd12:3456::1']) assert.equal(near(a), true, a);
    for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2001:4860::8888', '::ffff:1.2.3.4', '', undefined]) assert.equal(near(a), false, `${a}`);
    const { lines, call } = await pair(t, { near: () => false });
    await assert.rejects(call());
    assert.equal(lines.length, 0);
  });

  test('it tries every address of the other computer', async (t) => {
    const { call } = await pair(t);
    const far = await call({ addresses: ['nobody.invalid', '127.0.0.1'] });
    far.close();
    await assert.rejects(call({ addresses: ['nobody.invalid'] }), (e) => e.kind === 'offline');
  });
});

describe('the invitation', () => {
  test('can be read as people paste it, and both computers make the same key from it', () => {
    const a = invitation({ port: 4872, addresses: ['studio.local', '192.168.1.20'] });
    assert.match(a.line, /^simul 4872 [0-9A-Z]{5}(-[0-9A-Z]{5}){4} studio\.local 192\.168\.1\.20$/);
    for (const text of [a.line, `  ${a.line}\n`, a.line.toLowerCase(), `Paste this there: "${a.line}"`]) {
      const b = readInvitation(text);
      assert.deepEqual([b.port, b.addresses, b.identity, b.key.toString('hex')], [4872, ['studio.local', '192.168.1.20'], a.identity, a.key.toString('hex')], text);
    }
    assert.notEqual(invitation({ port: 1, addresses: [] }).line, invitation({ port: 1, addresses: [] }).line);
    assert.ok(!a.identity.includes(a.line.split(' ')[2].slice(0, 5)), 'the name that everybody can hear says nothing about the code');
  });

  test('something else is not taken for one', () => {
    for (const text of ['', 'hello', 'simul 4872', 'simul 4872 AAAAA-BBBBB studio.local', 'simul 99999 AAAAA-BBBBB-CCCCC-DDDDD-EEEEE x', 'simul 4872 AAAAA-BBBBB-CCCCC-DDDDD-EEEEE -oProxyCommand=x']) assert.throws(() => readInvitation(text), /invitation/i, text);
  });
});

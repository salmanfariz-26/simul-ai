// The acceptance test with two computers. One is the main one, the other one helps, as in the app. The developers are
// scripts on both sides, so no plan is used and no model is asked. Everything between them is the real thing: the
// invitation, the encrypted line, the copies of the project, the messages, and what happens when a connection breaks.
//
//   on the main computer:   node trial/two.mjs
//   on the other computer:  node trial/two.mjs --helper "simul 4872 …"     with the line that the main computer shows
//
// If the line has an address that the other computer cannot reach, add --address and the right one on the main computer.
// It only passes when the two are different computers and every point is shown. On one computer it is a rehearsal.
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { arch, homedir, hostname, networkInterfaces, platform, release } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Practice } from '../agents/practice.mjs';
import { VERSION } from '../agents/session.mjs';
import { Computers } from '../link/computers.mjs';
import { Helper } from '../link/helper.mjs';
import { readInvitation } from '../link/invite.mjs';
import { dial } from '../link/line.mjs';
import { Team } from '../team/team.mjs';
import { Tools } from '../team/tools.mjs';

const sha = (x) => createHash('sha256').update(x).digest('hex'), json = JSON.stringify, wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await f(); if (v) return v; await wait(50); } return null; };
const AGAIN = 75; // the helper ends with this number when it has to be started again

// Which computer this is, without telling anything about it: the numbers of its network cards, mixed with a word that is
// new each time. A card that both have means that it is one computer.
export const marks = (salt, cards = networkInterfaces()) => [...new Set(Object.values(cards).flat().filter((x) => x && !x.internal && !/^(00:)+00$/.test(x.mac)).map((x) => sha(`${salt} ${x.mac}`).slice(0, 16)))];

export const POINTS = [
  ['pairing', 'The two computers were connected with an invitation'], ['authentication', 'Nobody else gets in: a wrong key and a used invitation are refused'], ['capabilities', 'The main computer knows the system and the version of the other one'], ['agents', 'The agents of the other computer are offered here'],
  ['task', 'A task ran on the other computer'], ['files', 'Files arrive unchanged, in both directions'], ['sync', 'After a small change only that travels'], ['messages', 'A question and its answer cross between the computers'], ['integration', 'The work of both is in the finished project'],
  ['break', 'A broken connection is noticed, and the work goes on'], ['once', 'Work that was done twice because of that counts once'], ['reconnect', 'They find each other again by themselves'], ['cancel', 'Stopping here also stops the work there'], ['restart', 'After a new start of the other computer its agents work again'], ['main', 'After a new start of the main computer the project and the other computer are there again'],
  ['network', 'The same with a network that was really switched off'],
];

// ---- the other computer ----

// Every task tells in its title what to do.
// A part that has to be interrupted waits only the first time, so that it can be finished by whoever gets it afterwards.
const helping = ({ dir, restart, stopped }) => async (s) => {
  const [, id, name] = s.text.match(/^# Task (T\d+): (\w+)/) || [], told = JSON.parse(await s.read('told.json') || '{}');
  if (/^# Review/.test(s.text)) return review(s);
  if (!id) return 'Fine.';
  if (name === 'exchange') {
    const big = await fs.readFile(path.join(s.cwd, 'big.bin')), back = randomBytes(1e6), word = await s.tool('ask_agent', { to: 'claude-code', question: 'Which word do you have for me?' });
    await fs.writeFile(path.join(s.cwd, 'back.bin'), back);
    await s.write('there.json', json({ system: `${platform()} ${release()} ${arch()}`, node: process.version, version: VERSION, marks: marks(told.salt), big: sha(big), back: sha(back), word: word.match(/word-[0-9a-f]+/)?.[0] || '' }));
  } else if (name === 'small') await s.write('small-there.json', json({ small: await s.read('small.txt'), big: sha(await fs.readFile(path.join(s.cwd, 'big.bin'))) }));
  else if (['broken', 'stopped', 'left', 'unplugged'].includes(name) && await fs.writeFile(path.join(dir, `begun-${name}`), '', { flag: 'wx' }).then(() => true, () => false)) {
    s.signal.addEventListener('abort', () => { stopped.n++; }, { once: true });
    await s.write(`${name}.txt`, 'begun there\n');
    if (name === 'left') { await wait(1500); restart(); }
    await s.wait(600e3);
  }
  else await s.write(`${name}.txt`, json({ by: 'there', stopped: stopped.n }));
  return `${id} is done.`;
};
const review = (s) => json({ status: 'APPROVED', reviewedFiles: [...s.text.matchAll(/^- (\S+) \(version (\w+),/gm)].map((m) => ({ path: m[1], version: m[2] })), issues: [], checked: ['The files are there'], notChecked: [] });

// line: the invitation, or nothing after a restart, when the two know each other already.
export async function help({ dir, line, name, pace, waits, stopped = { n: 0 }, restart = () => {} }) {
  const agent = new Practice({ id: 'codex', title: 'Codex', play: helping({ dir, restart, stopped }) }), state = path.join(dir, 'state');
  await fs.mkdir(state, { recursive: true });
  const crew = { look: async () => [{ id: 'codex', title: 'Codex', maker: 'practice', state: 'ready', hint: '', version: 'script', plan: '', pays: 'nothing', usage: null }], agent: (id) => (id === 'codex' ? agent : null), models: async () => [], test: async () => ({ ok: true, steps: [] }), paid: () => false };
  const h = await Helper.open({ state, lent: path.join(dir, 'lent'), crew, home: dir, simulHome: dir, ...(name ? { name } : {}), pace, waits });
  if (line) await h.join(line);
  return h;
}

// ---- the main computer ----

// invited(line): somebody has to bring this line to the other computer. unplug({ off, on }): asks a person to switch the
// network off and on again. Without it that point stays open. Gives { passed, one, points, there }.
export async function main({ dir, port, where, pace, invited, unplug = null, say = () => {}, patience = 10 * 60e3 }) {
  const found = {}, note = (id, ok, proof) => { found[id] = { ok, proof }; say(`${ok ? 'Shown' : ok === null ? 'Open' : 'NOT shown'}: ${POINTS.find((p) => p[0] === id)[1]}. ${proof}`); return ok; };
  const state = path.join(dir, 'main'), project = path.join(dir, 'project'), salt = randomBytes(8).toString('hex'), word = `word-${randomBytes(6).toString('hex')}`, big = randomBytes(4e6), size = (n) => (n < 1e5 ? `${(n / 1e3).toFixed(1)} KB` : `${(n / 1e6).toFixed(1)} MB`);
  await Promise.all([state, project].map((d) => fs.mkdir(d, { recursive: true })));
  await Promise.all([fs.writeFile(path.join(project, 'big.bin'), big), fs.writeFile(path.join(project, 'small.txt'), 'one\n'), fs.writeFile(path.join(project, 'told.json'), json({ salt }))]);
  const tools = new Tools({ handlers: {} }), server = http.createServer((q, r) => tools.serve(q, r));
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  tools.url = `http://127.0.0.1:${server.address().port}/mcp`;

  let names = [], team, computers, there = null, far = '';
  const here = new Practice({ id: 'claude-code', title: 'Claude Code', play: async (s) => {
    if (/^# Plan/.test(s.text)) return json({ summary: 'A test of two computers.', decisions: [], interfaces: [], commands: {}, tasks: names.map(([name, owner], i) => ({ id: `T${i + 1}`, title: name, kind: 'other', owner, goal: `${name}: do what your script says.`, files: { exchange: ['there.json', 'back.bin'], small: ['small-there.json'] }[name] || [`${name}.txt`], needs: [], uses: [], done_when: ['It is done'] })) });
    if (/^# Review/.test(s.text)) return review(s);
    if (/^# Final check/.test(s.text)) return json({ requirements: [{ text: 'all', met: 'yes', proof: 'The files are there' }], issues: [], summary: 'Done.', how_to_use: '' });
    if (/^# (Question|Open messages)/.test(s.text)) { await s.tool('answer_message', { id: s.text.match(/\[(m\d+)/)?.[1] || s.text.match(/id "(m\d+)"/)?.[1], text: `The word is ${word}.` }); return 'Answered.'; }
    const [, id, name] = s.text.match(/^# Task (T\d+): (\w+)/) || [];
    if (id) await s.write(`${name}.txt`, json({ by: 'here' }));
    return id ? `${id} is done.` : 'Fine.';
  } });
  const link = () => computers.all.values().next().value, sent = () => link()?.line?.socket.bytesWritten || 0, there1 = () => !!link()?.connected;
  const open = async () => {
    team = await Team.open({ dir: path.join(dir, 'team'), project, agents: [here, computers.agent(far)], tools, home: dir, simulHome: dir, title: 'Two computers', settings: { retryMs: [200, 500], reviewers: [] }, checks: { run: async () => ({ skipped: true, why: 'This test has no tests of its own.' }) } });
    computers.on('change', (id) => { if (id && there1()) team.back(far); });
  };
  const begin = async (...parts) => { names = parts; await team.start({ request: `Two computers: ${parts.map((p) => p[0]).join(' and ')}`, mode: 'duo' }); };
  // Without clearing it, the timer would keep this program open for two minutes after everything is done.
  const over = async (ms = 120e3) => { let late; await Promise.race([team.finished, new Promise((r) => { late = setTimeout(r, ms); })]); clearTimeout(late); return team.run.state; };
  const text = (f) => fs.readFile(path.join(project, f), 'utf8').catch(() => ''), file = (f) => fs.readFile(path.join(project, f)).catch(() => Buffer.alloc(0));
  // The part has begun there, and its first file was seen here too.
  const began = (name) => until(async () => { if (!team.store.events().some((e) => e.type === 'action' && e.agent === far && e.title === `${name}.txt` && e.at >= team.run.started)) return false; await team.peek(far).catch(() => {}); return true; }, 60e3);
  // A part that somebody else took over must be in the project once.
  const once = (name) => { const all = team.board.all.filter((t) => t.title === name && t.merged), merges = team.store.events().filter((e) => e.type === 'merge' && e.ok && all.some((t) => t.id === e.task) && e.at >= team.run.started); return { merges: merges.length, by: all[0]?.owner }; };

  try {
    computers = await Computers.open({ state, tools, port, pace, ...(where ? { where } : {}) });
    const line = (await computers.invite()).line, from = Date.now();
    await invited(line);
    const came = await until(() => computers.agents().length, patience), x = link();
    if (!note('pairing', !!came, came ? `Connected after ${Math.round((Date.now() - from) / 1000)} s` : 'Nobody came in with the invitation')) return result();
    far = computers.agents()[0].id;

    // Somebody else tries it, from here and with the real door.
    const knock = (identity, key) => dial({ addresses: ['127.0.0.1'], port: computers.port, identity, key, pace }).then((l) => { l.close(); return 'let in'; }, (e) => e.kind || 'refused'), used = readInvitation(line), tries = [await knock(x.id, randomBytes(32)), await knock(used.identity, used.key)];
    note('authentication', tries.every((r) => r === 'refused'), `A wrong key: ${tries[0]}. The invitation a second time: ${tries[1]}`);
    note('agents', computers.agents()[0].state === 'ready', computers.agents().map((a) => `${a.title}: ${a.state}`).join(', '));

    await open();
    await begin(['exchange', far], ['beside', 'claude-code']);
    const first = await over(), before = sent();
    there = JSON.parse(await text('there.json') || 'null');
    note('capabilities', !!there?.system && x.version === there.version, there ? `${there.system}, Node.js ${there.node}, simul ai ${x.version}` : 'Nothing came back');
    note('task', first === 'done' && !!there, `The run ended as "${first}"`);
    const back = await file('back.bin');
    note('files', there?.big === sha(big) && back.length === 1e6 && sha(back) === there.back, `${size(big.length)} went there and ${size(back.length)} came back. ${there?.big === sha(big) ? 'There it was the same' : 'There it was different'}, here ${back.length && sha(back) === there?.back ? 'too' : 'it is not'}`);
    const { state: s } = team, q = Object.values(s.messages).find((m) => m.type === 'QUESTION' && m.from === far), a = q && s.messages[q.answered];
    note('messages', there?.word === word && a?.from === 'claude-code', q ? `${q.id} went from there to here, ${a?.id || 'no answer'} went back, and the answer is ${there?.word === word ? 'in the file that was built there' : 'not used'}` : 'No question was recorded');
    note('integration', !!there && (await text('beside.txt')).includes('here'), 'there.json was built there and beside.txt here, and both are in the project');

    await fs.writeFile(path.join(project, 'small.txt'), 'two\n');
    await begin(['small', far], ['aside', 'claude-code']);
    await over();
    const second = JSON.parse(await text('small-there.json') || '{}'), more = sent() - before;
    note('sync', second.small === 'two\n' && second.big === sha(big) && more < big.length / 10, `${size(more)} travelled for a change of 4 bytes, and the project has ${size(big.length)}`);

    // ---- the connection breaks in the middle of the work ----
    const broken = async (name, cut) => {
      const t0 = Date.now(), old = link().line;
      await begin([name, far], [`beside_${name}`, 'claude-code']);
      if (!await began(name)) return { why: 'The part never began there' };
      const ready = await cut(old);
      if (ready === false) return { why: 'Nobody switched the network off' };
      const noticed = Date.now(), end = await over(), o = once(name), body = await text(`${name}.txt`), again = await until(there1, patience);
      return { end, o, body, noticed: noticed - t0, again: !!again, after: Date.now() - noticed };
    };
    const good = (b) => b.end === 'done' && b.o.merges === 1 && b.body.includes(b.o.by === far ? '"there"' : '"here"');
    const who = (b) => (b.o.by === far ? 'the other computer began the part again and finished it' : 'Claude Code finished the part here');
    const b = await broken('broken', (l) => { l.close(); });
    note('break', good(b), b.why || `The run ended as "${b.end}", and ${who(b)}`);
    note('once', b.o?.merges === 1, b.why || `The part came into the project ${b.o.merges === 1 ? 'once' : `${b.o.merges} times`}`);
    note('reconnect', !!b.again, b.again ? 'The other computer connected again without a new invitation' : 'It did not come back');

    // ---- stopping ----
    await team.back(far);
    await begin(['stopped', far], ['quick', 'claude-code']);
    const runs = await began('stopped');
    await team.stop();
    await begin(['after', far], ['later', 'claude-code']);
    await over();
    const after = JSON.parse(await text('after.txt') || '{}');
    // Once by the broken connection, and once by stopping.
    note('cancel', !!runs && after.by === 'there' && after.stopped >= 2, after.by === 'there' ? `The other computer counted ${after.stopped} parts that were ended before they were finished: one by the break, one by stopping` : 'The next part did not run there');

    // ---- both are started again ----
    const line1 = link().line;
    await begin(['left', far], ['stay', 'claude-code']);
    await until(() => line1.closed, 60e3);
    await over();
    const { merges } = once('left'), up = await until(there1, patience);
    await team.back(far);
    await begin(['returned', far], ['fresh', 'claude-code']);
    await over();
    note('restart', line1.closed && !!up && merges === 1 && (await text('returned.txt')).includes('there'), up ? 'Its program ended in the middle of a part and was started again. Then it did a new part' : 'It did not come back');
    const count = team.store.events().length;
    await team.close();
    await computers.close();
    computers = await Computers.open({ state, tools, port, pace, ...(where ? { where } : {}) });
    await computers.start();
    const home = await until(there1, patience);
    if (home) { await open(); await begin(['home', far], ['end', 'claude-code']); await over(); }
    note('main', !!home && team.store.events().length > count && (await text('home.txt')).includes('there'), home ? `All ${count} earlier events are there, and a new part ran on the other computer` : 'The other computer did not come back');

    if (!unplug) note('network', null, 'Nobody was asked to switch off a network');
    else {
      await team.back(far);
      const n = await broken('unplugged', async (l) => { await unplug.off(); return !!await until(() => l.closed, 5 * 60e3) && (unplug.on(), true); });
      note('network', good(n) && n.again, n.why || `The run ended as "${n.end}", ${who(n)}, and the other computer ${n.again ? 'came back by itself' : 'did not come back'}`);
    }
  } catch (e) { say(`The test ended early: ${e.stack}`); } finally { await team?.close().catch(() => {}); await computers?.close().catch(() => {}); server.close(); server.closeAllConnections(); }
  return result();

  function result() {
    const own = marks(salt), one = !there || !there.marks?.length || !own.length || there.marks.some((m) => own.includes(m)), points = POINTS.map(([id, text]) => ({ id, text, ok: found[id]?.ok ?? null, proof: found[id]?.proof || 'It did not come to this' }));
    return { passed: !one && points.every((p) => p.ok === true), one, points, here: `${platform()} ${release()} ${arch()}`, there: there?.system || '' };
  }
}

export const asPage = (r) => `# The test with two computers

**${r.passed ? 'Passed.' : r.one ? 'Not passed: this was a rehearsal, because both ends are the same computer or could not be told apart.' : 'Not passed.'}** ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, simul ai ${VERSION}. Here: ${r.here}. There: ${r.there || 'unknown'}.

The developers were scripts, so no AI was asked. A virtual machine has network cards of its own, so simul ai cannot tell it from a real computer. Only you can see that there are two.

| | Point | What was recorded |
|---|---|---|
${r.points.map((p) => `| ${p.ok === null ? 'Open' : p.ok ? 'Shown' : 'Not shown'} | ${p.text} | ${p.proof.replaceAll('|', '\\|')} |`).join('\n')}
`;

// ---- from the command line ----

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), get = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : ''), base = path.join(homedir(), 'simul-ai-trials');
  if (args.includes('--helper-child')) {
    const h = await help({ dir: get('--helper-child'), line: get('--line'), restart: () => process.exit(AGAIN) }).catch((e) => { console.error(e.message); process.exit(1); });
    let last = '';
    h.on('change', () => { const { connected, trouble, main: m } = h.status(), now = connected ? `Connected with ${m}.` : trouble || 'Not connected.'; if (now !== last) console.log(last = now); });
  } else if (args.includes('--helper')) {
    // The program is started again when the test wants that, like after a crash.
    const dir = await fs.mkdtemp(path.join(await fs.mkdir(base, { recursive: true }).then(() => base), 'helper-'));
    console.log(`${hostname()} helps now. Leave this window open until the main computer has finished. Then press Ctrl+C.`);
    for (let line = get('--helper'); ; line = '') {
      const code = await new Promise((r) => { fork(fileURLToPath(import.meta.url), ['--helper-child', dir, ...(line ? ['--line', line] : [])]).once('exit', r); });
      if (code !== AGAIN) process.exit(code || 0);
      console.log('Started again, as the test wants it.');
    }
  } else {
    const dir = path.join(base, `${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}-two-computers`);
    await fs.mkdir(dir, { recursive: true });
    const r = await main({ dir, port: Number(get('--port')) || 4873, say: console.log, ...(get('--address') ? { where: () => [get('--address')] } : {}),
      invited: (line) => console.log(`On the other computer, in the folder of simul ai, enter this within ten minutes:\n\n  node trial/two.mjs --helper "${line}"\n`),
      unplug: args.includes('--no-unplug') ? null : { off: () => console.log('\nNow switch off the network of the OTHER computer (Wi-Fi off, or pull the cable). You have five minutes.\n'), on: () => console.log('\nThe break was noticed. Switch the network of the other computer on again.\n') } });
    await fs.writeFile(path.join(dir, 'report.md'), asPage(r));
    console.log(`\n${asPage(r)}\n${path.join(dir, 'report.md')}`);
    process.exit(r.passed ? 0 : 1);
  }
}

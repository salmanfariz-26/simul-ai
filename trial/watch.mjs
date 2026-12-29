// Looks twice a second at everything a trial started: how much memory and computing it needs together, and which
// programs of the agents really ran. Other programs of the user are never looked at closer than by their number.
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { footprints } from '../box/box.mjs';

const seconds = (s) => { const [rest, d = 0] = s.split('-').reverse(); return rest.split(':').reduce((n, x) => n * 60 + parseFloat(x), 0) + d * 86400; };

export function list() {
  return new Promise((resolve) => execFile('ps', ['-A', '-ww', '-o', 'pid=,ppid=,rss=,time=,args='], { maxBuffer: 5e7 }, (_, out) => {
    resolve(String(out || '').split('\n').map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(.*)$/)).filter(Boolean).map(([, pid, parent, kb, time, args]) => ({ pid: +pid, parent: +parent, mb: kb / 1024, cpu: seconds(time), args })));
  }));
}

// How much memory each of these programs needs. What programs share, such as the code of the same browser, is in the
// memory once, but "ps" tells it for each of them. So Linux is asked for the fair part of each program (PSS), and a Mac
// for the number that its Activity Monitor shows. way: 'shared once' or, where neither works, 'shared each time'.
export async function memoryOf(pids) {
  let mb = new Map();
  if (process.platform === 'linux') await Promise.all(pids.map(async (pid) => { const kb = (await fs.readFile(`/proc/${pid}/smaps_rollup`, 'utf8').catch(() => '')).match(/^Pss:\s+(\d+)/m)?.[1]; if (kb) mb.set(pid, kb / 1024); }));
  if (process.platform === 'darwin') {
    const all = footprints(await new Promise((r) => { execFile('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem'], { maxBuffer: 5e6 }, (_, out) => r(String(out || ''))); }));
    mb = new Map(pids.filter((p) => all.has(p)).map((p) => [p, all.get(p)]));
  }
  if (mb.size || !pids.length) return { way: 'shared once', mb };
  const simple = new Map((await list()).map((p) => [p.pid, p.mb]));
  return { way: 'shared each time', mb: new Map(pids.filter((p) => simple.has(p)).map((p) => [p, simple.get(p)])) };
}

// programs: { agent id: the paths of its program }. end() gives { memory: MB, way: how it was counted, cpu: seconds, most: programs at once,
// started: [{ agent, pid, from, to }] }. The memory is looked at every two seconds, because that is more work. Only programs that were alive
// during a look are counted, and Linux tells the computing time in whole seconds, so both are lowest values.
export function watch({ root = process.pid, programs = {}, every = 500 } = {}) {
  const cpu = new Map(), started = new Map();
  let memory = 0, way = '', most = 0, busy = null, asked = 0;
  const look = async () => {
    const all = await list(), mine = new Set([root]);
    for (let n = 0; n !== mine.size;) { n = mine.size; for (const p of all) if (mine.has(p.parent)) mine.add(p.pid); }
    const own = all.filter((p) => mine.has(p.pid) && !/^(ps -A -ww|\/usr\/bin\/top -l 1)/.test(p.args));
    if (Date.now() - asked >= 2000) {
      asked = Date.now();
      const m = await memoryOf(own.map((p) => p.pid));
      ({ way } = m);
      memory = Math.max(memory, [...m.mb.values()].reduce((a, b) => a + b, 0));
    }
    most = Math.max(most, own.length);
    // Some programs hand over to another file of the same name right after their start.
    const is = (args, f) => f && (args.includes(f) || path.basename(args.split(' ')[0]) === path.basename(f)), whose = new Map(own.map((p) => [p.pid, Object.keys(programs).find((id) => programs[id].some((f) => is(p.args, f)))]));
    for (const p of own) {
      cpu.set(p.pid, Math.max(cpu.get(p.pid) || 0, p.cpu));
      // A program that starts itself once more is still the same one.
      const agent = whose.get(p.pid);
      if (!agent || whose.get(p.parent) === agent) continue;
      if (started.has(p.pid)) started.get(p.pid).to = Date.now(); else started.set(p.pid, { agent, pid: p.pid, from: Date.now(), to: Date.now() });
    }
  };
  const first = cpu, tick = () => { busy ||= look().finally(() => { busy = null; }); return busy; }, timer = setInterval(tick, every);
  let before = 0;
  const ready = tick().then(() => { before = [...first.values()].reduce((a, b) => a + b, 0); });
  return { async end() { clearInterval(timer); await ready; await tick(); await busy; return { memory: Math.round(memory), way, cpu: Math.round(([...cpu.values()].reduce((a, b) => a + b, 0) - before) * 10) / 10, most, started: [...started.values()] }; } };
}

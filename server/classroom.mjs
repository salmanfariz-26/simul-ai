// The classroom: AIs that are reached with API keys talk about a project and build it in a copy. It is the way to use
// simul ai without the three coding agents, or with other services.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { exists, importFolder, listFiles } from '../files.mjs';
import { PRACTICE_NAMES, PRACTICE_REQUEST } from '../classroom/practice.mjs';
import { providers } from '../classroom/providers.mjs';
import { KINDS, Record } from '../team/record.mjs';
import { LEVELS, Room } from '../classroom/room.mjs';
import { abilities } from '../classroom/runner.mjs';
import { projectFolder } from './folder.mjs';
import { Bad, body, events, firstPage, send, show } from './http.mjs';

export async function classroom({ home, userHome, keys, view, told = () => {} }) {
  const rooms = new Map(), record = await new Record(path.join(home, '.record.json')).load();

  function folder(id) {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id || '')) throw new Bad('Unknown project.', 404);
    return path.join(home, id);
  }
  const saved = (id) => fs.readFile(path.join(folder(id), '.simul', 'room.json'), 'utf8').then(JSON.parse).catch(() => null);

  async function projects() {
    const out = [];
    for (const d of await fs.readdir(home, { withFileTypes: true })) {
      if (!d.isDirectory() || !/^[a-z0-9]/.test(d.name)) continue;
      const old = await saved(d.name).catch(() => null);
      if (!old) continue;
      const end = old.history.findLast((e) => e.type === 'status'), state = rooms.get(d.name)?.status || end?.status || '';
      out.push({ id: d.name, kind: 'classroom', title: old.title, folder: folder(d.name), at: old.history.at(-1)?.at || 0, state: state === 'running' && !rooms.has(d.name) ? 'stopped' : state, open: end?.open });
    }
    return out;
  }

  function seats(list, practice) {
    if (practice) return PRACTICE_NAMES.map((name) => ({ name, provider: 'practice', model: 'script' }));
    if (!Array.isArray(list) || list.length < 1 || list.length > 6) throw new Bad('Choose between 1 and 6 AIs.');
    const count = {}, used = {};
    for (const s of list) {
      if (!Object.hasOwn(providers, s?.provider) || providers[s.provider].hidden) throw new Bad('Unknown AI service.');
      count[providers[s.provider].label] = (count[providers[s.provider].label] || 0) + 1;
    }
    return list.map((s) => {
      const p = providers[s.provider], key = p.needsKey ? keys.of(s.provider) : '';
      if (p.needsKey && !key) throw new Bad(p.address ? 'Say where your local model runs first.' : `Add an API key for ${p.label} first.`);
      if (!/^[\w.:\/-]{1,100}$/.test(s.model || '')) throw new Bad(`Choose a model for ${p.label}.`);
      used[p.label] = (used[p.label] || 0) + 1;
      return { name: count[p.label] > 1 ? `${p.label} ${used[p.label]}` : p.label, provider: s.provider, model: s.model, key };
    });
  }

  // What becomes of a class. The app tells the user when it is over.
  const listen = (room) => room.on('event', (e) => { if (e.type === 'status') told({ id: room.id, way: room.id, title: room.title, state: e.status, text: e.reason || '' }); });

  async function start(b) {
    const request = b.practice ? PRACTICE_REQUEST : String(b.request || '').trim();
    if (!request) throw new Bad('Describe the project first.');
    const from = b.practice || b.id ? null : await projectFolder(b.folder, { home, userHome });
    const maxCalls = Math.min(500, Math.max(10, Number(b.maxCalls) || 150));
    // The practice script plays the whole routine, so it always runs as a deep class.
    const mode = b.practice ? 'deep' : Object.hasOwn(LEVELS, b.mode) ? b.mode : 'auto', options = { seats: seats(b.seats, b.practice), maxCalls, mode, record };

    if (b.id) {
      const now = rooms.get(b.id);
      if (now?.status === 'running') throw new Bad('This class is still working.');
      const old = await saved(b.id);
      if (!old) throw new Bad('Unknown project.', 404);
      const room = new Room({ id: b.id, dir: folder(b.id), title: old.title, ...options, history: now?.history || old.history });
      rooms.set(b.id, room);
      listen(room);
      now?.emit('replaced');
      room.start(request);
      return room;
    }

    const first = request.split('\n')[0].trim();
    const title = first.length > 70 ? `${first.slice(0, 70).replace(/\s+\S*$/, '').replace(/[\s,;:.]+$/, '')}…` : first;
    const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';
    let id = slug;
    for (let n = 2; exists(path.join(home, id)); n++) id = `${slug}-${n}`;
    const dir = folder(id);

    await fs.mkdir(dir);
    if (from) await importFolder(from, dir);

    const room = new Room({ id, dir, title, ...options });
    rooms.set(id, room);
    listen(room);
    room.start(request);
    return room;
  }

  // Gives false for a request that is not meant for the classroom.
  async function answer(req, res, url, [what, id]) {
    const route = `${req.method} ${what}`;
    if (route === 'GET classroom') {
      const can = await abilities();
      return send(res, {
        providers: Object.entries(providers).filter(([, p]) => !p.hidden).map(([pid, p]) => ({
          id: pid, label: p.label, sub: p.sub, needsKey: p.needsKey, address: p.address, keyUrl: p.keyUrl, model: p.model, models: p.fallbackModels,
          key: p.needsKey ? keys.shown(pid) : '', fromEnv: p.needsKey && !keys.saved[pid] && !!keys.of(pid),
        })),
        levels: LEVELS,
        testing: { code: can.node, page: !!can.chrome, why: can.why, detail: can.detail },
        record: { kinds: KINDS, rows: Object.entries(record.rows).map(([who, kinds]) => ({ who: who.slice(who.indexOf(':') + 1), kinds })) },
      });
    }
    if (route === 'POST key') {
      const b = await body(req), p = Object.hasOwn(providers, b.provider) && providers[b.provider];
      if (!p || p.hidden) throw new Bad('Unknown AI service.');
      if (b.remove) { await keys.save(b.provider, ''); return send(res, { key: keys.shown(b.provider) }); }
      const key = String(b.key || '').trim();
      // Asking for the model list proves the key works and costs nothing.
      const models = await p.models({ key: key || keys.of(b.provider) }).catch((e) => { throw new Bad(e.message); });
      if (key) await keys.save(b.provider, key);
      return send(res, { models, key: p.needsKey ? keys.shown(b.provider) : '' });
    }
    if (route === 'POST start') return send(res, { id: (await start(await body(req))).id });
    if (route === 'POST stop') { rooms.get(id)?.stop(); return send(res, {}); }
    if (route === 'POST say') {
      const text = String((await body(req)).text || '').trim(), room = rooms.get(id);
      if (!text || room?.status !== 'running') throw new Bad('The class is not working right now.');
      room.say('you', text);
      return send(res, {});
    }
    if (route === 'POST open') { if (!exists(folder(id))) throw new Bad('Unknown project.', 404); show(folder(id)); return send(res, {}); }
    if (route === 'GET files') {
      const files = await listFiles(folder(id)).catch(() => []);
      return send(res, { files, dir: folder(id), view: view(id, firstPage(files.map((f) => f.path))) });
    }
    if (route === 'GET file') {
      const f = (await listFiles(folder(id)).catch(() => [])).find((x) => x.path === url.searchParams.get('path'));
      if (!f) throw new Bad('File not found.', 404);
      if (f.size > 1_000_000) throw new Bad('This file is too large to show here.');
      return send(res, { text: await fs.readFile(path.join(folder(id), f.path), 'utf8') });
    }
    if (route === 'GET room') {
      const room = rooms.get(id), old = room || await saved(id);
      if (!old) throw new Bad('Unknown project.', 404);
      const { push, gone, end } = events(res);
      push({ type: 'hello', title: old.title, running: room?.status === 'running', history: old.history });
      if (!room) return end();
      room.on('event', push);
      room.once('replaced', end);
      gone.then(() => { room.off('event', push); room.off('replaced', end); });
      return undefined;
    }
    return false;
  }

  const close = () => Promise.all([...rooms.values()].filter((r) => r.status === 'running').map((r) => { r.stop(); return r.done; }));
  return { answer, projects, folder, close };
}

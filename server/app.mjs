// simul ai as the desktop app starts it. The app is only a window: it hears from here where the page is and how the
// teams are doing. When the window is gone, for whatever reason, everything here ends too.
import path from 'node:path';
import { shellPath } from '../agents/find.mjs';
import { firstLine } from '../team/words.mjs';
import { start } from './start.mjs';

// What the user wants to hear while they do something else. The beginning is no news to them, and their own click neither.
const NEWS = { done: 'The team has finished', incomplete: 'The team is not finished', failed: 'This did not work', budget: 'The team waits for you', limit: 'The team has to wait' };

export async function inApp({ home, port }) {
  let simul, ending;
  const tell = (m) => new Promise((ok) => { if (process.connected) process.send(m, ok); else ok(); });
  const end = () => (ending ||= (async () => {
    setTimeout(() => process.exit(1), 20000).unref();
    await simul?.close();
    process.exit(0);
  })());
  process.on('disconnect', end);
  process.on('SIGTERM', end);
  process.on('message', (m) => { if (m?.type === 'close') end(); });

  // An app that was started with a double-click knows only the folders of the system. The Node that comes with the app
  // stands last: it is for computers that have none, so that projects in JavaScript can be tested there too.
  if (process.platform !== 'win32') process.env.PATH = await shellPath();
  process.env.PATH = [...new Set([...(process.env.PATH || '').split(path.delimiter), path.dirname(process.execPath)])].filter(Boolean).join(path.delimiter);

  const working = new Map();
  const told = (p) => {
    const title = p.state === 'done' && p.mode === 'direct' ? 'There is an answer for you' : NEWS[p.state === 'paused' ? p.why : p.state];
    if (p.state === 'running') working.set(p.id, p.title); else working.delete(p.id);
    tell({ type: 'work', working: [...working].map(([id, name]) => ({ id, title: name })), ...(title ? { tell: { way: p.way, title, text: [p.title, firstLine(p.text, 160)].filter(Boolean).join(': ') } } : {}) });
  };
  try { simul = await start({ home, port, told, log: 'The log in the menu Help' }); } catch (e) {
    if (!e.way) console.error(e);
    await tell(e.way ? { type: 'open', ...e.way, other: true } : { type: 'trouble', text: e.message });
    process.exit(e.way ? 0 : 1);
  }
  if (ending) return;
  console.log(`simul ai is open at ${simul.address}, projects are in ${home}`);
  tell({ type: 'open', ...simul.way });
}

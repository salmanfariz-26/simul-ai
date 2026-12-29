// Starts simul ai on this computer and opens it in the browser: node server.mjs
// The desktop app starts the same program. It gets a line to it, and then nothing here is meant for a Terminal.
import { homedir } from 'node:os';
import path from 'node:path';
import { inApp } from './server/app.mjs';
import { show } from './server/http.mjs';
import { start } from './server/start.mjs';

const home = process.env.SIMUL_HOME || path.join(homedir(), 'simul-ai-projects'), port = Number(process.env.PORT || 4870);
if (process.send) await inApp({ home, port }); else {
  const simul = await start({ home, port }).catch((e) => {
    if (!e.way) throw e;
    console.log(`\n  simul ai is open already, at ${e.way.url}\n`);
    if (!process.env.SIMUL_NO_BROWSER) show(e.way.file);
  });
  if (simul) {
    console.log(`\n  simul ai is open at ${simul.way.url}\n  This address is only for you, on this computer.\n\n  Projects are saved in ${home}\n  Press Ctrl+C here to close it.\n`);
    if (!process.env.SIMUL_NO_BROWSER) show(simul.way.file);
    // Ctrl+C, closing the Terminal window and shutting down all stop the teams first, so no agent and no test is left running.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, async () => {
      setTimeout(() => process.exit(1), 20000).unref();
      await simul.close();
      process.exit(0);
    });
  }
}

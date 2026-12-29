// Runs inside the locked box on Linux, where there is no network: what a program wants to download goes through this
// helper to the door of simul ai, a socket file that only lets the addresses on its list pass.
// node bridge.mjs <door> <password> <program> [arguments]
import { spawn } from 'node:child_process';
import net from 'node:net';

const [door, pass, file, ...args] = process.argv.slice(2);
const server = net.createServer((c) => {
  const up = net.connect(door);
  for (const [a, b] of [[c, up], [up, c]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); a.pipe(b); }
});
server.listen(0, '127.0.0.1', () => {
  const u = `http://simul:${pass}@127.0.0.1:${server.address().port}`;
  const p = spawn(file, args, { stdio: 'inherit', env: { ...process.env, HTTPS_PROXY: u, https_proxy: u, HTTP_PROXY: u, http_proxy: u, NO_PROXY: '', no_proxy: '' } });
  p.on('error', (e) => { console.error(e.message); process.exit(127); });
  p.on('close', (code) => process.exit(code ?? 1));
});

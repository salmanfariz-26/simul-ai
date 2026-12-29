// A stand-in for the internet with a package registry in it, so that installing can be tested without a network:
// a proxy, as many companies have one, that leads every address to one pretend registry.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';

// packages: { name: { files: { 'index.js': '…' }, scripts } }. Returns { env, asked, close }.
export async function pretendRegistry(dir, packages) {
  await fs.mkdir(dir, { recursive: true });
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=registry.npmjs.org', '-addext', 'subjectAltName=DNS:registry.npmjs.org'], { stdio: 'pipe' });
  const made = {};
  for (const [name, p] of Object.entries(packages)) {
    const root = path.join(dir, name, 'package'), info = { name, version: '1.0.0', main: 'index.js', ...(p.scripts ? { scripts: p.scripts } : {}) };
    await fs.mkdir(root, { recursive: true });
    for (const [f, text] of Object.entries({ 'package.json': JSON.stringify(info), ...p.files })) await fs.writeFile(path.join(root, f), text);
    const file = path.join(dir, `${name}.tgz`);
    execFileSync('tar', ['-czf', file, '-C', path.join(dir, name), 'package']);
    const data = await fs.readFile(file);
    made[name] = { data, info: { ...info, ...(p.scripts ? { hasInstallScript: true } : {}), dist: { tarball: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`, integrity: `sha512-${createHash('sha512').update(data).digest('base64')}`, shasum: createHash('sha1').update(data).digest('hex') } } };
  }
  const asked = [];
  const registry = https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (q, r) => {
    asked.push(q.url);
    const name = q.url.split('/')[1].split('?')[0], p = made[name];
    if (!p) { r.writeHead(404, { 'content-type': 'application/json' }); r.end('{"error":"Not found"}'); return; }
    if (q.url.endsWith('.tgz')) { r.writeHead(200, { 'content-type': 'application/octet-stream' }); r.end(p.data); return; }
    r.writeHead(200, { 'content-type': 'application/json' });
    r.end(JSON.stringify({ name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': p.info } }));
  });
  await new Promise((r) => registry.listen(0, '127.0.0.1', r));
  const proxy = http.createServer().on('connect', (q, c) => { const s = net.connect(registry.address().port, '127.0.0.1', () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); s.pipe(c); c.pipe(s); }); s.on('error', () => c.destroy()); c.on('error', () => s.destroy()); });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${proxy.address().port}`;
  const { http_proxy, https_proxy, HTTP_PROXY, NO_PROXY, no_proxy, ...env } = process.env;
  return { env: { ...env, HTTPS_PROXY: url, NODE_EXTRA_CA_CERTS: cert }, asked, close: () => { for (const s of [proxy, registry]) { s.close(); s.closeAllConnections(); } } };
}

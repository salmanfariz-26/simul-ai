// Brings the Node that goes into the app: the official build of nodejs.org for one system. It is only used when it is
// exactly the file whose sum stands here. The sums come from SHASUMS256.txt of this version, which Node signs.
// node node.mjs [mac|win|linux] [arm64|x64], without anything for this computer
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const VERSION = 'v26.15.1';
const SUMS = {
  'darwin-arm64.tar.gz': '61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515',
  'darwin-x64.tar.gz': 'e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32',
  'linux-arm64.tar.gz': '445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5',
  'linux-x64.tar.gz': '1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd',
  'win-arm64.zip': '41319cc1ed09ff2ec785fcc23343867d03e9479c5ebed3546a7fa50fb220729a',
  'win-x64.zip': 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e',
};

const [os = { darwin: 'mac', win32: 'win' }[process.platform] || 'linux', arch = process.arch] = process.argv.slice(2);
const windows = os === 'win', name = `${os === 'mac' ? 'darwin' : os}-${arch}.${windows ? 'zip' : 'tar.gz'}`, vendor = path.join(import.meta.dirname, 'vendor'), out = path.join(vendor, `${os}-${arch}`), mark = path.join(out, VERSION);
if (!SUMS[name]) throw new Error(`There is no sum for ${name} here.`);
if (existsSync(mark)) { console.log(`Node ${VERSION} for ${os} ${arch} is here already.`); process.exit(); }

const url = `https://nodejs.org/dist/${VERSION}/node-${VERSION}-${name}`, res = await fetch(url);
if (!res.ok) throw new Error(`${url} answered ${res.status}.`);
const data = Buffer.from(await res.arrayBuffer()), sum = createHash('sha256').update(data).digest('hex');
if (sum !== SUMS[name]) throw new Error(`${url} is not the file it should be. Its sum is ${sum}.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(vendor, { recursive: true });
const dir = mkdtempSync(path.join(vendor, 'new-')), file = path.join(dir, name);
writeFileSync(file, data);
// The tar of Mac and Windows opens both kinds.
const zip = windows && process.platform === 'linux', r = zip ? spawnSync('unzip', ['-q', file, '-d', dir]) : spawnSync('tar', ['-xf', file, '-C', dir]);
if (r.status !== 0) throw new Error(`${name} could not be opened. ${r.error?.message || r.stderr}`);
// Only what runs programs and installs packages. The headers and the handbook stay out.
const from = path.join(dir, readdirSync(dir).find((d) => d.startsWith('node-')));
for (const part of windows ? ['node.exe', 'npm', 'npm.cmd', 'npx', 'npx.cmd', 'node_modules/npm', 'LICENSE'] : ['bin/node', 'bin/npm', 'bin/npx', 'lib/node_modules/npm', 'LICENSE']) cpSync(path.join(from, part), path.join(out, part), { recursive: true, verbatimSymlinks: true });
writeFileSync(mark, '');
rmSync(dir, { recursive: true });
console.log(`Node ${VERSION} for ${os} ${arch} is in ${path.relative(process.cwd(), out)}`);

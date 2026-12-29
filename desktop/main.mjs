// The desktop app of simul ai. It is only the window: simul ai itself runs beside it as a program of its own, with the
// official Node that comes with the app. Electron has a Node of its own too, but with another library for encryption, in
// which the line between two computers does not work.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, screen, session, shell } from 'electron';

const MAC = process.platform === 'darwin', WINDOWS = process.platform === 'win32', HERE = import.meta.dirname;
const PARTS = app.isPackaged ? process.resourcesPath : null;
const PROGRAM = PARTS ? path.join(PARTS, 'simul-ai', 'server.mjs') : path.join(HERE, '..', 'server.mjs');
const NODE = PARTS ? path.join(PARTS, 'node', ...(WINDOWS ? ['node.exe'] : ['bin', 'node'])) : process.env.npm_node_execpath || 'node';

let win = null, engine = null, leaving = false, awake = null;
let at = { url: '', file: '', address: '', other: false }; // where simul ai is. other: it was open already, started from a Terminal
let working = [], starts = [];
const file = (name) => path.join(app.getPath('userData'), name);
const log = () => path.join(app.getPath('logs'), 'simul-ai.log');

// Two apps would be two windows for the same teams. The second start shows the window of the first one.
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on('second-instance', () => show());
  // On a Mac an app stays in the Dock when its window is closed, and its teams go on. Everywhere else it ends.
  app.on('window-all-closed', () => { if (!MAC || leaving) app.quit(); });
  app.on('before-quit', (e) => { if (engine) { e.preventDefault(); leave(); } });
  // Whatever a page tries to open, it never gets a window in this app.
  app.on('web-contents-created', (_, page) => {
    page.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
    page.on('will-navigate', (e) => { if (!ours(e.url)) { e.preventDefault(); outside(e.url); } });
    page.on('will-attach-webview', (e) => e.preventDefault());
  });
  app.whenReady().then(ready);
}

function ready() {
  // The computer shuts down or the user logs out: no question then, the work so far is saved anyway.
  powerMonitor.on('shutdown', () => { leaving = true; engine?.send({ type: 'close' }); });
  // Except on a Mac, Electron would get the word lists for the spell checker from a server of Google.
  if (!MAC) session.defaultSession.setSpellCheckerLanguages([]);
  const may = (page, right, from) => right === 'clipboard-sanitized-write' && ours(from);
  session.defaultSession.setPermissionRequestHandler((page, right, done, about) => done(may(page, right, about.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((page, right, from) => may(page, right, from));
  ipcMain.handle('folder', async (e) => {
    if (e.senderFrame !== win?.webContents.mainFrame || !ours(e.senderFrame.url)) return null;
    const { filePaths } = await dialog.showOpenDialog(win, { title: 'The folder of your project', properties: ['openDirectory', 'createDirectory'] });
    return filePaths[0] || null;
  });
  menu();
  begin();
  show();
  app.on('activate', () => show());
}

function ours(url) { return !!at.address && URL.canParse(url) && new URL(url).origin === at.address; }
function outside(url) { if (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) shell.openExternal(url); }

// ---- the program behind the window ----

// An AppImage tells its programs to use its own folders and libraries. The agents need those of the computer.
function environment() {
  const env = { ...process.env }, { APPDIR } = env;
  delete env.ELECTRON_RUN_AS_NODE;
  if (APPDIR) for (const k of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PYTHONPATH', 'PERLLIB', 'QT_PLUGIN_PATH']) if (env[k]) env[k] = env[k].split(':').filter((d) => d && !d.startsWith(APPDIR)).join(':');
  return env;
}

function begin() {
  mkdirSync(path.dirname(log()), { recursive: true });
  try { if (statSync(log()).size > 2e6) renameSync(log(), `${log()}.old`); } catch { /* there is none yet */ }
  const out = openSync(log(), 'a'), p = engine = spawn(NODE, [PROGRAM], { cwd: homedir(), env: environment(), stdio: ['ignore', out, out, 'ipc'], windowsHide: true });
  closeSync(out);
  starts = [...starts, Date.now()].filter((t) => t > Date.now() - 120e3);
  p.on('message', hear);
  p.on('error', (e) => { if (engine === p) { engine = null; trouble(e.message); } });
  p.on('exit', (code) => {
    if (engine !== p) return;
    engine = null;
    work([]);
    if (leaving) return app.quit();
    if (code === 0 || trouble.shown) return; // it was asked to end, or another one is open already
    // It ended by itself. The projects are on the disk, so it is started again, but not for ever.
    if (starts.length < 4) setTimeout(begin, 1000); else trouble('It ended by itself several times.');
  });
}

function hear(m) {
  if (m.type === 'trouble') return trouble(m.text);
  if (m.type === 'open') {
    const before = at.address;
    at = { url: m.url, file: m.file, address: new URL(m.url).origin, other: !!m.other };
    // After a new start the open page finds its way back by itself, as long as the address is the same.
    if (win && before !== at.address) win.loadURL(at.url);
  }
  if (m.type === 'work') { work(m.working); if (m.tell) tell(m.tell); }
}

// While a team is at work the computer does not go to sleep by itself.
function work(list) {
  working = list;
  if (working.length && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
  if (!working.length && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}

function tell({ way, title, text }) {
  if (win?.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title, body: text });
  n.on('click', () => { show(); go(way); });
  n.show();
  win?.flashFrame(true);
}

async function trouble(text) {
  if (trouble.shown) return;
  trouble.shown = true;
  const { response } = await dialog.showMessageBox({ type: 'error', message: 'simul ai could not start', detail: `${text}\n\nMore about it is in the log.`, buttons: ['Try again', 'Show the log', 'Quit'], defaultId: 0, cancelId: 2 });
  trouble.shown = false;
  if (response === 1) shell.showItemInFolder(log());
  if (response === 0) { starts = []; begin(); } else app.quit();
}

// Asks first when somebody is at work, then lets everything end in order: the agents, their tests, and the server.
async function leave() {
  if (leaving) return;
  leaving = true;
  if (working.length) {
    show();
    const names = working.map((p) => `"${p.title}"`).join(' and ');
    const { response } = await dialog.showMessageBox(win, { type: 'question', message: 'The team is still working', detail: `If you quit now, the work on ${names} stops. Everything so far is saved, and you can continue it later.`, buttons: ['Keep working', 'Stop the work and quit'], defaultId: 0, cancelId: 0 });
    if (response !== 1) { leaving = false; return; }
  }
  if (!engine) return app.quit();
  const p = engine;
  p.send({ type: 'close' });
  setTimeout(() => p.kill('SIGKILL'), 25e3).unref();
}

// ---- the window ----

function show() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  let last = {};
  try { last = JSON.parse(readFileSync(file('window.json'), 'utf8')); } catch { /* the first time */ }
  const { workArea: room } = screen.getPrimaryDisplay(), seen = screen.getAllDisplays().some(({ workArea: d }) => last.x >= d.x - 20 && last.y >= d.y - 20 && last.x < d.x + d.width - 80 && last.y < d.y + d.height - 80);
  win = new BrowserWindow({
    width: Math.min(last.width || 1440, room.width), height: Math.min(last.height || 900, room.height), ...(seen ? { x: last.x, y: last.y } : {}), minWidth: 380, minHeight: 480,
    title: 'simul ai', backgroundColor: '#25211d', autoHideMenuBar: true, ...(process.platform === 'linux' ? { icon: path.join(HERE, 'build', 'icon.png') } : {}),
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: MAC },
  });
  if (last.full) win.maximize();
  win.on('close', (e) => {
    try { writeFileSync(file('window.json'), JSON.stringify({ ...win.getNormalBounds(), full: win.isMaximized() })); } catch { /* it then opens in the middle next time */ }
    if (!MAC && engine) { e.preventDefault(); leave(); }
  });
  win.on('closed', () => { win = null; });
  win.on('focus', () => win.flashFrame(false));
  if (at.url) win.loadURL(at.url); else win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(readFileSync(path.join(HERE, 'wait.html'), 'utf8'))}`);
}

// A page of simul ai, by what stands behind the # of its address.
function go(way = '') { show(); if (at.address) win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(way)}`).catch(() => {}); }

function menu() {
  const line = { type: 'separator' }, items = [
    ...(MAC ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New project', accelerator: 'CmdOrCtrl+N', click: () => go('') },
      // Through a file that only the user can read. The address has the pass word in it, and would stand in the list of programs.
      { label: 'Open in the browser', click: () => { if (at.file) shell.openPath(at.file); } }, line, { role: MAC ? 'close' : 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, line, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, line, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Show the log', click: () => shell.showItemInFolder(log()) }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(items));
}

// Opens a window of the Terminal in which one program of the user runs, such as the sign-in of an agent. simul ai only
// opens the window. What happens in it is between the user and that program, and nothing of it comes back here.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { findProgram } from '../agents/find.mjs';

const END = 'You can close this window and go back to simul ai.';
// The programs that are a Terminal on Linux, and what each of them wants to hear before the command.
const LINUX = [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['ptyxis', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['kitty'], ['alacritty', '-e'], ['foot'], ['xterm', '-e']];

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const sh = (about, command, stay) => `#!/bin/sh
clear 2>/dev/null
printf '%s\\n\\n' ${quote(about)}
${command.map(quote).join(' ')}
printf '\\n%s\\n' ${quote(END)}
${stay ? 'read _\n' : ''}`;
// In a command file a percent sign stands for a variable, and some other signs for the end of a command.
const plain = (s) => String(s).replace(/%/g, '%%'), said = (s) => plain(s).replace(/[&|<>^]/g, '^$&');
const cmd = (about, command) => ['@echo off', `echo ${said(about)}`, 'echo.', `cmd /d /s /c "${command.map((s) => `"${plain(s)}"`).join(' ')}"`, 'echo.', `echo ${said(END)}`, ''].join('\r\n');

// dir: where the small file with the command is written. Gives the way to it.
export async function inTerminal({ file, args = [], about, dir, env = process.env, platform = process.platform, run = spawn }) {
  const script = path.join(dir, `window.${{ darwin: 'command', win32: 'cmd' }[platform] || 'sh'}`), command = [file, ...args];
  let program = 'open', before = [], options = {};
  if (platform === 'win32') { program = 'cmd.exe'; before = ['/d', '/s', '/c', `"start "simul ai" "${script}""`]; options = { windowsVerbatimArguments: true, windowsHide: true }; }
  else if (platform !== 'darwin') {
    for (const [name, ...first] of LINUX) { program = await findProgram(name, { env, platform, usual: false }); before = first; if (program) break; }
    if (!program) throw new Error(`There is no Terminal that simul ai knows on this computer. Open one yourself and write: ${[path.basename(file), ...args].join(' ')}`);
  }
  await fs.rm(script, { force: true });
  await fs.writeFile(script, platform === 'win32' ? cmd(about, command) : sh(about, command, platform !== 'darwin'), { mode: 0o700 });
  const p = run(program, platform === 'win32' ? before : [...before, script], { stdio: 'ignore', detached: true, env, ...options });
  if (p) await new Promise((ok, no) => { p.once('error', no); p.once('spawn', ok); p.unref(); });
  return script;
}

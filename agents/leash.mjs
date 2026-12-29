// When simul ai ends in order, it ends its programs itself. When it is killed or crashes, it cannot. An agent in the
// middle of a turn would then go on alone, use up the plan, and write into a folder in which the next start works
// already. So a small shell script stands beside simul ai as long as something runs. It hears which programs there are,
// and as soon as the line to simul ai breaks, it ends the ones that are left: first politely, then for good.
import { spawn } from 'node:child_process';

const SCRIPT = `trap '' HUP INT QUIT TERM
all=' '
while read -r what pid; do
  case $what in
    hold) all="$all$pid " ;;
    free) case "$all" in *" $pid "*) all="\${all%% $pid *} \${all#* $pid }" ;; esac ;;
  esac
done
[ -z "\${all# }" ] && exit
for p in $all; do kill -s TERM -- "-$p"; done 2>/dev/null
sleep 2
for p in $all; do kill -s KILL -- "-$p"; done 2>/dev/null`;

const held = new Set();
let keeper = null;
const say = (line) => { keeper?.stdin.write(`${line}\n`); };

// pid: a program that was started with a group of its own. Gives the function to call when it has ended.
export function hold(pid) {
  // Windows ends them by itself: the programs that run there stop when their input is closed.
  if (!pid || process.platform === 'win32') return () => {};
  if (!keeper) {
    keeper = spawn('/bin/sh', ['-c', SCRIPT], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], cwd: '/', env: { PATH: '/usr/bin:/bin' } });
    const own = keeper, lost = () => { if (keeper === own) keeper = null; };
    keeper.on('error', lost).on('exit', lost);
    keeper.stdin.on('error', lost);
    // It never keeps simul ai from ending.
    keeper.unref();
    keeper.stdin.unref();
    for (const p of held) say(`hold ${p}`);
  }
  held.add(pid);
  say(`hold ${pid}`);
  return () => {
    if (!held.delete(pid)) return;
    say(`free ${pid}`);
    if (!held.size) { keeper?.stdin.end(); keeper = null; }
  };
}

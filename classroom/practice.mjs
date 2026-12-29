// A scripted class, so the screen and the whole routine can be tried without keys or cost.
// Nothing here is written by an AI. The script always builds the same study timer.
export const PRACTICE_REQUEST = 'Make a study timer: 25 minutes of work, 5 minutes of break, start, pause and reset, and it should count finished sessions.';
export const PRACTICE_NAMES = ['Ada', 'Grace', 'Alan'];

const FILES = {
  'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Study timer</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
    <h1 id="mode">Work</h1>
    <p id="clock" role="timer">25:00</p>
    <div class="buttons">
      <button id="toggle">Start</button>
      <button id="reset">Reset</button>
    </div>
    <p>Finished sessions: <strong id="count">0</strong></p>
  </main>
  <script src="timer.js"></script>
</body>
</html>`,
  'README.md': `# Study timer

Open index.html in a browser. Press Start to begin 25 minutes of work.
A 5 minute break follows each finished session. The count stays after you close the page.`,
  'style.css': `:root { color-scheme: light; font-family: system-ui, sans-serif; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #dbe9f4; color: #16324a; transition: background .4s; }
body.break { background: #dff0dc; }
main { text-align: center; padding: 2rem; }
h1 { margin: 0; font-size: 1.5rem; }
#clock { margin: .5rem 0 1.5rem; font-size: clamp(4.5rem, 22vw, 9rem); line-height: 1; font-variant-numeric: tabular-nums; }
.buttons { display: flex; gap: .75rem; justify-content: center; }
button { font: inherit; font-size: 1.1rem; padding: .7rem 1.6rem; border: 2px solid #16324a; border-radius: .5rem; background: #fff; color: inherit; cursor: pointer; }
#toggle { background: #16324a; color: #fff; }`,
  'timer.js': (startId) => `const LENGTH = { work: 25 * 60, break: 5 * 60 };
const $ = (id) => document.getElementById(id);

let mode = 'work';
let left = LENGTH.work;
let endsAt = null;
let count = Number(localStorage.getItem('sessions')) || 0;

function show() {
  const m = String(Math.floor(left / 60)).padStart(2, '0');
  const s = String(left % 60).padStart(2, '0');
  $('clock').textContent = m + ':' + s;
  $('mode').textContent = mode === 'work' ? 'Work' : 'Break';
  $('${startId}').textContent = endsAt ? 'Pause' : 'Start';
  $('count').textContent = count;
  document.body.classList.toggle('break', mode === 'break');
}

function tick() {
  if (!endsAt) return;
  left = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
  if (left === 0) {
    if (mode === 'work') localStorage.setItem('sessions', ++count);
    mode = mode === 'work' ? 'break' : 'work';
    left = LENGTH[mode];
    endsAt = Date.now() + left * 1000;
  }
  show();
}

$('${startId}').addEventListener('click', () => {
  endsAt = endsAt ? null : Date.now() + left * 1000;
  show();
});
$('reset').addEventListener('click', () => {
  endsAt = null;
  mode = 'work';
  left = LENGTH.work;
  show();
});

setInterval(tick, 250);
show();`,
};

const block = (name, text) => `<<<FILE ${name}>>>\n${text}\n<<<END>>>`;

const TESTS = {
  3: ['tests/part3.page.js', `// page: index.html
test('starts at 25 minutes', async (t) => { t.equal(t.text('#clock'), '25:00'); });
test('start, then pause', async (t) => {
  await t.click('#toggle');
  t.equal(t.text('#toggle'), 'Pause');
  await t.waitFor(() => t.text('#clock') !== '25:00', 'the clock to move');
  await t.click('#toggle');
  t.equal(t.text('#toggle'), 'Start');
});
test('reset goes back to the beginning', async (t) => {
  await t.click('#toggle');
  await t.waitFor(() => t.text('#clock') !== '25:00', 'the clock to move');
  await t.click('#reset');
  t.equal(t.text('#clock'), '25:00');
});`],
  whole: ['tests/whole.page.js', `// page: index.html
test('shows work, the time and zero finished sessions', async (t) => {
  t.equal(t.text('#mode'), 'Work');
  t.equal(t.text('#clock'), '25:00');
  t.equal(t.text('#count'), '0');
});
test('counts down after start', async (t) => {
  await t.click('#toggle');
  await t.waitFor(() => t.text('#clock').startsWith('24:'), 'the clock to pass 25:00');
});`],
};

const PROPOSE = {
  1: { Ada: 'One page with a heading, the clock, two buttons and the count. Every id comes from the plan. The clock should be announced as a timer to screen readers.', Grace: 'Clock in the middle, buttons below, count at the bottom. Keep the markup tiny.', Alan: 'I would let the script create the whole page, so there is only one file to load.' },
  2: { Ada: 'System font, dark text on white, big buttons.', Grace: 'A clock that fills the width on phones, digits of equal width so it does not wobble, and a green page during breaks so you can see the state from across the room.', Alan: 'Plain styles, centred with grid. Digits should all have the same width.' },
  3: { Ada: 'Store the time the session ends and compare it with the clock on every update. Save the count in the browser.', Grace: 'Count down once a second and stop at zero.', Alan: 'Work from the real clock and never count ticks, because hidden tabs run slowly. Pausing stores the seconds left.' },
};
const SCORES = { 1: { Ada: 8.5, Grace: 7, Alan: 4 }, 2: { Ada: 5, Grace: 9, Alan: 6.5 }, 3: { Ada: 8, Grace: 4, Alan: 8.5 } };
const RATE = {
  1: 'Building the page from the script is risky: if the script fails, nothing shows at all. The timer role for screen readers is worth keeping.',
  2: 'The green page during breaks helps most. Everyone who mentioned equal-width digits is right about that.',
  3: 'Counting once a second goes wrong in a hidden tab. The two ideas that use the real clock are almost the same, and both are good.',
};

function script(step, d) {
  const plan = () => `\`\`\`json\n${JSON.stringify({
    must: ['25 minutes of work', '5 minutes of break', 'Start, pause and reset', 'Counts finished sessions'],
    shared: 'Plain HTML, CSS and JavaScript. Ids: mode, clock, toggle, reset, count. body.break is set during breaks. The count is saved under "sessions".',
    parts: [
      { id: 1, title: 'Page and guide', kind: 'page', files: ['index.html', 'README.md'], needs: [], brief: 'The page with the agreed ids.', done_when: ['All ids exist'] },
      { id: 2, title: 'Look and layout', kind: 'look', files: ['style.css'], needs: [], brief: 'Large clock, clear buttons.', done_when: ['Readable on a phone'] },
      { id: 3, title: 'Timer logic', kind: 'logic', files: ['timer.js'], needs: [1], brief: 'Start, pause, reset and the count.', done_when: ['Keeps correct time in a hidden tab'] },
    ] })}\n\`\`\``;
  switch (step) {
    case 'ideas': return {
      Ada: 'I would make one small page that opens with a double click, with separate files for the look and the timer. The likely trouble is ids that do not match between files, so let us fix those first.',
      Grace: 'You look at a timer from a distance, so the clock must be huge and it must be obvious whether it is work or a break. I would change the colour of the whole page.',
      Alan: 'The hard part is time itself. Browsers slow down hidden tabs, so counting seconds goes wrong. I would always compare with the real clock.',
    }[d.name];
    case 'plan': return `I used Grace's colour change for breaks, Alan's real clock and my own fixed ids. Three parts, and nobody owns one yet.\n${plan()}`;
    case 'plan-review': return `PLAN: GOOD\n${d.name === 'Grace' ? 'The break class on the body gives the design all it needs.' : 'The ids are clear, so I can work with this.'}`;
    case 'propose': return PROPOSE[d.part][d.name];
    case 'rate': return `${RATE[d.part]}\n\`\`\`json\n${JSON.stringify({ scores: Object.fromEntries(d.order.map((n, i) => ['ABC'[i], SCORES[d.part][n]])) })}\n\`\`\``;
    case 'tests': return d.part === 3 ? `I check the start time, pausing and reset.\n${block(...TESTS[3])}` : 'NO TESTS: there is nothing to check here until the timer exists.';
    case 'whole-tests': return `I check the first view and the countdown.\n${block(...TESTS.whole)}`;
    case 'work': {
      const say = { 'index.html': 'The page and the guide are ready.', 'style.css': 'The styles are ready. The page turns green during breaks.', 'timer.js': 'The timer is ready. It follows the real clock.' }[d.files[0]];
      const file = (f) => (typeof FILES[f] === 'function' ? FILES[f](d.name === 'Ada' ? 'start' : 'toggle') : f === 'index.html' ? FILES[f].replace(' role="timer"', '') : FILES[f]);
      return `${say}\n\n${d.files.map((f) => block(f, file(f))).join('\n')}`;
    }
    case 'review': return d.part === 1 && d.round === 1
      ? `VERDICT: CHANGES_REQUIRED\n${d.owner}, we agreed that screen readers should announce the clock as a timer, but the role is missing. Please add role="timer" to the clock.`
      : `VERDICT: APPROVED\n${d.part === 1 ? 'The role is there now.' : 'I followed it step by step and the names match the plan.'}`;
    case 'fix': return `You are right, I forgot it. The clock has role="timer" now.\n\n${block('index.html', FILES['index.html'])}`;
    case 'final-check': return 'VERDICT: APPROVED\nI went through the list of needs and found the code for each one. Ready, from my side.\n```json\n{"problems":[]}\n```';
    default: return 'The study timer is ready. Open index.html and press Start. You get 25 minutes of work, then a 5 minute break, and your finished sessions are counted. This was a practice run with a fixed script, so no AI wrote it.';
  }
}

export async function practiceReply({ step, data, signal, onText }) {
  const text = script(step, data);
  const speed = Number(process.env.SIMUL_PRACTICE_SPEED) || 1;
  const pause = (ms) => new Promise((ok, no) => {
    const stop = () => { clearTimeout(t); no(signal.reason); };
    const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms / speed);
    signal.addEventListener('abort', stop, { once: true });
  });
  await pause(500 + Math.random() * 900);
  const size = Math.max(6, Math.ceil(text.length / 45));
  for (let i = size; i < text.length + size; i += size) {
    onText?.(text.slice(0, i));
    await pause(70);
  }
  return { text, cut: false, usage: { input: 0, cached: 0, output: 0 } };
}

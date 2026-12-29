// Pretend model services of OpenAI, Anthropic and Google on this computer, for testing with the real programs without
// an account and without cost. brain({ maker, turn, text, results }) decides what the "model" does:
//   { say, calls: [run('ls'), write('/x/a.txt', 'text'), simul('send_message', {…})], wait, status, body,
//     usage: { fresh, written, cached, answer, thought }: how many tokens the service says it needed }
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export const run = (cmd, ms = 20000) => ({ do: 'run', cmd, ms });
export const write = (file, text) => ({ do: 'write', file, text });
export const read = (file) => ({ do: 'read', file });
export const simul = (tool, args) => ({ do: 'simul', tool, args });

const CALL = {
  openai: (c) => (c.do === 'run' ? { name: 'exec_command', args: { cmd: c.cmd, yield_time_ms: c.ms } } : c.do === 'write' ? { name: 'apply_patch', input: `*** Begin Patch\n*** Add File: ${c.file}\n${c.text.split('\n').map((l) => `+${l}`).join('\n')}\n*** End Patch` } : { name: c.tool, namespace: 'mcp__simul', args: c.args }),
  claude: (c) => (c.do === 'run' ? { name: 'Bash', args: { command: c.cmd, description: 'run' } } : c.do === 'write' ? { name: 'Write', args: { file_path: c.file, content: c.text } } : { name: `mcp__simul__${c.tool}`, args: c.args }),
  gemini: (c) => (c.do === 'read' ? { name: 'read_file', args: { Path: c.file } } : c.do === 'run' ? { name: 'run_command', args: { CommandLine: c.cmd, WaitMsBeforeAsync: c.ms, toolSummary: 'run' } } : c.do === 'write' ? { name: 'write_file', args: { Path: c.file, Content: c.text } } : { name: 'call_mcp_tool', args: { ServerName: 'simul', ToolName: c.tool, Arguments: c.args } }),
};
const flat = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text ?? flat(x.content ?? x.output ?? '')).join('\n') : c == null ? '' : JSON.stringify(c));

// What the newest request says: the texts and tool results that came after the last answer of the model.
const READ = {
  openai: (b) => { const all = b.input || [], i = all.findLastIndex((x) => x.role === 'assistant' || /_call$/.test(x.type)); const news = all.slice(i + 1); return { text: news.filter((x) => x.role === 'user').map((x) => flat(x.content)).join('\n'), results: news.filter((x) => /_output$/.test(x.type)).map((x) => flat(x.output)) }; },
  claude: (b) => { const all = b.messages || [], i = all.findLastIndex((x) => x.role === 'assistant'); const news = all.slice(i + 1).flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content)); return { text: news.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), results: news.filter((x) => x.type === 'tool_result').map((x) => flat(x.content)) }; },
  gemini: (b) => { const all = b.contents || [], i = all.findLastIndex((x) => x.role === 'model' && !x.parts?.some((p) => p.functionResponse)); const news = all.slice(i + 1).flatMap((m) => m.parts || []); return { text: news.filter((x) => x.text).map((x) => x.text).join('\n'), results: news.filter((x) => x.functionResponse).map((x) => flat(x.functionResponse.response)) }; },
};

const SEND = {
  openai(res, n, step) {
    const u = { fresh: 60, cached: 40, answer: 8, thought: 2, ...step.usage };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, x) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`), out = [], id = `resp_${n}`;
    const add = (item) => { ev('response.output_item.added', { output_index: out.length, item }); ev('response.output_item.done', { output_index: out.length, item }); out.push(item); };
    ev('response.created', { response: { id, object: 'response', status: 'in_progress', output: [] } });
    if (step.say) add({ id: `msg_${n}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: step.say, annotations: [] }] });
    step.calls.forEach((c, i) => add(c.input !== undefined ? { type: 'custom_tool_call', id: `ctc_${n}_${i}`, call_id: `call_${n}_${i}`, name: c.name, input: c.input, status: 'completed' } : { type: 'function_call', id: `fc_${n}_${i}`, call_id: `call_${n}_${i}`, name: c.name, ...(c.namespace ? { namespace: c.namespace } : {}), arguments: JSON.stringify(c.args), status: 'completed' }));
    ev('response.completed', { response: { id, object: 'response', status: 'completed', output: out, usage: { input_tokens: u.fresh + u.cached, input_tokens_details: { cached_tokens: u.cached }, output_tokens: u.answer + u.thought, output_tokens_details: { reasoning_tokens: u.thought }, total_tokens: u.fresh + u.cached + u.answer + u.thought } } });
    res.end();
  },
  claude(res, n, step, b) {
    const content = [...(step.say ? [{ type: 'text', text: step.say }] : []), ...step.calls.map((c, i) => ({ type: 'tool_use', id: `toolu_${n}_${i}`, name: c.name, input: c.args }))];
    const u = { fresh: 50, cached: 40, written: 10, answer: 12, thought: 0, ...step.usage }, usage = { input_tokens: u.fresh, cache_read_input_tokens: u.cached, cache_creation_input_tokens: u.written, output_tokens: u.answer + u.thought }, stop = step.calls.length ? 'tool_use' : 'end_turn';
    if (!b.stream) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: `msg_${n}`, type: 'message', role: 'assistant', model: b.model, content, stop_reason: stop, stop_sequence: null, usage })); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, x) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
    ev('message_start', { message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    content.forEach((c, index) => {
      ev('content_block_start', { index, content_block: c.type === 'text' ? { type: 'text', text: '' } : { ...c, input: {} } });
      ev('content_block_delta', { index, delta: c.type === 'text' ? { type: 'text_delta', text: c.text } : { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
      ev('content_block_stop', { index });
    });
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
    ev('message_stop', {});
    res.end();
  },
  gemini(res, n, step) {
    const u = { fresh: 50, cached: 50, answer: 9, thought: 0, ...step.usage };
    const parts = [...(step.say ? [{ text: step.say }] : []), ...step.calls.map((c) => ({ functionCall: { name: c.name, args: c.args }, thoughtSignature: 'c2ln' }))];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: u.fresh + u.cached, candidatesTokenCount: u.answer, ...(u.thought ? { thoughtsTokenCount: u.thought } : {}), totalTokenCount: u.fresh + u.cached + u.answer + u.thought, cachedContentTokenCount: u.cached }, modelVersion: 'gemini-pretend', responseId: `r${n}` })}\r\n\r\n`);
  },
};

export async function pretendModels(brain) {
  const seen = [];
  const start = async (maker, isTurn) => {
    let n = 0;
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      let b = {};
      try { b = JSON.parse(raw); } catch {}
      if (req.method === 'GET') return json(200, { object: 'list', data: [{ id: 'pretend', object: 'model' }], models: [] });
      if (/count_?tokens/i.test(req.url)) return json(200, { input_tokens: 100, totalTokens: 100 });
      if (!/responses|messages|generateContent/i.test(req.url)) return json(404, {});
      // The programs also ask for small things on the side, like a title. Those have no tools and use no step.
      const main = isTurn(b), q = { maker, turn: main ? ++n : 0, ...READ[maker](b), tools: (b.tools || []).length, body: b };
      if (main) seen.push(q);
      const step = { calls: [], ...(main ? await brain(q) || { say: 'Fine.' } : { say: '{"title":"x"}' }) };
      if (step.wait) await new Promise((r) => setTimeout(r, step.wait));
      if (step.status) return json(step.status, step.body || { error: { message: 'no', type: 'x', code: step.status } }, step.headers);
      SEND[maker](res, `${n}_${Date.now() % 1e6}`, { ...step, calls: step.calls.map(CALL[maker]) }, b);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return server;
  };
  const servers = { openai: await start('openai', () => true), claude: await start('claude', (b) => (b.tools || []).length > 2), gemini: await start('gemini', (b) => (b.tools || []).length > 0) };
  const url = (m) => `http://127.0.0.1:${servers[m].address().port}`;
  return { env: { SIMUL_OPENAI_URL: url('openai'), SIMUL_CLAUDE_URL: url('claude'), SIMUL_GEMINI_URL: url('gemini') }, seen, close: () => Object.values(servers).forEach((s) => { s.closeAllConnections(); s.close(); }) };
}

// Pretend models that play the parts of example/team.mjs. A conversation plays one part at a time: a new prompt of simul
// ai starts the next one. play(agent, prompt, steps) gives the part, and folderOf(agent, desk) the folder of a
// conversation. odd: what nobody had a part for.
const WHO = { openai: 'codex', claude: 'claude-code', gemini: 'antigravity' };
const STEPS = { write: (file, content) => ({ do: 'write', file, content }), run: (line) => ({ do: 'run', line }), simul: (tool, args) => ({ do: 'simul', tool, args }), pause: (ms) => ({ do: 'pause', ms }) };
export function actors({ play, folderOf, starts = /^# (Proposal|Comparison|Plan|Task|Review|Fix|Question|Final check|Suggestion|Open messages|Go on|Told)/m }) {
  const parts = new Map(), odd = [];
  const brain = ({ maker, text, results, body }) => {
    const me = WHO[maker], desk = JSON.stringify(body).includes('This is your desk'), key = `${me} ${desk ? 'desk' : 'work'}`, cwd = folderOf(me, desk);
    let p = parts.get(key);
    if (starts.test(text)) { p = { play: play(me, text, STEPS), steps: null }; parts.set(key, p); }
    if (!p?.play) { if (!p) odd.push([key, text.slice(0, 300)]); return { say: 'Fine.' }; }
    const left = [...results];
    let heard = p.steps && Object.assign(p.steps.map((s) => (s.do === 'pause' ? '' : left.shift() ?? '')), { news: text }), wait = 0;
    for (;;) {
      const { done, value } = p.play.next(heard);
      if (done) { p.play = null; return { wait, say: value }; }
      wait += value.reduce((n, s) => n + (s.do === 'pause' ? s.ms : 0), 0);
      p.steps = value;
      const calls = value.filter((s) => s.do !== 'pause');
      // A file that is there already is written with a command, because the programs want to read it with their own tool first.
      if (calls.length) return { wait, calls: calls.map((s) => (s.do === 'run' ? run(s.line) : s.do === 'simul' ? simul(s.tool, s.args) : existsSync(path.join(cwd, s.file)) ? run(`cat > ${s.file} <<'END_OF_FILE'\n${s.content}END_OF_FILE`) : write(path.join(cwd, s.file), s.content))) };
      heard = Object.assign(value.map(() => ''), { news: '' });
    }
  };
  return { brain, odd };
}

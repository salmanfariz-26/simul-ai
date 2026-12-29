// The tools with which the agents talk to each other while they work. simul ai is a small MCP server on this computer:
// all three programs can use such a server, and each conversation gets a pass word of its own, so simul ai always knows
// who is speaking. https://modelcontextprotocol.io
import { randomBytes } from 'node:crypto';

const text = (description) => ({ type: 'string', description });
// {team} becomes the ids of the real team.
const TO = text('The teammate: {team}.');
const tool = (name, seats, description, properties = {}, required = []) => ({ name, seats, description, inputSchema: { type: 'object', properties, required } });

// seats: work is the conversation in which an agent builds, desk the one in which it answers, debates and reviews.
export const TOOLS = [
  tool('send_message', 'work desk', 'Tell a teammate, everyone or the user something that matters for their work. It reaches them while they work.', {
    to: text('{team}, all or user.'), text: text('Complete and short.'), task: text('Like T2.'), reply_to: text('The id of the message this belongs to.'),
    type: { type: 'string', enum: ['DIRECT_MESSAGE', 'DESIGN_PROPOSAL', 'DESIGN_DISAGREEMENT', 'DEPENDENCY_READY', 'STATUS_UPDATE'] },
    priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'low: at their next step, without disturbing them.' } }, ['to', 'text']),
  tool('receive_messages', 'work desk', 'Read what is waiting for you. Messages usually come by themselves, so use it only when you wait for something.'),
  tool('ask_agent', 'work', 'Ask a teammate about their part and wait for the answer, for example which fields an interface has.', { to: TO, question: text('One clear question, with what they need to answer it.'), task: text('Like T2.'), optional: { type: 'boolean', description: 'true: you can finish your part without the answer.' } }, ['to', 'question']),
  tool('answer_message', 'work desk', 'Answer a message, or say that what it asked for is done.', { id: text('The id of the message, like m12.'), text: text('Facts from the real files, no guesses.') }, ['id', 'text']),
  tool('share_interface', 'work desk', 'Publish what others build on: the calls of an API with their fields, a data format, a file layout. Do it before you build it, and again when it changes. Everyone who uses it is told.', { name: text('A short lasting name, like "tasks API".'), content: text('Complete enough to build against.'), task: text('The task it belongs to.') }, ['name', 'content']),
  tool('request_file', 'work desk', 'Get the newest version of a file of a teammate, also when it is not merged yet. You get its text and the place of a copy, so that you can try your work together with it. With a folder you get copies of everything in it, without the texts.', { path: text('The path inside the project. A folder ends with "/", and "./" is everything.'), from: TO }, ['path']),
  tool('get_finished_work', 'work', 'Bring the finished parts of the others into your folder now, for example to try yours against the real server. At the end of your task it happens by itself.'),
  tool('request_review', 'work', 'Let a teammate look at a risky step in the middle of your task. You go on, the result comes as a message. The check at the end happens anyway.', { question: text('What they should look at.'), files: { type: 'array', items: { type: 'string' } }, to: TO }, ['question']),
  tool('report_problem', 'work desk', 'Report a mistake in the part of a teammate. Its owner gets it at once and has to deal with it.', { about: text('The file or the task.'), problem: text('What goes wrong, how to see it, and what you expected.'), severity: { type: 'string', enum: ['critical', 'major', 'minor'] } }, ['about', 'problem']),
  tool('request_assistance', 'work', 'You are stuck. A teammate looks at your real files with fresh eyes.', { problem: text('What does not work, with the exact error.'), tried: text('What you tried already.'), to: TO }, ['problem']),
  tool('update_task', 'work', 'Say that a part others wait for is ready, or that something blocks you.', { status: { type: 'string', enum: ['progress', 'blocked'], description: 'blocked: you cannot go on without someone.' }, note: text('What is ready, or what blocks you and who can solve it.') }, ['status', 'note']),
  tool('save_decision', 'work desk', 'Write down a decision that the whole team has to follow.', { title: text('A few words.'), decision: text('What was decided, exactly.'), reason: text('One sentence.') }, ['title', 'decision']),
  tool('get_project_status', 'work desk', 'See who works on what, what is finished, and which files belong to whom.'),
  tool('get_shared_decisions', 'work desk', 'Look up what the team settled: decisions, interfaces, facts and lessons.', { about: text('Words to search for. Without it you get a short list of everything.') }),
];

function problem(schema, args) {
  for (const k of schema.required) if (args[k] === undefined || args[k] === '') return `"${k}" is missing. ${schema.properties[k].description || ''}`.trim();
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k];
    if (!p || v === null) continue;
    if (p.type === 'string' && typeof v !== 'string') return `"${k}" has to be a string.`;
    if (p.type === 'boolean' && typeof v !== 'boolean') return `"${k}" has to be true or false.`;
    if (p.type === 'array' && !(Array.isArray(v) && v.every((x) => typeof x === 'string'))) return `"${k}" has to be a list of strings.`;
    if (p.enum && !p.enum.includes(v)) return `"${k}" has to be one of: ${p.enum.join(', ')}.`;
  }
  return '';
}

export class Tools {
  // handlers: what each tool does, waiting(who): messages to hand over with the next result
  // One such server is enough for all open projects: each team brings its own.
  constructor({ handlers = {}, waiting = () => [], format = (m) => `[${m.id} from ${m.from}]\n${m.text}` } = {}) {
    Object.assign(this, { handlers, waiting, format });
    this.seats = new Map();
    this.teams = new Map();
  }

  connect(team, part) { this.teams.set(team, part); }
  disconnect(team) { this.teams.delete(team); for (const [token, who] of this.seats) if (who.team === team) this.seats.delete(token); }
  of(who) { return who.team ? this.teams.get(who.team) || { handlers: {}, waiting: () => [], format: this.format } : this; }

  grant(who) {
    const token = randomBytes(24).toString('base64url');
    this.seats.set(token, who);
    return token;
  }

  revoke(token) { this.seats.delete(token); }

  async call(who, name, args) {
    const t = TOOLS.find((x) => x.name === name);
    if (!t || !t.seats.split(' ').includes(who.seat)) throw new Error(t ? `${name} works only at your workplace. Here, go by the files and by what the team settled, and say in your answer what is still open.` : `There is no tool "${name}".`);
    const wrong = problem(t.inputSchema, args);
    if (wrong) throw new Error(wrong);
    const { handlers } = this.of(who);
    if (!handlers[name]) throw new Error(`${name} is not ready yet.`);
    return handlers[name](who, args);
  }

  async use(who, name, args = {}) {
    let out, isError = false;
    try { out = String(await this.call(who, name, args) || 'Done.'); } catch (e) { out = e.message; isError = true; }
    // Whatever the agent did, it also gets its waiting messages now.
    const { waiting, format } = this.of(who), news = waiting(who);
    if (news.length) out += `\n\n--- New for you ---\n${news.map((m) => format(m, who.agent)).join('\n\n')}`;
    who.count?.('results', out.length);
    return { content: [{ type: 'text', text: out }], ...(isError ? { isError } : {}) };
  }

  async answer(who, { method, params = {} }) {
    if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'simul', title: 'simul ai', version: '0.7.1' }, instructions: 'With these tools you talk to the other developers of your team while you work.' };
    if (method === 'ping') return {};
    if (method === 'tools/list') {
      // Both conversations of an agent get the same list, because it stands at the very beginning. When that is the same,
      // the service has to read it only once.
      const list = JSON.stringify({ tools: TOOLS.map(({ seats, ...t }) => ({ ...t, description: `${seats === 'work' ? 'Only at your workplace. ' : ''}${t.description}` })) }).replaceAll('{team}', (who.team?.agents || []).filter((a) => a.id !== who.agent).map((a) => a.id).join(', '));
      who.count?.('tools', list.length);
      return JSON.parse(list);
    }
    if (method === 'tools/call') return this.use(who, params.name, params.arguments || {});
    throw Object.assign(new Error(`${method} is not supported.`), { code: -32601 });
  }

  // One request with the pass word of a conversation, as { status, body }. It comes from a program on this computer, or
  // over the line from another computer.
  async handle(token, raw) {
    const who = this.seats.get(token), out = [];
    if (!who) return { status: 401, body: { error: 'unknown conversation' } };
    let m;
    try { m = JSON.parse(raw); } catch { return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not JSON.' } } }; }
    for (const q of [].concat(m)) {
      if (!q || q.id === undefined || !q.method) continue;
      try { out.push({ jsonrpc: '2.0', id: q.id, result: await this.answer(who, q) }); } catch (e) { out.push({ jsonrpc: '2.0', id: q.id, error: { code: e.code || -32603, message: e.message } }); }
    }
    return out.length ? { status: 200, body: Array.isArray(m) ? out : out[0] } : { status: 202 };
  }

  async serve(req, res) {
    const send = ({ status, body }) => { res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' }); res.end(body === undefined ? undefined : JSON.stringify(body)); };
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!this.seats.has(token)) return send({ status: 401, body: { error: 'unknown conversation' } });
    if (req.method === 'DELETE') return send({ status: 200, body: {} });
    if (req.method !== 'POST') return send({ status: 405, body: { error: 'only POST' } });
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 4e6) return send({ status: 413, body: { error: 'too long' } }); }
    send(await this.handle(token, raw));
  }
}

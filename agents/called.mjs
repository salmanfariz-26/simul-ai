// Antigravity starts this after each call of a model (https://antigravity.google/docs/hooks). It writes down the name of
// the model that was called, and nothing else of what it is given. The answer is empty, so the work goes on unchanged.
import { appendFileSync } from 'node:fs';

let text = '';
for await (const piece of process.stdin) text += piece;
try {
  const { conversationId, rootConversationId, modelName } = JSON.parse(text);
  appendFileSync(process.argv[2], `${JSON.stringify({ id: conversationId, root: rootConversationId, model: modelName })}\n`, { mode: 0o600 });
} catch {}
console.log('{}');

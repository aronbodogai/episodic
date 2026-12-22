// A stand-in for a Slack incoming webhook, for testing the feedback flow locally.
// Run it, set SLACK_WEBHOOK_URL=http://localhost:9999/hook in worker/.dev.vars, then `npm run dev`.
//
//   POST /hook        what the Worker sends; answers "ok" like Slack
//   GET  /_messages   everything received, for inspection

import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 9999);
const messages = [];

createServer(async (req, res) => {
  if (req.url === '/_messages') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(messages, null, 2));
  }
  if (req.url !== '/hook' || req.method !== 'POST') {
    res.writeHead(404);
    return res.end('no_service');
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  try {
    const message = JSON.parse(body);
    messages.push(message);
    console.log(message.text);
    res.end('ok');
  } catch {
    res.writeHead(400);
    res.end('invalid_payload');
  }
}).listen(PORT, () => console.log(`mock Slack on http://localhost:${PORT}`));

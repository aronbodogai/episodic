// A stand-in for the GitHub issues API, for testing the feedback flow locally.
// Run it, set GITHUB_API_URL=http://localhost:9999 in worker/.dev.vars, then `npm run dev`.
//
//   POST  /repos/:owner/:repo/issues        create an issue
//   GET   /repos/:owner/:repo/issues/:n     read an issue
//   PATCH /repos/:owner/:repo/issues/:n     change state or labels, like GitHub
//   GET   /_issues                          everything received, for inspection

import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 9999);
const issues = new Map();

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  console.log(JSON.stringify({ method: req.method, path: url.pathname, auth: Boolean(req.headers.authorization) }));

  if (url.pathname === '/_issues') return send(res, 200, [...issues.values()]);

  const create = /^\/repos\/[^/]+\/[^/]+\/issues$/.exec(url.pathname);
  if (create && req.method === 'POST') {
    const body = await readJson(req);
    const number = issues.size + 1;
    const issue = { number, title: body.title, body: body.body, labels: (body.labels ?? []).map((name) => ({ name })), state: 'open' };
    issues.set(number, issue);
    return send(res, 201, issue);
  }

  const one = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/.exec(url.pathname);
  if (one) {
    const issue = issues.get(Number(one[1]));
    if (!issue) return send(res, 404, { message: 'Not Found' });
    if (req.method === 'PATCH') {
      const body = await readJson(req);
      if (body.state) issue.state = body.state;
      if (body.labels) issue.labels = body.labels.map((name) => ({ name }));
    }
    return send(res, 200, issue);
  }

  send(res, 404, { message: 'Not Found' });
}).listen(PORT, () => console.log(`mock GitHub on http://localhost:${PORT}`));

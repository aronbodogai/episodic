import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { issueBody, issueLabels, issueTitle, parseFeedback, statusFromIssue } from '../src/feedback.ts';
import { signReport, verifyReport } from '../src/token.ts';

describe('parseFeedback', () => {
  it('accepts a full report', () => {
    const result = parseFeedback({
      type: 'bug',
      text: '  Season 3 shows 0/8 after sync  ',
      email: 'me@example.com',
      diagnostics: { app: '1.0.3 (57)', os: 'iOS 27.0', device: 'iPhone 16', region: 'DE' },
      screenshot: { base64: btoa('png-bytes'), mimeType: 'image/png' },
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.text, 'Season 3 shows 0/8 after sync');
      assert.equal(result.value.screenshot?.contentType, 'image/png');
    }
  });

  it('rejects bad input with a reason', () => {
    assert.deepEqual(parseFeedback({ type: 'rant', text: 'hello there' }), { ok: false, error: 'type must be "bug" or "idea".' });
    assert.equal(parseFeedback({ type: 'bug', text: 'hi' }).ok, false);
    assert.equal(parseFeedback({ type: 'idea', text: 'a fine idea', email: 'not-an-email' }).ok, false);
    assert.equal(parseFeedback({ type: 'idea', text: 'a fine idea', screenshot: { base64: 'x', mimeType: 'image/gif' } }).ok, false);
  });
});

describe('issue formatting', () => {
  it('fences the text so mentions and markdown stay inert', () => {
    const body = issueBody(
      { type: 'bug', text: 'ping @octocat ```code```', email: null, diagnostics: null },
      null,
    );
    assert.ok(body.startsWith('````text\nping @octocat ```code```\n````'));
  });

  it('titles and labels by type and version', () => {
    assert.equal(issueTitle({ type: 'idea', text: 'Widgets please\nmore detail' }), '[Idea] Widgets please');
    assert.deepEqual(
      issueLabels({ type: 'bug', diagnostics: { app: '1.0.3 (57)', os: 'iOS', device: 'iPhone', region: 'DE' } }),
      ['bug', 'from-app', 'app-1.0.3'],
    );
  });

  it('maps issue state and labels to report status', () => {
    assert.deepEqual(statusFromIssue({ state: 'open', labels: [] }), { status: 'received', fixedIn: null });
    assert.deepEqual(statusFromIssue({ state: 'open', labels: [{ name: 'Planned' }] }), { status: 'planned', fixedIn: null });
    assert.deepEqual(statusFromIssue({ state: 'closed', labels: [{ name: 'fixed' }, { name: 'fixed-in:1.0.2' }] }), {
      status: 'fixed',
      fixedIn: '1.0.2',
    });
    assert.deepEqual(statusFromIssue({ state: 'closed', labels: ['wontfix'] }), { status: 'closed', fixedIn: null });
  });
});

describe('report tokens', () => {
  it('verify only with the right secret and number', async () => {
    const token = await signReport(128, 'secret-a');
    assert.equal(await verifyReport(token, 'secret-a'), 128);
    assert.equal(await verifyReport(token, 'secret-b'), null);
    assert.equal(await verifyReport(token.replace(/^128/, '129'), 'secret-a'), null);
    assert.equal(await verifyReport('128.short', 'secret-a'), null);
  });
});

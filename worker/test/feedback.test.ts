import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { newReportId, parseFeedback, slackMessage } from '../src/feedback.ts';

describe('parseFeedback', () => {
  it('accepts a full report', () => {
    const result = parseFeedback({
      type: 'bug',
      text: '  Season 3 shows 0/8 after sync  ',
      email: 'me@example.com',
      diagnostics: { app: '1.0.3 (57)', os: 'iOS 27.0', device: 'iPhone 16', region: 'DE' },
      about: 'Severance (tv/95396)',
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.text, 'Season 3 shows 0/8 after sync');
      assert.equal(result.value.about, 'Severance (tv/95396)');
    }
  });

  it('rejects bad input with a reason', () => {
    assert.deepEqual(parseFeedback({ type: 'rant', text: 'hello there' }), { ok: false, error: 'type must be "bug" or "idea".' });
    assert.equal(parseFeedback({ type: 'bug', text: 'hi' }).ok, false);
    assert.equal(parseFeedback({ type: 'idea', text: 'a fine idea', email: 'not-an-email' }).ok, false);
    assert.equal(parseFeedback({ type: 'idea', text: 'a fine idea', about: 'x'.repeat(201) }).ok, false);
  });
});

describe('slackMessage', () => {
  const report = { type: 'bug' as const, text: 'It broke', email: null, diagnostics: null, about: null };

  it('keeps mentions, links and formatting as typed', () => {
    const text = '<!channel> <@U123> <https://evil.example|click> *bold*';
    const message = slackMessage('K7Q2M9XDPA4T', { ...report, text });
    assert.doesNotMatch(message.text, /[<>]/);
    assert.ok(message.blocks.every((b) => b.text.type === 'plain_text'));
    assert.equal(message.blocks[1].text.text, text);
  });

  it("stays within Slack's block limits for the longest report, without losing text", () => {
    const text = 'x'.repeat(4000);
    const message = slackMessage('K7Q2M9XDPA4T', { ...report, text });
    assert.ok(message.blocks[0].text.text.length <= 150);
    assert.ok(message.blocks.every((b) => b.text.text.length <= 3000));
    assert.equal(message.blocks.slice(1, -1).map((b) => b.text.text).join(''), text);
  });

  it('lists only what was sent', () => {
    const facts = (input: Parameters<typeof slackMessage>[1]) => slackMessage('K7Q2M9XDPA4T', input).blocks.at(-1)!.text.text;
    assert.equal(facts(report), 'Report K7Q2M9XDPA4T');
    assert.equal(
      facts({ ...report, email: 'me@example.com', about: 'Dune (movie/438631)', diagnostics: { app: '1.0.3 (57)', os: 'iOS 27', device: 'iPhone', region: 'DE' } }),
      'Report K7Q2M9XDPA4T\nAbout: Dune (movie/438631)\nApp 1.0.3 (57) · iOS 27 · iPhone · Region DE\nReply to: me@example.com',
    );
  });
});

describe('report ids', () => {
  it('makes 12-letter ids that differ', () => {
    const ids = Array.from({ length: 200 }, newReportId);
    assert.ok(ids.every((id) => /^[2-9A-HJKMNP-TV-Z]{12}$/.test(id)));
    assert.equal(new Set(ids).size, 200);
  });
});

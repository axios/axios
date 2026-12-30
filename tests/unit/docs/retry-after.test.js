import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import vm from 'node:vm';

const now = Date.parse('Mon, 28 Dec 2026 12:00:00 GMT');
class Clock extends Date {
  static now() { return now; }
}
const cases = [
  ['seconds', '60', 60000],
  ['zero seconds', '0', 0],
  ['missing', undefined, 1000],
  ['empty', '', 1000],
  ['whitespace', '  ', 1000],
  ['invalid', 'not a date', 1000],
  ['negative seconds', '-1', 1000],
  ['fractional seconds', '1.5', 1000],
  ['infinite seconds', 'Infinity', 1000],
  ['numeric overflow', '9'.repeat(400), null],
  ['future HTTP date', 'Mon, 28 Dec 2026 12:01:00 GMT', 60000],
  ['padded HTTP date', ' Mon, 28 Dec 2026 12:01:00 GMT ', 60000],
  // A client clock that runs ahead makes a pending date look past, so it must not retry at once.
  ['past HTTP date', 'Mon, 28 Dec 2026 11:59:00 GMT', 1000],
  ['current HTTP date', 'Mon, 28 Dec 2026 12:00:00 GMT', 1000],
  ['obsolete RFC850 date', 'Monday, 28-Dec-26 12:01:00 GMT', 1000],
  ['obsolete asctime date', 'Mon Dec 28 12:01:00 2026', 1000],
  // Date.parse accepts or normalizes these, but they are not HTTP dates.
  ['non-HTTP date text', 'foo 2027', 1000],
  ['impossible calendar date', 'Wed, 31 Feb 2027 12:00:00 GMT', 1000],
  ['wrong weekday', 'Tue, 28 Dec 2026 12:01:00 GMT', 1000],
  ['date without a timezone', 'Mon, 28 Dec 2026 12:01:00', 1000],
  ['ISO date', '2026-12-28T12:01:00Z', 1000],
  ['invalid date text', 'Invalid Date', 1000],
  // Custom adapters can supply values that are not strings.
  ['single-value array', ['60'], 60000],
  ['single-date array', ['Mon, 28 Dec 2026 12:01:00 GMT'], 60000],
  ['multi-value array', ['60', '120'], 1000],
  ['empty array', [], 1000],
  ['number', 60, 60000],
  ['number zero', 0, 0],
  ['large seconds', '2147484', null],
  ['distant date', 'Tue, 28 Dec 2027 12:00:00 GMT', null],
];

for (const language of ['', 'es/', 'fr/', 'zh/']) {
  const file = `docs/${language}pages/advanced/retry.md`;
  const markdown = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
  const snippet = [...markdown.matchAll(/```js\r?\n([\s\S]*?)```/g)]
    .map(match => match[1]).find(code => code.includes('const retryAfterHeader'));
  assert.ok(snippet, `Retry-After example exists in ${file}`);

  function prepare() {
    let handler;
    const waits = [];
    const requests = [];
    const api = config => { requests.push(config); return 'retried'; };
    api.interceptors = { response: { use: (_, reject) => { handler = reject; } } };
    vm.runInNewContext(snippet, {
      api, Date: Clock,
      setTimeout(callback, ms) { waits.push(ms); callback(); },
    });
    return { handler, waits, requests };
  }

  for (const [name, header, expected] of cases) {
    test(`${file}: ${name}`, async () => {
      const { handler, waits, requests } = prepare();
      const config = {};
      const error = { config, response: { status: 429, headers: { 'retry-after': header } } };
      if (expected === null) {
        await assert.rejects(handler(error), reason => reason === error);
        assert.deepEqual(waits, []);
        assert.deepEqual(requests, []);
        return;
      }
      assert.equal(await handler(error), 'retried');
      assert.deepEqual(waits, [expected]);
      assert.equal(config._retryCount, 1);
      assert.equal(requests.length, 1);
      assert.equal(requests[0], config);
    });
  }
  for (const [name, status, count] of [['other status', 503, 0], ['retry limit', 429, 3]]) {
    test(`${file}: ${name}`, async () => {
      const { handler, waits, requests } = prepare();
      const error = { config: { _retryCount: count }, response: { status, headers: {} } };
      await assert.rejects(handler(error), reason => reason === error);
      assert.deepEqual(waits, []);
      assert.deepEqual(requests, []);
    });
  }
}

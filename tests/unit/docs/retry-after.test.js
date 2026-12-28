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
  ['past HTTP date', 'Mon, 28 Dec 2026 11:59:00 GMT', 0],
  ['obsolete RFC850 date', 'Monday, 28-Dec-26 12:01:00 GMT', 60000],
  ['obsolete asctime date', 'Mon Dec 28 12:01:00 2026', 60000],
  ['large seconds', '2147484', null],
  ['distant date', 'Tue, 28 Dec 2027 12:00:00 GMT', null],
];

for (const language of ['', 'es/', 'fr/', 'zh/']) {
  const file = `docs/${language}pages/advanced/retry.md`;
  const markdown = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
  const snippet = [...markdown.matchAll(/```js\n([\s\S]*?)```/g)]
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

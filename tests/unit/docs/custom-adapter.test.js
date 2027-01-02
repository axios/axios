import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'vitest';
import axios from 'axios';
import settle from 'axios/unsafe/core/settle.js';

const locales = [
  ['docs/pages/advanced/adapters.md', 'request interceptors have run', 'request transformers have run'],
  ['docs/es/pages/advanced/adapters.md', 'request interceptors have run', 'request transformers have run'],
  [
    'docs/fr/pages/advanced/adapters.md',
    'les intercepteurs de requête ont été exécutés',
    'les transformateurs de requête ont été exécutés',
  ],
  ['docs/zh/pages/advanced/adapters.md', '请求拦截器已执行', '请求转换器已执行'],
];

for (const [file, interceptorsLine, transformersLine] of locales) {
  const markdown = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
  const snippet = [...markdown.matchAll(/```js\r?\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .find((code) => code.includes('function myAdapter'));

  test(`${file}: uses default settle import and correct lifecycle order`, () => {
    assert.ok(snippet, `Custom adapter example exists in ${file}`);
    assert.match(snippet, /^import axios from "axios";$/m);
    assert.match(snippet, /^import settle from "axios\/unsafe\/core\/settle\.js";$/m);
    assert.doesNotMatch(snippet, /import\s*\{\s*settle\s*\}/);

    const interceptorsIndex = snippet.indexOf(interceptorsLine);
    const transformersIndex = snippet.indexOf(transformersLine);
    assert.ok(interceptorsIndex !== -1, `Expected "${interceptorsLine}" in ${file}`);
    assert.ok(transformersIndex !== -1, `Expected "${transformersLine}" in ${file}`);
    assert.ok(
      interceptorsIndex < transformersIndex,
      `Expected request interceptors before request transformers in ${file}`
    );
  });

  test(`${file}: settles 200 and 404 responses and runs interceptors before transformRequest`, async () => {
    const body = snippet
      .replace(/^import axios from "axios";\r?$/m, '')
      .replace(/^import settle from "axios\/unsafe\/core\/settle\.js";\r?$/m, '');

    let nextResponse;
    const calls = [];
    const stubFetch = async (url, init) => {
      calls.push({ url, init });
      return nextResponse;
    };

    const instance = vm.runInNewContext(`${body}\ninstance;`, {
      axios,
      settle,
      fetch: stubFetch,
    });

    const order = [];
    instance.interceptors.request.use((config) => {
      order.push('interceptor');
      return config;
    });

    nextResponse = new Response('ok', {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/plain' },
    });

    const res = await instance.get('https://example.test/ok', {
      transformRequest: [
        (data) => {
          order.push('transformRequest');
          return data;
        },
      ],
    });

    assert.equal(res.status, 200);
    assert.equal(res.data, 'ok');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.test/ok');
    assert.equal(calls[0].init.method, 'GET');
    assert.deepEqual(order, ['interceptor', 'transformRequest']);

    nextResponse = new Response('missing', {
      status: 404,
      statusText: 'Not Found',
      headers: { 'content-type': 'text/plain' },
    });

    await assert.rejects(instance.get('https://example.test/missing'), (error) => {
      assert.equal(error.code, axios.AxiosError.ERR_BAD_REQUEST);
      assert.equal(error.response.status, 404);
      assert.equal(error.response.data, 'missing');
      return true;
    });
  });
}

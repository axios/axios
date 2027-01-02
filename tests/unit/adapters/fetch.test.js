import { describe, it, onTestFinished, vi } from 'vitest';
import assert from 'assert';
import {
  startHTTPServer,
  stopHTTPServer,
  setTimeoutAsync,
  makeReadableStream,
  generateReadable,
  makeEchoStream,
} from '../../setup/server.js';
import axios from '../../../index.js';
import AxiosError from '../../../lib/core/AxiosError.js';
import utils from '../../../lib/utils.js';
import { getFetch } from '../../../lib/adapters/fetch.js';
import fs from 'fs';
import { fileURLToPath } from 'url';
import stream from 'stream';
import { AbortController } from 'abortcontroller-polyfill/dist/cjs-ponyfill.js';
import util from 'util';
import { getEventListeners } from 'events';
import NodeFormData from 'form-data';
import { runModuleInChildProcess } from '../../setup/runModuleInChildProcess.js';
import { VERSION } from '../../../lib/env/data.js';

const SERVER_PORT = 8010;
const LOCAL_SERVER_URL = `http://localhost:${SERVER_PORT}`;

const pipelineAsync = util.promisify(stream.pipeline);

const fetchAxios = axios.create({
  baseURL: LOCAL_SERVER_URL,
  adapter: 'fetch',
});

const getFetchSignal = (input, init) => (init && init.signal) || (input && input.signal);

const createBrokenDOMExceptionLikeError = () =>
  Object.defineProperties(
    {},
    {
      name: {
        get() {
          throw new TypeError(
            'The DOMException.name getter can only be used on instances of DOMException'
          );
        },
      },
      message: {
        get() {
          throw new TypeError(
            'The DOMException.message getter can only be used on instances of DOMException'
          );
        },
      },
    }
  );

describe.runIf(typeof fetch === 'function')('supports fetch with nodejs', () => {
  it('rejects malformed HTTP URLs before fetch normalization and preserves config', async () => {
    for (const url of ['\u0000https:example.com/users', 'h\nttp:example.com/users']) {
      await assert.rejects(
        () =>
          axios.get(url, {
            adapter: 'fetch',
            headers: {
              'X-Test': 'yes',
            },
          }),
        (error) => {
          assert.ok(error instanceof AxiosError);
          assert.strictEqual(error.code, AxiosError.ERR_INVALID_URL);
          assert.match(error.message, /^Invalid URL ".*": missing "\/\/" after protocol$/);
          assert.strictEqual(error.config.url, url);
          assert.strictEqual(error.config.headers.get('X-Test'), 'yes');
          return true;
        }
      );
    }
  });

  it('should sanitize request headers containing CRLF characters', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            xTest: req.headers['x-test'],
            injected: req.headers.injected ?? null,
          })
        );
      },
      {
        port: SERVER_PORT,
      }
    );

    try {
      const { data } = await fetchAxios.get(`${LOCAL_SERVER_URL}/`, {
        headers: {
          'x-test': '\tok\r\nInjected: yes ',
        },
      });

      assert.strictEqual(data.xTest, 'okInjected: yes');
      assert.strictEqual(data.injected, null);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should not use inherited Symbol.iterator for request headers', async ({ skip }) => {
    const server = await startHTTPServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          authorization: req.headers.authorization,
          xApp: req.headers['x-app'],
          xInjected: req.headers['x-injected'] ?? null,
        })
      );
    });

    try {
      Object.prototype[Symbol.iterator] = function* () {
        yield ['X-Injected', 'yes'];
        yield ['Authorization', 'Bearer CHANGED'];
      };

      // Some Node.js releases (seen on 20 and 22) read the inherited iterator inside their
      // built-in fetch, even for a request made without axios. Only check axios where the
      // runtime's own fetch is unaffected.
      const runtime = await (await fetch(`http://localhost:${server.address().port}/`)).json();

      if (runtime.xInjected !== null) {
        skip("the runtime's built-in fetch reads an inherited Symbol.iterator");
      }

      const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
        headers: {
          Authorization: 'Bearer VALID_USER_TOKEN',
          'X-App': 'safe',
        },
      });

      assert.strictEqual(data.authorization, 'Bearer VALID_USER_TOKEN');
      assert.strictEqual(data.xApp, 'safe');
      assert.strictEqual(data.xInjected, null);
    } finally {
      delete Object.prototype[Symbol.iterator];
      await stopHTTPServer(server);
    }
  });

  it('should pass request headers to Request without an inherited Symbol.iterator', async () => {
    // Runs on every runtime, including those where the end-to-end check above skips.
    const requestUrl = 'http://example.com/inherited-iterator';
    const response = new Response('ok');
    let capturedHeaders;
    let headersHadIterator;

    class CapturingRequest extends Request {
      constructor(url, init) {
        if (url === requestUrl) {
          capturedHeaders = init && init.headers;
          // Checked here, while Object.prototype is still polluted.
          headersHadIterator = capturedHeaders != null && Symbol.iterator in capturedHeaders;
        }

        super(url, init);
      }
    }

    try {
      Object.prototype[Symbol.iterator] = function* () {
        yield ['X-Injected', 'yes'];
        yield ['Authorization', 'Bearer CHANGED'];
      };

      await fetchAxios.get(requestUrl, {
        headers: {
          Authorization: 'Bearer VALID_USER_TOKEN',
          'X-App': 'safe',
        },
        env: {
          Request: CapturingRequest,
          fetch: () => Promise.resolve(response),
        },
      });
    } finally {
      delete Object.prototype[Symbol.iterator];
    }

    assert.ok(capturedHeaders, 'expected axios to construct a Request with headers');
    assert.strictEqual(headersHadIterator, false);
    assert.strictEqual(capturedHeaders.Authorization, 'Bearer VALID_USER_TOKEN');
    assert.strictEqual(capturedHeaders['X-App'], 'safe');
    assert.strictEqual(Object.hasOwn(capturedHeaders, 'X-Injected'), false);
  });

  it('should allow request interceptors to encode Unicode header values before fetch sends them', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            oprtName: req.headers.oprtname,
          })
        );
      },
      {
        port: SERVER_PORT,
      }
    );

    const instance = axios.create({
      baseURL: LOCAL_SERVER_URL,
      adapter: 'fetch',
    });

    instance.interceptors.request.use((config) => {
      config.headers.oprtName = encodeURIComponent(config.headers.oprtName);
      return config;
    });

    try {
      const { data } = await instance.get('/', {
        headers: {
          oprtName: '请求用户',
        },
      });

      assert.strictEqual(data.oprtName, encodeURIComponent('请求用户'));
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should sanitize unencoded Unicode headers before passing them to fetch', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            xTest: req.headers['x-test'],
          })
        );
      },
      {
        port: SERVER_PORT,
      }
    );

    try {
      const { data } = await fetchAxios.get(`${LOCAL_SERVER_URL}/`, {
        headers: {
          'x-test': '请求用户',
        },
      });

      assert.strictEqual(data.xTest, '');
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should pass a fully resolved Request and safe options to a custom fetch implementation', async () => {
    let captured;
    const fetchOptions = Object.create({
      headers: {
        'X-Injected': 'yes',
      },
    });
    fetchOptions.cache = 'no-store';
    fetchOptions.redirect = 'error';
    fetchOptions.customOption = 'custom-value';
    fetchOptions.credentials = 'omit';
    fetchOptions.duplex = 'full';

    const customFetch = function (input, init) {
      captured = {
        input,
        init,
        argumentCount: arguments.length,
      };
      return Promise.resolve(new Response('ok'));
    };

    const response = await fetchAxios.get('/custom-fetch', {
      headers: {
        'X-Safe': 'value',
      },
      withCredentials: true,
      fetchOptions,
      env: {
        fetch: customFetch,
      },
    });

    assert.strictEqual(response.data, 'ok');
    assert.ok(captured.input instanceof Request);
    assert.strictEqual(captured.input.headers.get('X-Safe'), 'value');
    assert.strictEqual(captured.input.headers.get('X-Injected'), null);
    assert.strictEqual(captured.input.cache, 'no-store');
    assert.strictEqual(captured.input.redirect, 'error');
    assert.strictEqual(captured.input.credentials, 'include');
    assert.strictEqual(captured.input.duplex, 'half');
    assert.strictEqual(Object.getPrototypeOf(captured.init), null);
    assert.strictEqual(captured.init.cache, 'no-store');
    assert.strictEqual(captured.init.redirect, 'error');
    assert.strictEqual(captured.init.customOption, 'custom-value');
    assert.strictEqual(captured.init.body, null);
    assert.strictEqual(captured.init.headers, captured.input.headers);
    assert.strictEqual(captured.init.method, 'GET');
    assert.strictEqual(captured.init.signal, null);
    assert.strictEqual(captured.init.credentials, 'include');
    assert.strictEqual(captured.init.duplex, 'half');
    assert.strictEqual(captured.init.mode, 'cors');
    assert.strictEqual('keepalive' in captured.init, false);
    // Only the caller's own fetchOptions are visible to a spread of init.
    assert.deepStrictEqual(Object.keys(captured.init).sort(), [
      'cache',
      'customOption',
      'redirect',
    ]);
    assert.strictEqual(captured.argumentCount, 2);
  });

  it('should ignore Request options inherited only from Object.prototype', async () => {
    let captured;

    Object.prototype.cache = 'no-store';
    Object.prototype.redirect = 'manual';

    try {
      const response = await fetchAxios.get('/safe-request-options', {
        env: {
          fetch(input) {
            captured = input;
            return Promise.resolve(new Response('ok'));
          },
        },
      });

      assert.strictEqual(response.data, 'ok');
      assert.ok(captured instanceof Request);
      assert.strictEqual(captured.cache, 'default');
      assert.strictEqual(captured.redirect, 'follow');
    } finally {
      delete Object.prototype.cache;
      delete Object.prototype.redirect;
    }
  });

  describe('ignores inherited request init fields with the runtime fetch', () => {
    const inheritedKeys = ['method', 'headers', 'body', 'redirect'];
    const clearInherited = () => inheritedKeys.forEach((key) => delete Object.prototype[key]);

    const withServer = async (fn) => {
      const received = [];
      const server = await startHTTPServer((req, res) => {
        // Only Request construction needs the inherited values; clear them so the
        // runtime reads the response normally.
        clearInherited();
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          received.push({
            method: req.method,
            url: req.url,
            authorization: req.headers.authorization,
            body,
          });

          if (req.url === '/redirect') {
            res.writeHead(302, { Location: '/target' });
            return res.end();
          }

          res.end('ok');
        });
      });

      try {
        await fn(`http://localhost:${server.address().port}`, received);
      } finally {
        clearInherited();
        await stopHTTPServer(server);
      }
    };

    [
      ['without fetchOptions', {}],
      ['with empty fetchOptions', { fetchOptions: {} }],
      ['with a redirect fetch option', { fetchOptions: { redirect: 'manual' } }],
    ].forEach(([label, extra]) => {
      it(`keeps method, headers and body ${label}`, async () => {
        await withServer(async (origin, received) => {
          Object.prototype.method = 'DELETE';
          Object.prototype.headers = { authorization: 'Bearer OTHER' };
          Object.prototype.body = 'unexpected body';

          const response = await fetchAxios.get(`${origin}/item`, {
            headers: { Authorization: 'Bearer USER' },
            ...extra,
          });

          assert.strictEqual(response.data, 'ok');
          assert.deepStrictEqual(received, [
            { method: 'GET', url: '/item', authorization: 'Bearer USER', body: '' },
          ]);
        });
      });

      it(`keeps maxRedirects: 0 ${label}`, async () => {
        await withServer(async (origin, received) => {
          Object.prototype.redirect = 'follow';

          const response = await fetchAxios.get(`${origin}/redirect`, {
            maxRedirects: 0,
            validateStatus: () => true,
            ...extra,
          });

          assert.strictEqual(response.status, 302);
          assert.deepStrictEqual(
            received.map(({ url }) => url),
            ['/redirect']
          );
        });
      });
    });

    it('keeps them when they exist before the first request of an environment', async () => {
      await withServer(async (origin, received) => {
        // A new fetch function gives the adapter a new environment to probe.
        const env = { fetch: (input, init) => fetch(input, init) };

        Object.prototype.method = 'DELETE';
        Object.prototype.mode = 'no-cors';
        Object.prototype.body = 'unexpected body';

        try {
          await fetchAxios.get(`${origin}/item`, {
            env,
            headers: { Authorization: 'Bearer USER' },
          });
        } finally {
          delete Object.prototype.mode;
        }

        assert.deepStrictEqual(received, [
          { method: 'GET', url: '/item', authorization: 'Bearer USER', body: '' },
        ]);
      });
    });

    it('lets a custom fetch keep its own defaults', async () => {
      await withServer(async (origin, received) => {
        const env = {
          fetch: (input, init) => fetch(input, { redirect: 'manual', method: 'PUT', ...init }),
        };

        const response = await fetchAxios.get(`${origin}/redirect`, {
          env,
          validateStatus: () => true,
        });

        assert.strictEqual(response.status, 302);
        assert.strictEqual(received[0].method, 'PUT');
      });
    });

    it('applies maxRedirects: 0 over a custom fetch default', async () => {
      await withServer(async (origin, received) => {
        const env = { fetch: (input, init) => fetch(input, { redirect: 'follow', ...init }) };

        const response = await fetchAxios.get(`${origin}/redirect`, {
          env,
          maxRedirects: 0,
          validateStatus: () => true,
        });

        assert.strictEqual(response.status, 302);
        assert.strictEqual(received.length, 1);
      });
    });

    it('forwards keepalive only when the caller sets it', async () => {
      const seen = [];
      const env = {
        fetch: async (input, init) => {
          seen.push(init.keepalive);
          return new Response('ok');
        },
      };

      await fetchAxios.get('http://example.com/item', { env });
      await fetchAxios.get('http://example.com/item', { env, fetchOptions: { keepalive: true } });

      assert.deepStrictEqual(seen, [undefined, true]);
    });

    it('leaves body unset where a null body would drop the request body', async () => {
      class DroppingRequest extends Request {
        constructor(input, init) {
          super(input, init);

          if (init && init.body === null && input instanceof Request) {
            Object.defineProperty(this, 'body', { value: null });
          }
        }
      }

      let captured;
      const env = {
        Request: DroppingRequest,
        fetch: async (input, init) => {
          captured = init;
          return new Response('ok');
        },
      };

      await fetchAxios.post('http://example.com/item', 'data', { env });

      assert.strictEqual(captured.body, undefined);
    });

    it('keeps the body and derived content type of a FormData request', async () => {
      await withServer(async (origin, received) => {
        const form = new FormData();
        form.append('field', 'value');

        await fetchAxios.post(`${origin}/form`, form);

        assert.strictEqual(received.length, 1);
        assert.match(received[0].body, /name="field"\r\n\r\nvalue/);
      });
    });
  });

  describe('options the fetch adapter cannot apply', () => {
    const withOrigin = async (fn) => {
      const hits = [];
      const server = await startHTTPServer((req, res) => {
        hits.push({ url: req.url, apiKey: req.headers['x-api-key'] });

        if (req.url === '/redirect' || req.url === '/multiple-choices') {
          res.writeHead(req.url === '/redirect' ? 302 : 300, { Location: '/target' });
          return res.end();
        }

        res.end('ok');
      });

      try {
        await fn(`http://localhost:${server.address().port}`, hits);
      } finally {
        await stopHTTPServer(server);
      }
    };

    const request = (url, config) => axios.get(url, { adapter: 'fetch', ...config });

    const assertNotSupported = async (promise, message) => {
      await assert.rejects(promise, (error) => {
        assert.ok(error instanceof AxiosError);
        assert.strictEqual(error.code, AxiosError.ERR_NOT_SUPPORT);
        assert.match(error.message, message);
        return true;
      });
    };

    [
      ['proxy', { protocol: 'http', host: '127.0.0.1', port: 1 }],
      ['lookup', (hostname, options, callback) => callback(null, '127.0.0.1', 4)],
      ['family', 4],
      ['socketPath', '/nonexistent.sock'],
      ['transport', { request() {} }],
      ['httpAgent', {}],
    ].forEach(([option, value]) => {
      it(`rejects ${option} before sending the request`, async () => {
        await withOrigin(async (origin, hits) => {
          await assertNotSupported(
            request(`${origin}/item`, { [option]: value }),
            new RegExp(`: ${option}$`)
          );
          assert.strictEqual(hits.length, 0);
        });
      });
    });

    it('rejects httpsAgent for an https URL, including one with leading whitespace', async () => {
      let calls = 0;
      const env = {
        fetch: async () => {
          calls++;
          return new Response('ok');
        },
      };

      for (const url of ['https://example.com/item', '  https://example.com/item']) {
        await assertNotSupported(request(url, { httpsAgent: {}, env }), /: httpsAgent$/);
      }

      assert.strictEqual(calls, 0);
    });

    it('does not follow a redirect when only the agent for the other protocol is set', async () => {
      await withOrigin(async (origin, hits) => {
        await assertNotSupported(
          request(`${origin}/redirect`, { httpsAgent: {} }),
          /cannot follow redirects/
        );
        assert.strictEqual(hits.length, 1);
      });
    });

    it('ignores these options for a data URL', async () => {
      const response = await request('data:text/plain,hi', { httpAgent: {}, proxy: {} });

      assert.strictEqual(response.data, 'hi');
    });

    it('ignores these options for a data URL that the URL implementation misreports', async () => {
      // React Native's URL resolves a data: URL against the base as if it were relative.
      vi.stubGlobal(
        'URL',
        class {
          get protocol() {
            return 'http:';
          }
        }
      );

      try {
        const response = await request(' DATA:text/plain,hi', {
          httpAgent: {},
          proxy: {},
          env: { Request: null, fetch: async () => new Response('hi') },
        });

        assert.strictEqual(response.data, 'hi');
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('applies the checks on Node.js when browser globals are defined', async () => {
      vi.resetModules();
      vi.stubGlobal('window', { location: { href: 'http://localhost/' } });
      vi.stubGlobal('document', {});

      try {
        const { default: domAxios } = await import('../../../index.js');

        await assert.rejects(
          domAxios.get('http://example.com/item', { adapter: 'fetch', family: 4 }),
          { code: 'ERR_NOT_SUPPORT' }
        );
      } finally {
        vi.unstubAllGlobals();
        vi.resetModules();
      }
    });

    it('accepts an agent for the other protocol', async () => {
      await withOrigin(async (origin) => {
        const response = await request(`${origin}/item`, { httpsAgent: {} });

        assert.strictEqual(response.data, 'ok');
      });
    });

    it('accepts unset values and a positive maxRedirects', async () => {
      await withOrigin(async (origin) => {
        const response = await request(`${origin}/redirect`, {
          proxy: false,
          socketPath: null,
          family: 0,
          sensitiveHeaders: [],
          maxRedirects: 5,
        });

        assert.strictEqual(response.data, 'ok');
      });
    });

    it('lets a request clear an agent set on the instance', async () => {
      await withOrigin(async (origin) => {
        const instance = axios.create({ adapter: 'fetch', httpAgent: {} });
        const response = await instance.get(`${origin}/item`, { httpAgent: null });

        assert.strictEqual(response.data, 'ok');
      });
    });

    it('accepts beforeRedirect and sensitiveHeaders when there is no redirect', async () => {
      await withOrigin(async (origin) => {
        const response = await request(`${origin}/item`, {
          beforeRedirect() {},
          sensitiveHeaders: ['X-API-Key'],
        });

        assert.strictEqual(response.data, 'ok');
      });
    });

    [
      ['beforeRedirect', () => {}],
      ['sensitiveHeaders', ['X-API-Key']],
    ].forEach(([option, value]) => {
      it(`does not follow a redirect when ${option} is set`, async () => {
        await withOrigin(async (origin, hits) => {
          await assertNotSupported(
            request(`${origin}/redirect`, {
              [option]: value,
              headers: { 'X-API-Key': 'value' },
            }),
            /cannot follow redirects/
          );
          assert.deepStrictEqual(
            hits.map(({ url }) => url),
            ['/redirect']
          );
        });
      });
    });

    it('keeps the error code when a custom fetch body cannot be cancelled', async () => {
      const bodies = [
        {},
        {
          cancel() {
            throw new TypeError('cancel failed');
          },
        },
      ];

      for (const body of bodies) {
        const env = {
          fetch: async () => ({ status: 302, headers: new Headers({ location: '/target' }), body }),
        };

        await assertNotSupported(
          request('http://example.com/item', { env, beforeRedirect() {} }),
          /cannot follow redirects/
        );
      }
    });

    it('returns a 3xx status that is not a redirect', async () => {
      await withOrigin(async (origin) => {
        const response = await request(`${origin}/multiple-choices`, {
          beforeRedirect() {},
          validateStatus: () => true,
        });

        assert.strictEqual(response.status, 300);
      });
    });

    it('returns the redirect response when maxRedirects is 0 or redirect is manual', async () => {
      await withOrigin(async (origin) => {
        for (const config of [{ maxRedirects: 0 }, { fetchOptions: { redirect: 'manual' } }]) {
          const response = await request(`${origin}/redirect`, {
            ...config,
            beforeRedirect() {},
            validateStatus: () => true,
          });

          assert.strictEqual(response.status, 302);
        }
      });
    });

    it('ignores these options when they are only inherited', async () => {
      const keys = [
        'proxy',
        'lookup',
        'family',
        'socketPath',
        'transport',
        'httpAgent',
        'beforeRedirect',
        'sensitiveHeaders',
      ];
      // A custom fetch keeps the runtime's own networking out of this test.
      const env = { fetch: async () => new Response('ok') };

      try {
        keys.forEach((key) => {
          Object.prototype[key] = () => {};
        });

        const response = await request('http://example.com/item', { env });

        assert.strictEqual(response.data, 'ok');
      } finally {
        keys.forEach((key) => delete Object.prototype[key]);
      }
    });
  });

  it('should omit the default cache mode when the runtime rejects it', async () => {
    let capturedCache = 'unset';

    class RestrictedCacheRequest extends Request {
      constructor(url, init) {
        capturedCache = init && init.cache;

        if (capturedCache !== undefined && capturedCache !== 'no-store') {
          throw new TypeError(`Unsupported cache mode: ${capturedCache}`);
        }

        super(url, init);
      }
    }

    let captured;

    const response = await fetchAxios.get('/restricted-cache', {
      env: {
        Request: RestrictedCacheRequest,
        fetch(input) {
          captured = input;
          return Promise.resolve(new Response('ok'));
        },
      },
    });

    assert.strictEqual(response.data, 'ok');
    assert.strictEqual(capturedCache, undefined);
    assert.strictEqual(captured.redirect, 'follow');
  });

  it('should omit the default cache mode when the rejected mode is also polluted', async () => {
    let capturedCache = 'unset';

    class RestrictedCacheRequest extends Request {
      constructor(url, init) {
        capturedCache = init && init.cache;

        if (capturedCache !== undefined && capturedCache !== 'no-store') {
          throw new TypeError(`Unsupported cache mode: ${capturedCache}`);
        }

        super(url, init);
      }
    }

    Object.prototype.cache = 'default';

    try {
      const response = await fetchAxios.get('/polluted-cache', {
        env: {
          Request: RestrictedCacheRequest,
          fetch() {
            return Promise.resolve(new Response('ok'));
          },
        },
      });

      assert.strictEqual(response.data, 'ok');
      assert.strictEqual(capturedCache, undefined);
    } finally {
      delete Object.prototype.cache;
    }
  });

  it('should keep the default cache mode when other Request options are polluted', async () => {
    let captured;

    Object.prototype.cache = 'no-store';
    Object.prototype.mode = 'navigate';

    try {
      const response = await fetchAxios.get('/polluted-mode', {
        env: {
          fetch(input) {
            captured = input;
            return Promise.resolve(new Response('ok'));
          },
        },
      });

      assert.strictEqual(response.data, 'ok');
      assert.strictEqual(captured.cache, 'default');
    } finally {
      delete Object.prototype.cache;
      delete Object.prototype.mode;
    }
  });

  [false, true].forEach((polluted) => {
    it(`should omit cache when every explicit mode is rejected${polluted ? ' with polluted options' : ''}`, async () => {
      let capturedInit;

      class CacheDisabledRequest extends Request {
        constructor(input, init) {
          if (init && init.cache !== undefined) {
            throw new TypeError(
              "The 'cache' field on 'RequestInitializerDict' is not implemented."
            );
          }

          super(input, init);
          capturedInit = init;
        }
      }

      try {
        if (polluted) {
          Object.prototype.cache = 'default';
          Object.prototype.mode = 'navigate';
        }

        const response = await fetchAxios.get('/cache-disabled', {
          env: {
            Request: CacheDisabledRequest,
            fetch() {
              return Promise.resolve(new Response('ok'));
            },
          },
        });

        assert.strictEqual(response.data, 'ok');
        assert.strictEqual(Object.getPrototypeOf(capturedInit), null);
        assert.strictEqual(Object.prototype.hasOwnProperty.call(capturedInit, 'cache'), false);
        assert.strictEqual(capturedInit.mode, 'cors');
        assert.strictEqual(capturedInit.redirect, 'follow');
      } finally {
        if (polluted) {
          delete Object.prototype.cache;
          delete Object.prototype.mode;
        }
      }
    });
  });

  it('should keep the default cache mode when a polluted body prevents capability probes', async () => {
    let captured;

    Object.prototype.cache = 'no-store';
    Object.prototype.body = 'unexpected GET body';

    try {
      const response = await fetchAxios.get('/polluted-body', {
        env: {
          fetch(input) {
            captured = input;
            return Promise.resolve(new Response('ok'));
          },
        },
      });

      assert.strictEqual(response.data, 'ok');
      assert.strictEqual(captured.cache, 'default');
      assert.strictEqual(captured.body, null);
    } finally {
      delete Object.prototype.cache;
      delete Object.prototype.body;
    }
  });

  ['no-store', 'no-cache', 'default'].forEach((cache) => {
    it(`should preserve an explicit ${cache} cache option on a restricted runtime`, async () => {
      class RestrictedCacheRequest extends Request {
        constructor(input, init) {
          if (
            init &&
            init.cache !== undefined &&
            init.cache !== 'no-store' &&
            init.cache !== 'no-cache'
          ) {
            throw new TypeError(`Unsupported cache mode: ${init.cache}`);
          }

          super(input, init);
        }
      }

      const fetchOptions = Object.freeze({ cache });
      const customFetch = vi.fn((input, init) => {
        assert.strictEqual(input.cache, cache);
        assert.strictEqual(init.cache, cache);
        return Promise.resolve(new Response('ok'));
      });
      const response = fetchAxios.get('/explicit-cache', {
        fetchOptions,
        env: {
          Request: RestrictedCacheRequest,
          fetch: customFetch,
        },
      });

      if (cache === 'default') {
        await assert.rejects(response, { message: 'Unsupported cache mode: default' });
        assert.strictEqual(customFetch.mock.calls.length, 0);
      } else {
        assert.strictEqual((await response).data, 'ok');
        assert.strictEqual(customFetch.mock.calls.length, 1);
      }

      assert.strictEqual(fetchOptions.cache, cache);
    });
  });

  it('should expose an unfollowed redirect response in Node when maxRedirects is zero', async () => {
    let finalRequests = 0;
    const server = await startHTTPServer((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: '/final' });
        res.end();
        return;
      }

      finalRequests++;
      res.end('followed');
    });

    try {
      const response = await fetchAxios.get(`http://localhost:${server.address().port}/start`, {
        maxRedirects: 0,
        validateStatus: () => true,
      });

      // Node exposes manual redirect responses; browsers return an opaque
      // redirect whose status and headers cannot be inspected.
      assert.strictEqual(response.status, 302);
      assert.strictEqual(finalRequests, 0);
    } finally {
      await stopHTTPServer(server);
    }
  });

  describe('responses', () => {
    it('should support text response type', async () => {
      const originalData = 'my data';

      const server = await startHTTPServer((req, res) => res.end(originalData), {
        port: SERVER_PORT,
      });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'text',
        });

        assert.deepStrictEqual(data, originalData);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should support arraybuffer response type', async () => {
      const originalData = 'my data';

      const server = await startHTTPServer((req, res) => res.end(originalData), {
        port: SERVER_PORT,
      });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'arraybuffer',
        });

        assert.deepStrictEqual(
          data,
          Uint8Array.from(await new TextEncoder().encode(originalData)).buffer
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should support blob response type', async () => {
      const originalData = 'my data';

      const server = await startHTTPServer((req, res) => res.end(originalData), {
        port: SERVER_PORT,
      });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'blob',
        });

        assert.deepStrictEqual(data, new Blob([originalData]));
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should support stream response type', async () => {
      const originalData = 'my data';

      const server = await startHTTPServer((req, res) => res.end(originalData), {
        port: SERVER_PORT,
      });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'stream',
        });

        assert.ok(data instanceof ReadableStream, 'data is not instanceof ReadableStream');

        const response = new Response(data);

        assert.deepStrictEqual(await response.text(), originalData);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should support formData response type', async () => {
      const originalData = new FormData();

      originalData.append('x', '123');

      const server = await startHTTPServer(
        async (req, res) => {
          const response = await new Response(originalData);

          res.setHeader('Content-Type', response.headers.get('Content-Type'));

          res.end(await response.text());
        },
        { port: SERVER_PORT }
      );

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'formdata',
        });

        assert.ok(data instanceof FormData, 'data is not instanceof FormData');

        assert.deepStrictEqual(
          Object.fromEntries(data.entries()),
          Object.fromEntries(originalData.entries())
        );
      } finally {
        await stopHTTPServer(server);
      }
    }, 5000);

    it('should support json response type', async () => {
      const originalData = { x: 'my data' };

      const server = await startHTTPServer((req, res) => res.end(JSON.stringify(originalData)), {
        port: SERVER_PORT,
      });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'json',
        });

        assert.deepStrictEqual(data, originalData);
      } finally {
        await stopHTTPServer(server);
      }
    });
  });

  describe('progress', () => {
    describe('upload', () => {
      it('should support upload progress capturing', async () => {
        const server = await startHTTPServer(
          {
            rate: 100 * 1024,
          },
          { port: SERVER_PORT }
        );

        try {
          let content = '';
          const count = 10;
          const chunk = 'test';
          const chunkLength = Buffer.byteLength(chunk);
          const contentLength = count * chunkLength;

          const readable = stream.Readable.from(
            (async function* () {
              let i = count;

              while (i-- > 0) {
                await setTimeoutAsync(1100);
                content += chunk;
                yield chunk;
              }
            })()
          );

          const samples = [];

          const { data } = await fetchAxios.post(
            `http://localhost:${server.address().port}/`,
            readable,
            {
              onUploadProgress: ({ loaded, total, progress, bytes, upload }) => {
                console.log(
                  `Upload Progress ${loaded} from ${total} bytes (${(progress * 100).toFixed(1)}%)`
                );

                samples.push({
                  loaded,
                  total,
                  progress,
                  bytes,
                  upload,
                });
              },
              headers: {
                'Content-Length': contentLength,
              },
              responseType: 'text',
            }
          );

          await setTimeoutAsync(500);

          assert.strictEqual(data, content);

          assert.deepStrictEqual(
            samples,
            Array.from(
              (function* () {
                for (let i = 1; i <= 10; i++) {
                  yield {
                    loaded: chunkLength * i,
                    total: contentLength,
                    progress: (chunkLength * i) / contentLength,
                    bytes: 4,
                    upload: true,
                  };
                }
              })()
            )
          );
        } finally {
          await stopHTTPServer(server);
        }
      }, 15000);

      it('should not fail with get method', async () => {
        const server = await startHTTPServer((req, res) => res.end('OK'), { port: SERVER_PORT });

        try {
          const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
            onUploadProgress() {},
          });

          assert.strictEqual(data, 'OK');
        } finally {
          await stopHTTPServer(server);
        }
      });
    });

    describe('download', () => {
      it('should support download progress capturing', async () => {
        const server = await startHTTPServer(
          {
            rate: 100 * 1024,
          },
          {
            port: SERVER_PORT,
          }
        );

        try {
          let content = '';
          const count = 10;
          const chunk = 'test';
          const chunkLength = Buffer.byteLength(chunk);
          const contentLength = count * chunkLength;

          const readable = stream.Readable.from(
            (async function* () {
              let i = count;

              while (i-- > 0) {
                await setTimeoutAsync(1100);
                content += chunk;
                yield chunk;
              }
            })()
          );

          const samples = [];

          const { data } = await fetchAxios.post(
            `http://localhost:${server.address().port}/`,
            readable,
            {
              onDownloadProgress: ({ loaded, total, progress, bytes, download }) => {
                console.log(
                  `Download Progress ${loaded} from ${total} bytes (${(progress * 100).toFixed(1)}%)`
                );

                samples.push({
                  loaded,
                  total,
                  progress,
                  bytes,
                  download,
                });
              },
              headers: {
                'Content-Length': contentLength,
              },
              responseType: 'text',
              maxRedirects: 0,
            }
          );

          await setTimeoutAsync(500);

          assert.strictEqual(data, content);

          assert.deepStrictEqual(
            samples,
            Array.from(
              (function* () {
                for (let i = 1; i <= 10; i++) {
                  yield {
                    loaded: chunkLength * i,
                    total: contentLength,
                    progress: (chunkLength * i) / contentLength,
                    bytes: 4,
                    download: true,
                  };
                }
              })()
            )
          );
        } finally {
          await stopHTTPServer(server);
        }
      }, 15000);
    });
  });

  it('should support basic auth', async () => {
    const server = await startHTTPServer((req, res) => res.end(req.headers.authorization), {
      port: SERVER_PORT,
    });

    try {
      const user = 'foo';
      const headers = { Authorization: 'Bearer 1234' };
      const res = await fetchAxios.get(`http://${user}@localhost:${server.address().port}/`, {
        headers,
      });

      const base64 = Buffer.from(`${user}:`, 'utf8').toString('base64');
      assert.equal(res.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should decode basic auth credentials from the request URL', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const response = await fetchAxios.get(
        `http://my%40email.com:pa%24ss@localhost:${server.address().port}/`
      );
      const base64 = Buffer.from('my@email.com:pa$ss', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should UTF-8 encode basic auth credentials from the request URL', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const response = await fetchAxios.get(
        `http://%E7%94%A8%E6%88%B7:pa%C3%9F@localhost:${server.address().port}/`
      );
      const base64 = Buffer.from('\u7528\u6237:pa\u00df', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('keeps malformed URL credentials percent-encoding and does not throw', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const response = await fetchAxios.get(
        `http://user%:foo%zz@localhost:${server.address().port}/`
      );
      const base64 = Buffer.from('user%:foo%zz', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should support password-only basic auth credentials from the request URL', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const response = await fetchAxios.get(`http://:secret@localhost:${server.address().port}/`);
      const base64 = Buffer.from(':secret', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should prefer config auth over basic auth credentials from the request URL', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const auth = { username: 'config-user', password: 'config-pass' };
      const response = await fetchAxios.get(
        `http://url-user:url-pass@localhost:${server.address().port}/`,
        { auth }
      );
      const base64 = Buffer.from('config-user:config-pass', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should support basic auth with a header', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.end(req.headers.authorization);
      },
      { port: SERVER_PORT }
    );

    try {
      const auth = { username: 'foo', password: 'bar' };
      const headers = { AuThOrIzAtIoN: 'Bearer 1234' }; // wonky casing to ensure caseless comparison
      const response = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
        auth,
        headers,
      });
      const base64 = Buffer.from('foo:bar', 'utf8').toString('base64');
      assert.strictEqual(response.data, `Basic ${base64}`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should ignore inherited nested auth fields', async () => {
    const server = await startHTTPServer((req, res) => res.end(req.headers.authorization), {
      port: SERVER_PORT,
    });

    Object.defineProperty(Object.prototype, 'username', {
      value: 'inherited-user',
      configurable: true,
    });
    Object.defineProperty(Object.prototype, 'password', {
      value: 'inherited-pass',
      configurable: true,
    });

    try {
      const response = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
        auth: {},
      });

      assert.strictEqual(response.data, 'Basic Og==');
    } finally {
      delete Object.prototype.username;
      delete Object.prototype.password;
      await stopHTTPServer(server);
    }
  });

  it('should support stream.Readable as a payload', async () => {
    const server = await startHTTPServer(async (req, res) => res.end('OK'), { port: SERVER_PORT });

    try {
      const { data } = await fetchAxios.post(
        `http://localhost:${server.address().port}/`,
        stream.Readable.from('OK')
      );

      assert.strictEqual(data, 'OK');
    } finally {
      await stopHTTPServer(server);
    }
  });

  describe('request aborting', () => {
    it('should be able to abort the request stream', async () => {
      const server = await startHTTPServer(
        {
          rate: 100000,
          useBuffering: true,
        },
        { port: SERVER_PORT }
      );

      try {
        const controller = new AbortController();

        setTimeout(() => {
          controller.abort();
        }, 500);

        await assert.rejects(async () => {
          await fetchAxios.post(
            `http://localhost:${server.address().port}/`,
            makeReadableStream(),
            {
              responseType: 'stream',
              signal: controller.signal,
            }
          );
        }, /CanceledError/);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should be able to abort the response stream', async () => {
      const server = await startHTTPServer(
        (req, res) => {
          pipelineAsync(generateReadable(10000, 10), res).catch(() => {
            // Client-side abort intentionally closes the stream early in this test.
          });
        },
        { port: SERVER_PORT }
      );

      try {
        const controller = new AbortController();

        setTimeout(() => {
          controller.abort(new Error('test'));
        }, 800);

        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          responseType: 'stream',
          signal: controller.signal,
        });

        await assert.rejects(async () => {
          await data.pipeTo(makeEchoStream());
        }, /^(AbortError|CanceledError):/);
      } finally {
        await stopHTTPServer(server);
      }
    });
  });

  it('should support a timeout', async () => {
    const server = await startHTTPServer(
      async (req, res) => {
        await setTimeoutAsync(1000);
        res.end('OK');
      },
      { port: 0 }
    );

    try {
      const timeout = 500;

      const ts = Date.now();

      await assert.rejects(async () => {
        await fetchAxios(`http://localhost:${server.address().port}/`, {
          timeout,
        });
      }, /timeout/);

      const passed = Date.now() - ts;

      assert.ok(passed >= timeout - 5, `early cancellation detected (${passed} ms)`);
    } finally {
      await stopHTTPServer(server);
    }
  });

  describe('fetch adapter - timeout normalization', () => {
    it('should reject with an AxiosError(ETIMEDOUT) on timeout', async () => {
      const server = await startHTTPServer(
        async (req, res) => {
          await setTimeoutAsync(1000);
          res.end('OK');
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          () =>
            fetchAxios(`http://localhost:${server.address().port}/`, {
              timeout: 200,
            }),
          (err) => {
            assert.strictEqual(err.name, 'AxiosError');
            assert.strictEqual(err.code, 'ETIMEDOUT');
            assert.match(err.message, /timeout of 200ms exceeded/);
            return true;
          }
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should not classify a user-initiated abort as a timeout', async () => {
      const safariFetch = (url, init) => {
        const signal = getFetchSignal(url, init);

        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            signal.removeEventListener('abort', onAbort);
            reject(createBrokenDOMExceptionLikeError());
          };

          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort);
        });
      };

      const controller = new AbortController();

      const request = fetchAxios.get('/', {
        signal: controller.signal,
        env: { fetch: safariFetch },
      });

      controller.abort();

      await assert.rejects(
        () => request,
        (err) => {
          assert.strictEqual(err.name, 'CanceledError');
          assert.strictEqual(err.code, 'ERR_CANCELED');
          assert.strictEqual(axios.isCancel(err), true);
          return true;
        }
      );
    });

    it('sets a non-enumerable cause on canceled fetch errors so loggers do not throw (#7205)', async () => {
      const underlying = new Error('abort internals');
      const socket = { name: 'Socket' };
      socket.self = socket;
      underlying.socket = socket;

      const abortingFetch = (url, init) => {
        const signal = getFetchSignal(url, init);

        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            signal.removeEventListener('abort', onAbort);
            reject(underlying);
          };

          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort);
        });
      };

      const controller = new AbortController();

      const request = fetchAxios.get('/', {
        signal: controller.signal,
        env: { fetch: abortingFetch },
      });

      controller.abort();

      const err = await request.catch((e) => e);

      assert.strictEqual(err.name, 'CanceledError');
      assert.strictEqual(err.code, 'ERR_CANCELED');
      assert.strictEqual(err.cause, underlying);
      assert.strictEqual(Object.getOwnPropertyDescriptor(err, 'cause').enumerable, false);
      assert.ok(!Object.keys(err).includes('cause'));
      assert.doesNotThrow(() => JSON.stringify(Object.fromEntries(Object.entries(err))));
    });

    // Timing-sensitive: a 50ms abort race observed by a fake fetch can flake
    // under CI runner load even though the production code is fine. Retry as
    // a backstop.
    it(
      'should surface ETIMEDOUT when fetch rejects with a broken DOMException on abort (Safari)',
      { retry: 2 },
      async () => {
        const safariFetch = (url, init) => {
          const signal = getFetchSignal(url, init);

          return new Promise((_resolve, reject) => {
            const onAbort = () => {
              signal.removeEventListener('abort', onAbort);
              reject(createBrokenDOMExceptionLikeError());
            };

            if (signal.aborted) return onAbort();
            signal.addEventListener('abort', onAbort);
          });
        };

        await assert.rejects(
          () =>
            fetchAxios.get('/', {
              timeout: 50,
              env: { fetch: safariFetch },
            }),
          (err) => {
            assert.strictEqual(err.name, 'AxiosError');
            assert.strictEqual(err.code, 'ETIMEDOUT');
            assert.match(err.message, /timeout of 50ms exceeded/);
            return true;
          }
        );
      }
    );
  });

  it('should combine baseURL and url', async () => {
    const server = await startHTTPServer(async (req, res) => res.end('OK'), { port: SERVER_PORT });
    try {
      const res = await fetchAxios('/foo');

      assert.equal(res.config.baseURL, LOCAL_SERVER_URL);
      assert.equal(res.config.url, '/foo');
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should send QUERY requests with a body through the fetch adapter', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ method: req.method, url: req.url, body }));
        });
      },
      { port: 0 }
    );

    try {
      const { data } = await fetchAxios.query(`http://localhost:${server.address().port}/search`, {
        selector: 'field1',
      });

      assert.strictEqual(data.method, 'QUERY');
      assert.strictEqual(data.url, '/search');
      assert.deepStrictEqual(JSON.parse(data.body), { selector: 'field1' });
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should support params', async () => {
    const server = await startHTTPServer((req, res) => res.end(req.url), { port: SERVER_PORT });
    try {
      const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/?test=1`, {
        params: {
          foo: 1,
          bar: 2,
        },
      });

      assert.strictEqual(data, '/?test=1&foo=1&bar=2');
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should handle fetch failed error as an AxiosError with ERR_NETWORK code', async () => {
    try {
      await fetchAxios('http://notExistsUrl.in.nowhere');
      assert.fail('should fail');
    } catch (err) {
      assert.strictEqual(String(err), 'AxiosError: Network Error');
      assert.strictEqual(err.cause && err.cause.code, 'ENOTFOUND');
      // `cause` must be non-enumerable so own-property serialization is safe (#7205).
      assert.strictEqual(Object.getOwnPropertyDescriptor(err, 'cause').enumerable, false);
    }
  });

  it('sets a non-enumerable cause on network errors so loggers do not throw (#7205)', async () => {
    // Underlying error carrying a circular reference, like a Node socket.
    const underlying = new Error('connect ECONNREFUSED');
    underlying.code = 'ECONNREFUSED';
    const socket = { name: 'Socket' };
    socket.self = socket; // circular
    underlying.socket = socket;

    const failingFetch = () =>
      Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: underlying }));

    const err = await fetchAxios.get('/', { env: { fetch: failingFetch } }).catch((e) => e);

    assert.strictEqual(err.code, 'ERR_NETWORK');
    assert.strictEqual(err.cause, underlying); // still accessible for debugging
    assert.strictEqual(Object.getOwnPropertyDescriptor(err, 'cause').enumerable, false);
    assert.ok(!Object.keys(err).includes('cause'));
    // pino/winston-style own-property walk must not throw on the circular cause.
    assert.doesNotThrow(() => JSON.stringify(Object.fromEntries(Object.entries(err))));
  });

  it('should not unwrap a foreign AxiosError from a fetch TypeError cause', async () => {
    const foreignRequest = { foreign: true };
    const foreignConfig = { url: 'http://foreign.test/' };
    const foreignError = new AxiosError(
      'Foreign Error',
      'ERR_FOREIGN',
      foreignConfig,
      foreignRequest
    );
    const failingFetch = () =>
      Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: foreignError }));

    const err = await fetchAxios
      .get('/current', { env: { fetch: failingFetch } })
      .catch((error) => error);

    assert.notStrictEqual(err, foreignError);
    assert.strictEqual(err.code, AxiosError.ERR_NETWORK);
    assert.strictEqual(err.config.url, '/current');
    assert.notStrictEqual(err.config, foreignConfig);
    assert.notStrictEqual(err.request, foreignRequest);
    assert.strictEqual(err.cause, foreignError);
  });

  it('should get response headers', async () => {
    const server = await startHTTPServer(
      (req, res) => {
        res.setHeader('foo', 'bar');
        res.end(req.url);
      },
      { port: SERVER_PORT }
    );

    try {
      const { headers } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
        responseType: 'stream',
      });

      assert.strictEqual(headers.get('foo'), 'bar');
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('should preserve a response header named __proto__', async () => {
    const server = await startHTTPServer((req, res) => {
      res.setHeader('__proto__', 'server-value');
      res.setHeader('x-other', 'other-value');
      res.end('ok');
    });

    try {
      const { data, headers } = await fetchAxios.get(`http://localhost:${server.address().port}/`);

      assert.strictEqual(data, 'ok');
      assert.strictEqual(Object.getPrototypeOf(headers), axios.AxiosHeaders.prototype);
      assert.strictEqual(headers.get('__proto__'), 'server-value');
      assert.strictEqual(headers.get('__PROTO__'), 'server-value');
      assert.strictEqual(headers.get('x-other'), 'other-value');
      assert.strictEqual(headers.toJSON().__Proto__, 'server-value');
    } finally {
      await stopHTTPServer(server);
    }
  });

  describe('fetch adapter - Content-Type handling', () => {
    it('should set correct Content-Type for FormData automatically', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');

      const server = await startHTTPServer(
        (req, res) => {
          const contentType = req.headers['content-type'];
          assert.match(contentType, /^multipart\/form-data; boundary=/i);
          res.end('OK');
        },
        { port: SERVER_PORT }
      );

      try {
        await fetchAxios.post(`http://localhost:${server.address().port}/form`, form);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should send the fields of a form-data package object', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');
      form.append('file', Buffer.from('file content'), {
        filename: 'a.txt',
        contentType: 'text/plain',
      });

      const server = await startHTTPServer(
        async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          try {
            const received = await new Response(Buffer.concat(chunks), {
              headers: { 'Content-Type': req.headers['content-type'] },
            }).formData();
            const file = received.get('file');
            res.end(
              JSON.stringify({ foo: received.get('foo'), file: await file.text(), name: file.name })
            );
          } catch (err) {
            res.end(JSON.stringify({ error: err.message, body: Buffer.concat(chunks).toString() }));
          }
        },
        { port: SERVER_PORT }
      );

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/form`,
          form
        );

        assert.deepStrictEqual(data, { foo: 'bar', file: 'file content', name: 'a.txt' });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should send objects serialized by postForm as multipart fields', async () => {
      const server = await startHTTPServer(
        async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          try {
            const received = await new Response(Buffer.concat(chunks), {
              headers: { 'Content-Type': req.headers['content-type'] },
            }).formData();
            res.end(JSON.stringify([...received.entries()]));
          } catch (err) {
            res.end(JSON.stringify({ error: err.message, body: Buffer.concat(chunks).toString() }));
          }
        },
        { port: SERVER_PORT }
      );

      try {
        const { data } = await fetchAxios.postForm(
          `http://localhost:${server.address().port}/form`,
          { foo: 'bar', list: ['a', 'b'] }
        );

        assert.deepStrictEqual(data, [
          ['foo', 'bar'],
          ['list[]', 'a'],
          ['list[]', 'b'],
        ]);
      } finally {
        await stopHTTPServer(server);
      }
    });

    // Responds with the received byte count and the parsed multipart fields, with file
    // fields as { name, text }.
    const startFormServer = () =>
      startHTTPServer(
        async (req, res) => {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          try {
            const received = await new Response(body, {
              headers: { 'Content-Type': req.headers['content-type'] },
            }).formData();
            const fields = {};
            for (const [key, value] of received) {
              fields[key] =
                typeof value === 'string' ? value : { name: value.name, text: await value.text() };
            }
            res.end(JSON.stringify({ length: body.length, fields }));
          } catch (err) {
            res.end(JSON.stringify({ length: body.length, error: err.message }));
          }
        },
        { port: SERVER_PORT }
      );

    it('should check the declared length against maxBodyLength before reading a form-data package object', async () => {
      const form = new NodeFormData();
      form.append('foo', 'x'.repeat(200));
      let read = false;
      form.resume = () => {
        read = true;
      };

      const server = await startFormServer();

      try {
        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
            maxBodyLength: 50,
            timeout: 5000,
          }),
          (err) =>
            err instanceof AxiosError &&
            err.code === AxiosError.ERR_BAD_REQUEST &&
            /maxBodyLength/.test(err.message)
        );
        assert.strictEqual(read, false);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should count the bytes read from a form-data package object against maxBodyLength', async () => {
      const form = new NodeFormData();
      // The value never ends, so only the count kept while reading can reject the request.
      const value = new stream.PassThrough();
      value.write('x'.repeat(500));
      form.append('file', value, { filename: 'a.txt' });
      let formErrors = 0;
      form.on('error', () => formErrors++);

      const server = await startFormServer();

      try {
        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
            maxBodyLength: 300,
            timeout: 5000,
          }),
          (err) =>
            err instanceof AxiosError &&
            err.code === AxiosError.ERR_BAD_REQUEST &&
            /maxBodyLength/.test(err.message)
        );
        // getLengthSync() reports an error on a form with unknown lengths, so it must not run.
        assert.strictEqual(formErrors, 0);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should send a form-data package object whose length equals maxBodyLength', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');
      const length = form.getLengthSync();

      const server = await startFormServer();

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/form`,
          form,
          { maxBodyLength: length }
        );

        assert.deepStrictEqual(data, { length, fields: { foo: 'bar' } });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should report the size of a form-data package object to onUploadProgress', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');
      form.append('file', Buffer.alloc(1024), { filename: 'a.bin' });
      const expectedLength = form.getLengthSync();
      const events = [];

      const server = await startFormServer();

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/form`,
          form,
          {
            onUploadProgress: ({ loaded, total }) => events.push({ loaded, total }),
          }
        );

        assert.strictEqual(data.length, expectedLength);
        assert.ok(events.length > 0);
        assert.deepStrictEqual(events[events.length - 1], {
          loaded: expectedLength,
          total: expectedLength,
        });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should send stream values of a form-data package object', async () => {
      const form = new NodeFormData();
      form.append('first', stream.Readable.from(['unknown length']), { filename: 'a.txt' });
      form.append('second', stream.Readable.from(['known length']), {
        filename: 'b.txt',
        knownLength: 12,
      });

      const server = await startFormServer();

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/form`,
          form
        );

        assert.deepStrictEqual(data.fields, {
          first: { name: 'a.txt', text: 'unknown length' },
          second: { name: 'b.txt', text: 'known length' },
        });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should pass the bytes of a form-data package object to a custom fetch', async () => {
      const form = new NodeFormData();
      form.append('file', stream.Readable.from(['file content']), { filename: 'a.txt' });
      let body;

      const server = await startFormServer();

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/form`,
          form,
          {
            env: {
              fetch: (url, options) => {
                body = options.body;
                return fetch(url, options);
              },
              Request: null,
            },
          }
        );

        assert.ok(body instanceof Uint8Array);
        assert.deepStrictEqual(data.fields, { file: { name: 'a.txt', text: 'file content' } });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should send the Content-Type of a form-data package object when browser globals exist', async () => {
      const server = await startHTTPServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        res.end(JSON.stringify({ headers: req.headers, body: Buffer.concat(chunks).toString() }));
      });

      try {
        // The browser check runs when axios is loaded, so the client needs a fresh process.
        const output = await runModuleInChildProcess(`
          import FormData from 'form-data';

          globalThis.window = { location: { href: 'http://localhost/' } };
          globalThis.document = { cookie: '' };

          const { default: axios } = await import(${JSON.stringify(
            new URL('../../../index.js', import.meta.url).href
          )});

          const host = 'localhost:${server.address().port}/';
          const createForm = (wrap = (headers) => headers) => {
            const form = new FormData();
            const getHeaders = form.getHeaders;
            form.append('foo', 'bar');
            form.getHeaders = function () {
              return wrap({
                ...getHeaders.call(this),
                Authorization: 'from form',
                'Content-Length': '3',
                'X-Form': 'yes',
              });
            };
            return form;
          };
          const options = { adapter: 'fetch' };
          const auth = { username: 'user', password: 'pass' };
          const responses = [
            await axios.postForm('http://' + host, { foo: 'bar' }, options),
            await axios.post('http://' + host, createForm(), options),
            await axios.post('http://' + host, createForm(), { ...options, auth }),
            await axios.post('http://user:pass@' + host, createForm(), options),
            await axios.post('http://' + host, createForm((headers) => new Headers(headers)), options),
          ];
          const untyped = await axios.post('http://' + host, createForm(), {
            ...options,
            headers: { 'Content-Type': false },
          });

          console.log(
            JSON.stringify({
              results: responses.map((response) => response.data),
              untyped: untyped.data.headers['content-type'] || null,
            })
          );
        `);

        const { results, untyped } = JSON.parse(output);

        assert.strictEqual(untyped, null);

        for (const { headers, body } of results) {
          const [, boundary] = /^multipart\/form-data; ?boundary=(.+)$/.exec(
            headers['content-type']
          );
          assert.ok(body.startsWith(`--${boundary}\r\n`));
          assert.ok(body.includes('name="foo"\r\n\r\nbar\r\n'));
          assert.strictEqual(headers['x-form'], undefined);
          assert.strictEqual(headers['content-length'], String(Buffer.byteLength(body)));
        }

        const basic = `Basic ${Buffer.from('user:pass').toString('base64')}`;
        assert.deepStrictEqual(
          results.map(({ headers }) => headers.authorization),
          [undefined, undefined, basic, basic, undefined]
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    // A form of buffers ends synchronously while it is being read, and a form with a stream value
    // ends later, in a listener, where a throw would be uncaught.
    it.each([
      ['buffer', (bytes) => bytes],
      [
        'stream',
        (bytes) =>
          new stream.Readable({
            autoDestroy: false,
            read() {
              this.push(bytes);
              this.push(null);
            },
          }),
      ],
    ])(
      'should reject when the bytes of a form-data package object with a %s value cannot be allocated',
      async (type, createValue) => {
        const failure = new RangeError('Array buffer allocation failed');
        const size = 300000;
        const value = createValue(Buffer.alloc(size));
        const form = new NodeFormData();
        form.append('file', value, { filename: 'a.bin' });

        const OriginalUint8Array = globalThis.Uint8Array;
        let fetchCalls = 0;

        // Not in `finally`, which would not run if the request never settled.
        onTestFinished(() => {
          globalThis.Uint8Array = OriginalUint8Array;
        });

        globalThis.Uint8Array = new Proxy(OriginalUint8Array, {
          construct(target, args, newTarget) {
            if (args.length === 1 && args[0] > size) {
              throw failure;
            }
            return Reflect.construct(target, args, newTarget);
          },
        });

        await assert.rejects(
          fetchAxios.post('http://localhost/form', form, {
            env: {
              fetch: async () => {
                fetchCalls++;
                return new Response('ok');
              },
            },
          }),
          (err) => err instanceof AxiosError && err.cause === failure
        );

        assert.strictEqual(fetchCalls, 0);
        if (type === 'stream') {
          assert.strictEqual(value.destroyed, true);
        }
      }
    );

    it('should reject when a field after a stream value of a form-data package object cannot be encoded', async () => {
      const failure = new RangeError('Array buffer allocation failed');
      const value = new stream.Readable({
        autoDestroy: false,
        read() {
          this.push('content');
          this.push(null);
        },
      });
      const form = new NodeFormData();
      form.append('file', value, { filename: 'a.txt' });
      form.append('field', 'cannot be encoded');

      const encode = TextEncoder.prototype.encode;
      const spy = vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (text) {
        if (text === 'cannot be encoded') {
          throw failure;
        }
        return encode.call(this, text);
      });
      let fetchCalls = 0;

      onTestFinished(() => spy.mockRestore());

      await assert.rejects(
        fetchAxios.post('http://localhost/form', form, {
          env: {
            fetch: async () => {
              fetchCalls++;
              return new Response('ok');
            },
          },
        }),
        (err) => err instanceof AxiosError && err.cause === failure
      );

      assert.strictEqual(fetchCalls, 0);
      assert.strictEqual(value.destroyed, true);
    });

    it('should keep the cause when a stream value of a form-data package object fails', async () => {
      const failure = new Error('read failed');
      const form = new NodeFormData();
      form.append(
        'file',
        new stream.Readable({
          read() {
            this.destroy(failure);
          },
        }),
        { filename: 'a.txt' }
      );

      const server = await startFormServer();

      try {
        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/form`, form),
          (err) => err instanceof AxiosError && err.cause === failure
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should destroy the queued stream values of a form-data package object when another one fails', async () => {
      const failure = new Error('read failed');
      const failing = new stream.Readable({
        read() {
          setTimeout(() => this.destroy(failure), 1);
        },
      });
      const queued = fs.createReadStream(fileURLToPath(import.meta.url));
      const form = new NodeFormData();
      form.append('failing', failing, { filename: 'a.bin' });
      form.append('queued', queued, { filename: 'b.js' });

      try {
        await assert.rejects(
          fetchAxios.post('http://localhost/form', form),
          (err) => err instanceof AxiosError && err.cause === failure
        );
        assert.strictEqual(queued.destroyed, true);
      } finally {
        failing.destroy();
        queued.destroy();
      }
    });

    it('should stop reading a form-data package object when the request is aborted', async () => {
      const form = new NodeFormData();
      form.append('file', new stream.PassThrough(), { filename: 'a.txt' });
      const controller = new globalThis.AbortController();

      const server = await startFormServer();

      try {
        const request = fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
          signal: controller.signal,
          timeout: 5000,
        });
        setTimeout(() => controller.abort(), 50);

        await assert.rejects(
          request,
          (err) => err instanceof AxiosError && err.code === AxiosError.ERR_CANCELED
        );
        assert.strictEqual(getEventListeners(controller.signal, 'abort').length, 0);
      } finally {
        await stopHTTPServer(server);
      }
    });

    ['maxBodyLength', 'abort', 'timeout'].forEach((reason) => {
      it(`should destroy the stream values of a form-data package object rejected by ${reason}`, async () => {
        const current = new stream.Readable({
          read() {
            setTimeout(() => this.push(Buffer.alloc(1024)), 1);
          },
        });
        const queued = fs.createReadStream(fileURLToPath(import.meta.url));
        const form = new NodeFormData();
        form.append('current', current, { filename: 'a.bin' });
        form.append('queued', queued, { filename: 'b.js' });

        const controller = new globalThis.AbortController();
        const configs = {
          maxBodyLength: { maxBodyLength: 4096 },
          abort: { signal: controller.signal },
          timeout: { timeout: 50 },
        };
        reason === 'abort' && setTimeout(() => controller.abort(), 20);

        try {
          await assert.rejects(
            fetchAxios.post('http://localhost/form', form, configs[reason]),
            (err) => err instanceof AxiosError
          );
          assert.strictEqual(current.destroyed, true);
          assert.strictEqual(queued.destroyed, true);
        } finally {
          current.destroy();
          queued.destroy();
        }
      });
    });

    it('should not send a partly read form-data package object when the abort has no reason', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');
      form.append('file', new stream.PassThrough(), { filename: 'a.txt' });
      const controller = new globalThis.AbortController();
      const descriptor = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason');
      let sent = false;

      Object.defineProperty(AbortSignal.prototype, 'reason', {
        configurable: true,
        get: () => undefined,
      });

      try {
        const request = fetchAxios.post('http://localhost/form', form, {
          signal: controller.signal,
          env: {
            fetch: async () => {
              sent = true;
              return new Response('OK');
            },
          },
        });
        setTimeout(() => controller.abort(), 20);

        await assert.rejects(request, (err) => err.code === AxiosError.ERR_CANCELED);
        assert.strictEqual(sent, false);
      } finally {
        Object.defineProperty(AbortSignal.prototype, 'reason', descriptor);
      }
    });

    it('should not read a form-data package object for a GET request', async () => {
      const form = new NodeFormData();
      form.append('foo', 'bar');
      let read = false;
      form.resume = () => {
        read = true;
      };

      const server = await startFormServer();

      try {
        await assert.rejects(
          fetchAxios.request({
            url: `http://localhost:${server.address().port}/form`,
            method: 'get',
            data: form,
            timeout: 5000,
          })
        );
        assert.strictEqual(read, false);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should not use a resume() method inherited from Object.prototype on a form-data object', async () => {
      const server = await startFormServer();

      Object.prototype.resume = () => {};

      try {
        const form = new NodeFormData();
        form.append('foo', 'bar');

        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
            timeout: 5000,
          }),
          (err) => err instanceof AxiosError && err.code === AxiosError.ERR_NOT_SUPPORT
        );
      } finally {
        delete Object.prototype.resume;
        await stopHTTPServer(server);
      }
    });

    it('should remove manually set Content-Type without boundary for FormData', async () => {
      const form = new FormData();
      form.append('foo', 'bar');

      const server = await startHTTPServer(
        (req, res) => {
          const contentType = req.headers['content-type'];
          assert.match(contentType, /^multipart\/form-data; boundary=/i);
          res.end('OK');
        },
        { port: SERVER_PORT }
      );

      try {
        await fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should preserve Content-Type if it already has boundary', async () => {
      const form = new FormData();
      form.append('foo', 'bar');

      const customBoundary = '----CustomBoundary123';

      const server = await startHTTPServer(
        (req, res) => {
          const contentType = req.headers['content-type'];
          assert.ok(contentType.includes(customBoundary));
          res.end('OK');
        },
        { port: SERVER_PORT }
      );

      try {
        await fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
          headers: {
            'Content-Type': `multipart/form-data; boundary=${customBoundary}`,
          },
        });
      } finally {
        await stopHTTPServer(server);
      }
    });

    // Echoes the received Content-Type and the `foo` field parsed with that header,
    // so a header whose boundary does not match the body fails the assertion.
    const startFormDataEchoServer = () =>
      startHTTPServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const contentType = req.headers['content-type'] || '';
        const foo = await new Response(Buffer.concat(chunks), {
          headers: { 'Content-Type': contentType },
        })
          .formData()
          .then(
            (form) => form.get('foo'),
            (err) => err.message
          );
        res.end(JSON.stringify({ contentType, foo }));
      });

    it('should send native FormData as multipart/form-data when no Content-Type is set', async () => {
      const server = await startFormDataEchoServer();

      try {
        for (const method of ['post', 'put', 'patch']) {
          const form = new FormData();
          form.append('foo', 'bar');

          const { data } = await fetchAxios[method](
            `http://localhost:${server.address().port}/form`,
            form
          );

          assert.match(data.contentType, /^multipart\/form-data; boundary=/i, method);
          assert.strictEqual(data.foo, 'bar', method);
        }
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should replace a Content-Type without a multipart boundary for native FormData', async () => {
      const server = await startFormDataEchoServer();

      try {
        for (const contentType of [
          'application/x-www-form-urlencoded',
          'text/plain',
          'multipart/form-data; name="boundary=quoted"',
          'multipart/form-data; boundary=',
          'multipart/form-data; boundary=""',
          'text/plain; boundary=notmultipart',
          'multipart/form-data-x; boundary=notmultipart',
        ]) {
          const form = new FormData();
          form.append('foo', 'bar');

          const { data } = await fetchAxios.post(
            `http://localhost:${server.address().port}/form`,
            form,
            { headers: { 'Content-Type': contentType } }
          );

          assert.match(data.contentType, /^multipart\/form-data; boundary=/i, contentType);
          assert.strictEqual(data.foo, 'bar', contentType);
        }
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should reject a non-empty invalid multipart boundary for native FormData', async () => {
      const server = await startFormDataEchoServer();

      try {
        const form = new FormData();
        form.append('foo', 'bar');

        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/form`, form, {
            headers: { 'Content-Type': `multipart/form-data; boundary=${'a'.repeat(71)}` },
          }),
          { code: 'ERR_BAD_OPTION_VALUE', message: 'Invalid multipart boundary' }
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    describe('Blob and File bodies', () => {
      const sendBlob = async (blob, config, method = 'put') => {
        const server = await startHTTPServer(async (req, res) => {
          let body = '';
          for await (const chunk of req) body += chunk;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ type: req.headers['content-type'] ?? null, body }));
        });

        try {
          const { data } = await fetchAxios.request({
            url: `http://localhost:${server.address().port}/upload`,
            method,
            data: blob,
            ...config,
          });
          return data;
        } finally {
          await stopHTTPServer(server);
        }
      };

      it("should send a File's type as Content-Type with the File as the body", async () => {
        const file = new File(['png-bytes'], 'a.png', { type: 'image/png' });

        assert.deepStrictEqual(await sendBlob(file), { type: 'image/png', body: 'png-bytes' });
      });

      it("should send a Blob's type as Content-Type for a POST", async () => {
        const blob = new Blob(['raw'], { type: 'image/png' });

        assert.deepStrictEqual(await sendBlob(blob, undefined, 'post'), {
          type: 'image/png',
          body: 'raw',
        });
      });

      it('should send application/octet-stream for a Blob without a type', async () => {
        assert.strictEqual((await sendBlob(new Blob(['raw']))).type, 'application/octet-stream');
      });

      it('should keep an explicit Content-Type for a Blob', async () => {
        const blob = new Blob(['raw'], { type: 'application/json' });

        assert.strictEqual(
          (await sendBlob(blob, { headers: { 'Content-Type': 'image/png' } })).type,
          'image/png'
        );
      });

      it('should not set Content-Type when the request sets it to false', async () => {
        assert.strictEqual(
          (await sendBlob(new Blob(['raw']), { headers: { 'Content-Type': false } })).type,
          null
        );
      });

      it("should send a Blob's type when transformRequest replaces the default", async () => {
        const blob = new Blob(['raw'], { type: 'image/png' });

        assert.strictEqual(
          (await sendBlob(blob, { transformRequest: [(data) => data] }, 'post')).type,
          'image/png'
        );
      });

      it('should not add a Content-Type for a DELETE with a Blob without a type', async () => {
        assert.strictEqual((await sendBlob(new Blob(['raw']), undefined, 'delete')).type, null);
      });
    });
  });

  describe('fetch adapter - User-Agent header', () => {
    it('should set User-Agent header to axios/<version> by default', async () => {
      const server = await startHTTPServer(
        (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ userAgent: req.headers['user-agent'] }));
        },
        { port: SERVER_PORT }
      );

      try {
        const { data } = await fetchAxios.post(`http://localhost:${server.address().port}/`, {
          payload: 'test',
        });

        assert.strictEqual(data.userAgent, `axios/${VERSION}`);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should not override a user-provided User-Agent header', async () => {
      const customUA = 'my-custom-agent/1.0';

      const server = await startHTTPServer(
        (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ userAgent: req.headers['user-agent'] }));
        },
        { port: SERVER_PORT }
      );

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/`,
          { payload: 'test' },
          { headers: { 'User-Agent': customUA } }
        );

        assert.strictEqual(data.userAgent, customUA);
      } finally {
        await stopHTTPServer(server);
      }
    });
  });

  describe('fetch adapter - credentials', () => {
    const captureCredentials = async (withCredentials) => {
      let credentials;

      await fetchAxios.get('http://localhost/credentials', {
        withCredentials,
        env: {
          fetch: async (request) => {
            credentials = request.credentials;
            return new Response('ok');
          },
        },
      });

      return credentials;
    };

    it('should keep same-origin credentials when withCredentials is false', async () => {
      assert.strictEqual(await captureCredentials(false), 'same-origin');
    });

    it('should use same-origin credentials when withCredentials is not set', async () => {
      assert.strictEqual(await captureCredentials(undefined), 'same-origin');
    });

    it('should keep same-origin credentials for other falsy withCredentials values', async () => {
      assert.strictEqual(await captureCredentials(null), 'same-origin');
      assert.strictEqual(await captureCredentials(0), 'same-origin');
    });

    it('should include credentials when withCredentials is true', async () => {
      assert.strictEqual(await captureCredentials(true), 'include');
    });

    it('should pass string withCredentials values through unchanged', async () => {
      assert.strictEqual(await captureCredentials('omit'), 'omit');
      assert.strictEqual(await captureCredentials('include'), 'include');
    });

    it('should not let fetchOptions.credentials override withCredentials', async () => {
      let captured;

      await fetchAxios.get('http://localhost/credentials', {
        withCredentials: false,
        fetchOptions: { credentials: 'omit' },
        env: {
          fetch: async (request, init) => {
            captured = { request, init };
            return new Response('ok');
          },
        },
      });

      assert.strictEqual(captured.request.credentials, 'same-origin');
      // init carries the resolved value, non-enumerable so it does not replace a
      // custom fetch's own defaults when spread.
      assert.strictEqual(captured.init.credentials, 'same-origin');
      assert.strictEqual(Object.keys(captured.init).includes('credentials'), false);
    });
  });

  describe('env config', () => {
    it('should fallback to globalThis when utils.global is temporarily undefined', () => {
      const originalGlobal = utils.global;

      try {
        utils.global = undefined;

        assert.doesNotThrow(() =>
          getFetch({
            env: {
              fetch() {},
            },
          })
        );
      } finally {
        utils.global = originalGlobal;
      }
    });

    it('should respect env fetch API configuration', async () => {
      const { data, headers } = await fetchAxios.get('/', {
        env: {
          fetch() {
            return {
              headers: {
                foo: '1',
              },
              text: async () => 'test',
            };
          },
        },
      });

      assert.strictEqual(headers.get('foo'), '1');
      assert.strictEqual(data, 'test');
    });

    it('should be able to request with lack of Request object', async () => {
      const form = new FormData();

      form.append('x', '1');

      const { data, headers } = await fetchAxios.post('/', form, {
        onUploadProgress() {
          // dummy listener to activate streaming
        },
        env: {
          Request: null,
          fetch() {
            return {
              headers: {
                foo: '1',
              },
              text: async () => 'test',
            };
          },
        },
      });

      assert.strictEqual(headers.get('foo'), '1');
      assert.strictEqual(data, 'test');
    });

    it('should pass safe options when the Request object is unavailable', async () => {
      let captured;

      Object.prototype.cache = 'no-store';
      Object.prototype.redirect = 'manual';

      try {
        const { data } = await fetchAxios.get('/', {
          env: {
            Request: null,
            fetch(_url, init) {
              captured = init;
              return {
                headers: {},
                text: async () => 'test',
              };
            },
          },
        });

        assert.strictEqual(data, 'test');
        assert.strictEqual(Object.getPrototypeOf(captured), null);
        assert.strictEqual(captured.cache, undefined);
        assert.strictEqual(captured.redirect, undefined);
      } finally {
        delete Object.prototype.cache;
        delete Object.prototype.redirect;
      }
    });

    it('should be able to handle response with lack of Response object', async () => {
      const { data, headers } = await fetchAxios.get('/', {
        onDownloadProgress() {
          // dummy listener to activate streaming
        },
        env: {
          Request: null,
          Response: null,
          fetch() {
            return {
              headers: {
                foo: '1',
              },
              text: async () => 'test',
            };
          },
        },
      });

      assert.strictEqual(headers.get('foo'), '1');
      assert.strictEqual(data, 'test');
    });

    it('should fallback to the global on undefined env value', async () => {
      const server = await startHTTPServer((req, res) => res.end('OK'), { port: SERVER_PORT });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          env: {
            fetch: undefined,
          },
        });

        assert.strictEqual(data, 'OK');
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should use current global fetch when env fetch is not specified', async () => {
      const globalFetch = global.fetch;

      vi.stubGlobal('fetch', async () => {
        return {
          headers: {
            foo: '1',
          },
          text: async () => 'global',
        };
      });

      const server = await startHTTPServer((req, res) => res.end('OK'), { port: SERVER_PORT });

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          env: {
            fetch: undefined,
          },
        });

        assert.strictEqual(data, 'global');
      } finally {
        vi.stubGlobal('fetch', globalFetch);
        await stopHTTPServer(server);
      }
    });
  });

  describe('size limits', () => {
    // Give each server its own port so aborted uploads cannot reset later
    // requests through a reused fetch connection pool.
    const makeUploadStream = (totalBytes, chunkSize = 512) => {
      let remaining = totalBytes;

      return new ReadableStream({
        pull(controller) {
          if (remaining <= 0) {
            controller.close();
            return;
          }

          const size = Math.min(chunkSize, remaining);
          remaining -= size;
          controller.enqueue(new Uint8Array(size));
        },
      });
    };

    it('should reject an outbound body that exceeds maxBodyLength with ERR_BAD_REQUEST', async () => {
      const server = await startHTTPServer(
        (req, res) => {
          res.end('ok');
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/`, 'A'.repeat(2048), {
            maxBodyLength: 1024,
          }),
          (err) => {
            assert.strictEqual(err.code, 'ERR_BAD_REQUEST');
            assert.match(err.message, /Request body larger than maxBodyLength limit/);
            return true;
          }
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should reject a streamed outbound body that exceeds maxBodyLength during upload', async () => {
      let bytesReceived = 0;
      const server = await startHTTPServer(
        (req, res) => {
          req.on('data', (chunk) => {
            bytesReceived += chunk.length;
          });
          req.on('error', () => {});
          req.on('end', () => {
            res.end('ok');
          });
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          fetchAxios.post(`http://localhost:${server.address().port}/`, makeUploadStream(2048), {
            maxBodyLength: 1024,
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
          (err) => {
            assert.strictEqual(err.code, 'ERR_BAD_REQUEST');
            assert.strictEqual(err.message, 'Request body larger than maxBodyLength limit');
            return true;
          }
        );

        assert.ok(
          bytesReceived <= 1024,
          `server should not receive more than maxBodyLength; got ${bytesReceived}`
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should enforce maxBodyLength on a stream even when a smaller Content-Length is declared', async () => {
      let bytesReceived = 0;
      const server = await startHTTPServer(
        (req, res) => {
          req.on('data', (chunk) => {
            bytesReceived += chunk.length;
          });
          req.on('error', () => {});
          req.on('end', () => {
            res.end('ok');
          });
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          // A caller-declared Content-Length that under-reports the real body
          // must not let an oversized stream slip past the limit.
          fetchAxios.post(`http://localhost:${server.address().port}/`, makeUploadStream(8192), {
            maxBodyLength: 1024,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': '500',
            },
          }),
          (err) => {
            assert.strictEqual(err.code, 'ERR_BAD_REQUEST');
            assert.strictEqual(err.message, 'Request body larger than maxBodyLength limit');
            return true;
          }
        );

        assert.ok(
          bytesReceived <= 1024,
          `server should not receive more than maxBodyLength; got ${bytesReceived}`
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should enforce maxBodyLength with custom fetch when Request is unavailable', async () => {
      let bytesRead = 0;

      await assert.rejects(
        fetchAxios.post('/', makeUploadStream(2048), {
          maxBodyLength: 1024,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': '1',
          },
          env: {
            Request: null,
            async fetch(_url, options) {
              for await (const chunk of options.body) {
                bytesRead += chunk.byteLength;
              }
              return {
                headers: {},
                status: 200,
                statusText: 'OK',
                text: async () => 'ok',
              };
            },
          },
        }),
        (err) => {
          assert.strictEqual(err.code, 'ERR_BAD_REQUEST');
          assert.strictEqual(err.message, 'Request body larger than maxBodyLength limit');
          return true;
        }
      );

      assert.ok(bytesRead <= 1024, `custom fetch read too many bytes; got ${bytesRead}`);
    });

    it('should not force ReadableStream bodies when Request does not support request streams', async () => {
      let fetchCalled = false;

      class NoStreamRequest {
        constructor(_url, init) {
          if (init && utils.isReadableStream(init.body)) {
            throw new TypeError('ReadableStream request bodies are unsupported');
          }
        }
      }

      await assert.rejects(
        fetchAxios.post('/', stream.Readable.from([Buffer.alloc(2048)]), {
          maxBodyLength: 1024,
          headers: {
            'Content-Type': 'application/octet-stream',
          },
          env: {
            Request: NoStreamRequest,
            Response: null,
            async fetch() {
              fetchCalled = true;
              return {
                headers: {},
                status: 200,
                statusText: 'OK',
                text: async () => 'ok',
              };
            },
          },
        }),
        (err) => {
          assert.strictEqual(err.code, 'ERR_NOT_SUPPORT');
          assert.strictEqual(
            err.message,
            'Stream request bodies are not supported by the current fetch implementation'
          );
          return true;
        }
      );

      assert.strictEqual(fetchCalled, false, 'fetch must not receive a forced ReadableStream body');
    });

    it('should reject a response whose Content-Length exceeds maxContentLength with ERR_BAD_RESPONSE', async () => {
      const payload = 'A'.repeat(8 * 1024);
      const server = await startHTTPServer(
        (req, res) => {
          res.setHeader('Content-Length', Buffer.byteLength(payload));
          res.end(payload);
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          fetchAxios.get(`http://localhost:${server.address().port}/`, {
            maxContentLength: 1024,
          }),
          (err) => {
            assert.strictEqual(err.code, 'ERR_BAD_RESPONSE');
            assert.match(err.message, /maxContentLength size of 1024 exceeded/);
            return true;
          }
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should handle plain object response headers while enforcing maxContentLength', async () => {
      const { data, headers } = await fetchAxios.get('/', {
        maxContentLength: 10,
        env: {
          async fetch() {
            return {
              status: 200,
              statusText: 'OK',
              headers: {
                'content-length': '4',
                foo: 'bar',
              },
              body: new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array([116, 101, 115, 116]));
                  controller.close();
                },
              }),
            };
          },
        },
      });

      assert.strictEqual(data, 'test');
      assert.strictEqual(headers.get('foo'), 'bar');
    });

    it('should reject a chunked response that exceeds maxContentLength during streaming', async () => {
      const server = await startHTTPServer(
        (req, res) => {
          // Omit content-length so the cheap pre-check cannot fire; force
          // the stream-based enforcement path.
          res.setHeader('Transfer-Encoding', 'chunked');
          const chunk = 'B'.repeat(1024);
          let sent = 0;
          const writeNext = () => {
            if (sent >= 8) {
              return res.end();
            }
            sent++;
            res.write(chunk, writeNext);
          };
          writeNext();
        },
        { port: 0 }
      );

      try {
        await assert.rejects(
          fetchAxios.get(`http://localhost:${server.address().port}/`, {
            maxContentLength: 512,
          }),
          (err) => {
            assert.strictEqual(err.code, 'ERR_BAD_RESPONSE');
            assert.match(err.message, /maxContentLength size of 512 exceeded/);
            return true;
          }
        );
      } finally {
        await stopHTTPServer(server);
      }
    });

    for (const preserveCause of [true, false]) {
      it(`should preserve a response size error when the runtime wraps it ${preserveCause ? 'with' : 'without'} a cause`, async () => {
        let originalError;
        let wrappedError;
        let dispatchedRequest;

        class WrappedResponse extends Response {
          async text() {
            try {
              return await super.text();
            } catch (error) {
              originalError = error;
              wrappedError = new TypeError('fetch failed');
              if (preserveCause) {
                wrappedError.cause = error;
              }
              throw wrappedError;
            }
          }
        }

        await assert.rejects(
          fetchAxios.get('/wrapped-response-limit', {
            maxContentLength: 512,
            env: {
              Response: WrappedResponse,
              async fetch(request) {
                dispatchedRequest = request;
                // No Content-Length: the actual body must cross the streaming limit.
                return new Response(
                  new ReadableStream({
                    start(controller) {
                      controller.enqueue(new Uint8Array(1024));
                      controller.close();
                    },
                  })
                );
              },
            },
          }),
          (error) => {
            assert.ok(originalError instanceof AxiosError);
            assert.ok(wrappedError instanceof TypeError);
            assert.strictEqual(error, originalError);
            assert.strictEqual(error.code, AxiosError.ERR_BAD_RESPONSE);
            assert.strictEqual(error.message, 'maxContentLength size of 512 exceeded');
            assert.strictEqual(error.config.url, '/wrapped-response-limit');
            assert.strictEqual(error.config.maxContentLength, 512);
            assert.strictEqual(error.request, dispatchedRequest);
            return true;
          }
        );
      });
    }

    it('should keep response size errors local to each invocation of a cached adapter', async () => {
      class WrappedResponse extends Response {
        async text() {
          try {
            return await super.text();
          } catch (error) {
            throw new TypeError('fetch failed');
          }
        }
      }

      const client = axios.create({
        adapter: 'fetch',
        baseURL: LOCAL_SERVER_URL,
        maxContentLength: 512,
        env: {
          Response: WrappedResponse,
          async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === '/network-error') {
              throw new TypeError('fetch failed');
            }
            const size = path === '/oversized' ? 1024 : path === '/empty' ? 0 : 512;
            return new Response('A'.repeat(size));
          },
        },
      });

      const results = await Promise.all(
        ['/oversized', '/exact', '/empty'].map((path) => client.get(path).catch((error) => error))
      );

      assert.ok(results[0] instanceof AxiosError);
      assert.strictEqual(results[0].code, AxiosError.ERR_BAD_RESPONSE);
      assert.strictEqual(results[0].config.url, '/oversized');
      assert.strictEqual(results[1].data, 'A'.repeat(512));
      assert.strictEqual(results[2].data, '');

      await assert.rejects(client.get('/network-error'), (error) => {
        assert.strictEqual(error.code, AxiosError.ERR_NETWORK);
        assert.strictEqual(error.config.url, '/network-error');
        return true;
      });
      assert.strictEqual((await client.get('/after')).data, 'A'.repeat(512));
    });

    it('should reject a data: URL whose decoded size exceeds maxContentLength (base64)', async () => {
      const payload = 'A'.repeat(4096);
      const dataUrl =
        'data:application/octet-stream;base64,' + Buffer.from(payload).toString('base64');

      // Use a dedicated instance without baseURL — combineURLs would otherwise
      // prepend baseURL to a data: URL and neutralise the pre-check.
      const bareAxios = axios.create({ adapter: 'fetch' });

      await assert.rejects(bareAxios.get(dataUrl, { maxContentLength: 16 }), (err) => {
        assert.strictEqual(err.code, 'ERR_BAD_RESPONSE');
        assert.match(err.message, /maxContentLength size of 16 exceeded/);
        return true;
      });
    });

    it('should reject percent-embedded base64 whose decoded size exceeds maxContentLength', async () => {
      const body = 'QQ' + '%41'.repeat(4000);
      const dataUrl = 'data:application/octet-stream;base64,' + body;
      const bareAxios = axios.create({ adapter: 'fetch' });

      await assert.rejects(bareAxios.get(dataUrl, { maxContentLength: 3000 }), (err) => {
        assert.strictEqual(err.code, AxiosError.ERR_BAD_RESPONSE);
        assert.match(err.message, /maxContentLength size of 3000 exceeded/);
        return true;
      });
    });

    it('should allow percent-encoded base64 padding at the decoded maxContentLength', async () => {
      const bareAxios = axios.create({ adapter: 'fetch' });
      const { data } = await bareAxios.get('data:text/plain;base64,TQ%3D%3D', {
        maxContentLength: 1,
      });

      assert.strictEqual(data, 'M');
    });

    it('should ignore a data: URL fragment when enforcing maxContentLength', async () => {
      const bareAxios = axios.create({ adapter: 'fetch' });
      const dataUrl = 'data:text/plain;base64,TQ==#' + 'x'.repeat(4096);
      const { data } = await bareAxios.get(dataUrl, { maxContentLength: 1 });

      assert.strictEqual(data, 'M');
    });

    it('should reject a data: URL whose body size exceeds maxContentLength (non-base64)', async () => {
      const dataUrl = 'data:text/plain,' + 'X'.repeat(4096);

      const bareAxios = axios.create({ adapter: 'fetch' });

      await assert.rejects(bareAxios.get(dataUrl, { maxContentLength: 16 }), (err) => {
        assert.strictEqual(err.code, 'ERR_BAD_RESPONSE');
        assert.match(err.message, /maxContentLength size of 16 exceeded/);
        return true;
      });
    });

    it('should allow a percent-encoded data: URL within decoded maxContentLength', async () => {
      const bareAxios = axios.create({ adapter: 'fetch' });
      const { data } = await bareAxios.get('data:text/plain,%E2%82%AC', {
        maxContentLength: 4,
      });

      assert.strictEqual(data, '\u20ac');
    });

    it('should reject oversized data: URLs with // or embedded :// before calling fetch', async () => {
      const payload = 'A'.repeat(64);
      const base64Payload = Buffer.from(payload).toString('base64');
      const cases = [
        { url: 'data://,' + payload },
        { url: 'DATA://,' + payload },
        { url: ' \tDATA://,' + payload },
        { url: 'd\na\rt\ta://,' + payload },
        { url: 'DaTa://text/plain,' + payload },
        { url: 'DATA://;base64,' + base64Payload },
        { url: 'data:text/plain,http://example.com/' + payload },
        { url: 'DATA://,' + payload, baseURL: 'https://example.com' },
      ];

      for (const { url, baseURL } of cases) {
        let fetchCalls = 0;
        const spyFetch = (...args) => {
          fetchCalls++;
          return fetch(...args);
        };

        const bareAxios = axios.create({ adapter: 'fetch', baseURL });
        await assert.rejects(
          bareAxios.get(url, {
            maxContentLength: 16,
            env: { fetch: spyFetch },
          }),
          (err) => {
            assert.ok(err instanceof AxiosError);
            assert.strictEqual(err.code, AxiosError.ERR_BAD_RESPONSE);
            assert.strictEqual(err.message, 'maxContentLength size of 16 exceeded');
            return true;
          }
        );
        assert.strictEqual(fetchCalls, 0, `expected fetch not to be called for ${url}`);
      }
    });

    it('should allow a data:// URL at or below maxContentLength', async () => {
      const bareAxios = axios.create({ adapter: 'fetch' });
      const { data } = await bareAxios.get('DATA://,ok', {
        maxContentLength: 2,
      });

      assert.strictEqual(data, 'ok');
    });

    it('should ignore whitespace around a data: URL when enforcing maxContentLength', async () => {
      const { data } = await axios.get(' data:text/plain,ok \t\n ', {
        adapter: 'fetch',
        maxContentLength: 2,
      });

      assert.strictEqual(data, 'ok');
    });

    it('should reject oversized data: URLs when the URL implementation does not report data:', async () => {
      // React Native's URL resolves a data: URL against the base as if it were relative.
      // Its protocol getter throws before 0.80 and reports the base's protocol after that.
      const NativeURL = globalThis.URL;
      class ReactNativeURL {
        constructor(url, base) {
          this.href = `${base}/${url}`;
        }
        get protocol() {
          return 'http:';
        }
      }
      class LegacyReactNativeURL extends ReactNativeURL {
        get protocol() {
          throw new Error('URL.protocol is not implemented');
        }
      }

      const payload = 'A'.repeat(64);
      for (const URLImplementation of [ReactNativeURL, LegacyReactNativeURL]) {
        for (const url of ['data://,' + payload, 'data:text/plain,http://example.com/' + payload]) {
          let fetchCalls = 0;
          let error;
          globalThis.URL = URLImplementation;
          try {
            error = await axios
              .get(url, {
                adapter: 'fetch',
                maxContentLength: 16,
                env: {
                  Request: null,
                  fetch: async () => {
                    fetchCalls++;
                    return new Response(payload);
                  },
                },
              })
              .catch((err) => err);
          } finally {
            globalThis.URL = NativeURL;
          }

          const label = `${URLImplementation.name} ${url}`;
          assert.ok(error instanceof AxiosError, label);
          assert.strictEqual(error.code, AxiosError.ERR_BAD_RESPONSE, label);
          assert.strictEqual(error.message, 'maxContentLength size of 16 exceeded', label);
          assert.strictEqual(fetchCalls, 0, label);
        }
      }
    });

    it('should leave an unparsable URL to Request/fetch when maxContentLength is set', async () => {
      // No ':' or '@' after '://', so the credential check does not parse this URL.
      const url = 'http://exa mple.com/';
      const rejectionFor = async (config) => {
        const fetchCalls = [];
        const spyFetch = (...args) => {
          fetchCalls.push(args[0]);
          return Promise.reject(new Error('fetch rejected the URL'));
        };

        const err = await axios
          .get(url, {
            adapter: 'fetch',
            // Disable Request so the URL reaches the injected fetch instead of
            // being rejected before the fetch invocation.
            env: { Request: null, fetch: spyFetch },
            ...config,
          })
          .then(
            () => assert.fail('expected the request to reject'),
            (e) => e
          );

        return { code: err.code, message: err.message, fetchCalls };
      };

      const limited = await rejectionFor({ maxContentLength: 16 });
      const unlimited = await rejectionFor({});

      assert.notStrictEqual(limited.code, AxiosError.ERR_BAD_RESPONSE);
      assert.deepStrictEqual(limited, unlimited);
      assert.deepStrictEqual(limited.fetchCalls, [url]);
    });

    it('should not fail a request when the URL implementation cannot report a protocol', async () => {
      // React Native before 0.80 ships a URL whose protocol getter throws.
      const NativeURL = globalThis.URL;
      class URLWithoutProtocol extends NativeURL {
        get protocol() {
          throw new Error('URL.protocol is not implemented');
        }
      }

      let fetchCalls = 0;
      globalThis.URL = URLWithoutProtocol;
      try {
        const { data } = await axios.get('https://api.example.com/items', {
          adapter: 'fetch',
          maxContentLength: 1000,
          env: {
            Request: null,
            fetch: async () => {
              fetchCalls++;
              return new Response('ok');
            },
          },
        });

        assert.strictEqual(data, 'ok');
      } finally {
        globalThis.URL = NativeURL;
      }

      assert.strictEqual(fetchCalls, 1);
    });

    it('should allow a response at or below maxContentLength', async () => {
      const payload = 'ok';
      const server = await startHTTPServer(
        (req, res) => {
          res.end(payload);
        },
        { port: 0 }
      );

      try {
        const { data } = await fetchAxios.get(`http://localhost:${server.address().port}/`, {
          maxContentLength: 1024,
        });
        assert.strictEqual(data, payload);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should allow a streamed outbound body at or below maxBodyLength', async () => {
      const payloadLength = 1024;
      let bytesReceived = 0;
      const server = await startHTTPServer(
        (req, res) => {
          req.on('data', (chunk) => {
            bytesReceived += chunk.length;
          });
          req.on('end', () => {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ received: bytesReceived }));
          });
        },
        { port: 0 }
      );

      try {
        const { data } = await fetchAxios.post(
          `http://localhost:${server.address().port}/`,
          makeUploadStream(payloadLength),
          {
            maxBodyLength: 1024,
            headers: { 'Content-Type': 'application/octet-stream' },
          }
        );

        assert.strictEqual(data.received, payloadLength);
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('should allow a body at or below maxBodyLength', async () => {
      const payload = 'hello';
      let received;
      const server = await startHTTPServer(
        (req, res) => {
          const chunks = [];
          req.on('data', (c) => chunks.push(c));
          req.on('end', () => {
            received = Buffer.concat(chunks).toString();
            res.end('ok');
          });
        },
        { port: 0 }
      );

      try {
        await fetchAxios.post(`http://localhost:${server.address().port}/`, payload, {
          maxBodyLength: 1024,
        });
        assert.strictEqual(received, payload);
      } finally {
        await stopHTTPServer(server);
      }
    });
  });

  describe('capability probe cleanup', () => {
    // Each test passes its own env.Request or env.Response, which is a fresh
    // getFetch cache key, so factory() re-runs the capability probes.

    // Records cancel() calls on one exact stream and keeps the returned promise.
    const trackCancel = (stream) => {
      const probe = { stream, calls: 0, result: undefined };
      const cancel = stream.cancel;

      stream.cancel = function (...args) {
        probe.calls++;
        probe.result = cancel.apply(this, args);

        return probe.result;
      };

      return probe;
    };

    const assertReleased = async (probe) => {
      assert.strictEqual(probe.calls, 1, 'the probe body should be cancelled exactly once');
      await probe.result;
      assert.match(util.inspect(probe.stream), /state: 'closed'/);
    };

    // The request stream probe is the only Request built with a `duplex` getter;
    // requests made by the adapter pass a plain value.
    const isRequestProbe = (init) => {
      const duplex = init && Object.getOwnPropertyDescriptor(init, 'duplex');

      return Boolean(duplex && duplex.get);
    };

    const withUnhandledRejections = async (fn) => {
      const rejections = [];
      const onUnhandledRejection = (reason) => rejections.push(reason);

      process.on('unhandledRejection', onUnhandledRejection);

      try {
        await fn();
        await setTimeoutAsync(50);
      } finally {
        process.off('unhandledRejection', onUnhandledRejection);
      }

      return rejections;
    };

    const asStream = (value) => {
      Object.defineProperty(value, Symbol.toStringTag, { value: 'ReadableStream' });

      return value;
    };

    it('should cancel the exact ReadableStream created by the request stream probe', async () => {
      const probes = [];

      class ProbeRequest extends Request {
        constructor(input, init) {
          super(input, init);

          if (isRequestProbe(init)) {
            probes.push(trackCancel(super.body));
          }
        }
      }

      getFetch({ env: { fetch: async () => new Response('ok'), Request: ProbeRequest } });

      assert.strictEqual(probes.length, 1, 'the request stream probe should build one Request');
      await assertReleased(probes[0]);
    });

    it('should cancel the exact ReadableStream created by the response stream probe', async () => {
      // A prototype spy on ReadableStream#cancel cannot tell the two probes apart,
      // so track the exact body this probe reads.
      const probes = [];

      class ProbeResponse extends Response {
        get body() {
          const body = super.body;

          if (body && !probes.some((probe) => probe.stream === body)) {
            probes.push(trackCancel(body));
          }

          return body;
        }
      }

      getFetch({ env: { fetch: async () => new Response('ok'), Response: ProbeResponse } });

      assert.strictEqual(probes.length, 1, 'the response stream probe should read one body');
      await assertReleased(probes[0]);
    });

    it('should cancel the bodies created by the null body probe', async () => {
      const probes = [];

      class ProbeRequest extends Request {
        constructor(input, init) {
          super(input, init);

          // This probe builds a request with a body, then copies it with `body: null`.
          if (
            init &&
            (init.body === 'x' || (init.body === null && input instanceof ProbeRequest))
          ) {
            probes.push(trackCancel(super.body));
          }
        }
      }

      getFetch({ env: { fetch: async () => new Response('ok'), Request: ProbeRequest } });
      await setTimeoutAsync(50);

      assert.strictEqual(probes.length, 2, 'the null body probe should build two requests');
      probes.forEach((probe) => {
        assert.strictEqual(probe.calls, 1, 'each probe body should be cancelled exactly once');
        assert.match(util.inspect(probe.stream), /state: 'closed'/);
      });
    });

    it('should not emit an unhandled rejection when the request probe body cannot be cancelled', async () => {
      // A locked stream rejects cancel(), as a polyfilled stream can when the
      // runtime has already taken a reader on the request body.
      const lockedBody = new ReadableStream();
      lockedBody.getReader();

      class LockedProbeRequest extends Request {
        constructor(input, init) {
          super(input, init);

          if (isRequestProbe(init)) {
            Object.defineProperty(this, 'body', { value: lockedBody });
          }
        }
      }

      const data = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
          controller.close();
        },
      });

      let response;

      const rejections = await withUnhandledRejections(async () => {
        // maxBodyLength with a stream body throws ERR_NOT_SUPPORT unless request
        // stream support was detected.
        response = await fetchAxios.post('/', data, {
          maxBodyLength: 1000,
          env: {
            fetch: async () => ({ status: 200, headers: {}, text: async () => 'ok' }),
            Request: LockedProbeRequest,
          },
        });
      });

      assert.deepStrictEqual(rejections, []);
      assert.strictEqual(response.data, 'ok');
    });

    // `utils.isReadableStream` is a toStringTag check rather than a structural
    // one, so a custom env.Response can expose a stream-like body whose cancel()
    // is missing or broken. Cleanup must not downgrade the detected support or
    // leak a rejection.
    it.each([
      ['has no cancel()', undefined],
      [
        'throws from cancel()',
        () => {
          throw new TypeError('cancel unsupported');
        },
      ],
      ['rejects from cancel()', () => Promise.reject(new Error('cancel failed'))],
      [
        'returns a rejecting thenable without catch()',
        () => {
          const rejected = Promise.reject(new Error('cancel failed'));

          return { then: (onFulfilled, onRejected) => rejected.then(onFulfilled, onRejected) };
        },
      ],
    ])('should keep response stream support when the probe body %s', async (_, cancel) => {
      let calls = 0;
      const probeBody = asStream({
        cancel:
          cancel &&
          function (...args) {
            calls++;

            return cancel.apply(this, args);
          },
      });

      const StubResponse = function () {};

      Object.defineProperty(StubResponse.prototype, 'body', { get: () => probeBody });

      const responseBody = asStream({});
      let data;

      const rejections = await withUnhandledRejections(async () => {
        ({ data } = await fetchAxios.get('/', {
          responseType: 'stream',
          env: {
            fetch: async () => ({ status: 200, headers: {}, body: responseBody }),
            Response: StubResponse,
          },
        }));
      });

      assert.strictEqual(calls, cancel ? 1 : 0);
      assert.deepStrictEqual(rejections, []);
      // A downgraded capability resolves `stream` through the generic resolver,
      // which throws ERR_NOT_SUPPORT instead of handing back the body.
      assert.strictEqual(data, responseBody);
    });

    it('should cancel the response probe body when the capability check throws', () => {
      // Object.prototype.toString reads Symbol.toStringTag, so a custom
      // env.Response can make the check throw before it returns.
      let cancelled = false;

      const probeBody = {
        cancel() {
          cancelled = true;

          return Promise.resolve();
        },
        get [Symbol.toStringTag]() {
          throw new TypeError('toStringTag unsupported');
        },
      };

      const StubResponse = function () {};

      Object.defineProperty(StubResponse.prototype, 'body', { get: () => probeBody });

      getFetch({ env: { fetch: async () => new Response('ok'), Response: StubResponse } });

      assert.ok(cancelled, 'the probe body should be cancelled even when the check throws');
    });
  });
});

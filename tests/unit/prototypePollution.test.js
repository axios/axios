/* eslint-disable no-prototype-builtins */
import { afterEach, beforeAll, describe, it } from 'vitest';
import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import vm from 'node:vm';
import utils from '../../lib/utils.js';
import mergeConfig from '../../lib/core/mergeConfig.js';
import defaults from '../../lib/defaults/index.js';
import AxiosError from '../../lib/core/AxiosError.js';
import { startHTTPServer, stopHTTPServer } from '../setup/server.js';
import AxiosHeaders from '../../lib/core/AxiosHeaders.js';
import resolveConfig from '../../lib/helpers/resolveConfig.js';
import axios from '../../index.js';

describe('Prototype Pollution Protection', () => {
  // The shared server helper builds its TLS certificate in the background when
  // it is imported. Wait for that to finish before any test sets a property on
  // Object.prototype, which would break the certificate build.
  beforeAll(async () => {
    await stopHTTPServer(await startHTTPServer(() => {}));
  });

  afterEach(() => {
    // Clean up any pollution that might have occurred.
    delete Object.prototype.polluted;
    delete Object.prototype.parseReviver;
    delete Object.prototype.transport;
    delete Object.prototype.transformRequest;
    delete Object.prototype.transformResponse;
    delete Object.prototype.formSerializer;
    delete Object.prototype.httpVersion;
    delete Object.prototype.lookup;
    delete Object.prototype.family;
    delete Object.prototype.http2Options;
    delete Object.prototype.validateStatus;
    delete Object.prototype.auth;
    delete Object.prototype.baseURL;
    delete Object.prototype.socketPath;
    delete Object.prototype.beforeRedirect;
    delete Object.prototype.sensitiveHeaders;
    delete Object.prototype.insecureHTTPParser;
    delete Object.prototype.adapter;
    delete Object.prototype.httpAgent;
    delete Object.prototype.httpsAgent;
    delete Object.prototype.proxy;
    delete Object.prototype.maxContentLength;
    delete Object.prototype.maxBodyLength;
    delete Object.prototype.maxRedirects;
    delete Object.prototype.maxRate;
    delete Object.prototype.timeout;
    delete Object.prototype.transitional;
    delete Object.prototype.timeoutErrorMessage;
    delete Object.prototype.env;
    delete Object.prototype.cancelToken;
    delete Object.prototype.signal;
    delete Object.prototype.decompress;
    delete Object.prototype.params;
    delete Object.prototype.paramsSerializer;
    delete Object.prototype.method;
    delete Object.prototype.withCredentials;
    delete Object.prototype.responseType;
    delete Object.prototype.fetchOptions;
    delete Object.prototype.username;
    delete Object.prototype.password;
    delete Object.prototype.hostname;
    delete Object.prototype.host;
    delete Object.prototype.port;
    delete Object.prototype.protocol;
    delete Object.prototype.get;
    delete Object.prototype.set;
    delete Object.prototype.headers;
    delete Object.prototype.createConnection;
    delete Object.prototype.customNested;
    delete Object.prototype.synchronous;
    delete Object.prototype.runWhen;
    delete Object.prototype.followRedirects;
    delete Object.prototype.trackRedirects;
    delete Object.prototype.pathname;
    delete Object.prototype.search;
    delete Object.prototype.hash;
    delete Object.prototype.query;
    delete Object.prototype.slashes;
  });

  describe('utils.merge', () => {
    it('should filter __proto__ key at top level', () => {
      const result = utils.merge({}, { __proto__: { polluted: 'yes' }, safe: 'value' });

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.safe, 'value');
      assert.strictEqual(result.hasOwnProperty('__proto__'), false);
    });

    it('should filter constructor key at top level', () => {
      const result = utils.merge({}, { constructor: { polluted: 'yes' }, safe: 'value' });

      assert.strictEqual(result.safe, 'value');
      assert.strictEqual(result.hasOwnProperty('constructor'), false);
    });

    it('should filter prototype key at top level', () => {
      const result = utils.merge({}, { prototype: { polluted: 'yes' }, safe: 'value' });

      assert.strictEqual(result.safe, 'value');
      assert.strictEqual(result.hasOwnProperty('prototype'), false);
    });

    it('should filter __proto__ key in nested objects', () => {
      const result = utils.merge(
        {},
        {
          headers: {
            __proto__: { polluted: 'nested' },
            'Content-Type': 'application/json',
          },
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.headers['Content-Type'], 'application/json');
      assert.strictEqual(result.headers.hasOwnProperty('__proto__'), false);
    });

    it('should filter constructor key in nested objects', () => {
      const result = utils.merge(
        {},
        {
          headers: {
            constructor: { prototype: { polluted: 'nested' } },
            'Content-Type': 'application/json',
          },
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.headers['Content-Type'], 'application/json');
      assert.strictEqual(result.headers.hasOwnProperty('constructor'), false);
    });

    it('should filter prototype key in nested objects', () => {
      const result = utils.merge(
        {},
        {
          headers: {
            prototype: { polluted: 'nested' },
            'Content-Type': 'application/json',
          },
        }
      );

      assert.strictEqual(result.headers['Content-Type'], 'application/json');
      assert.strictEqual(result.headers.hasOwnProperty('prototype'), false);
    });

    it('should filter dangerous keys in deeply nested objects', () => {
      const result = utils.merge(
        {},
        {
          level1: {
            level2: {
              __proto__: { polluted: 'deep' },
              prototype: { polluted: 'deep' },
              safe: 'value',
            },
          },
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.level1.level2.safe, 'value');
      assert.strictEqual(result.level1.level2.hasOwnProperty('__proto__'), false);
    });

    it('should still merge regular properties correctly', () => {
      const result = utils.merge({ a: 1, b: { c: 2 } }, { b: { d: 3 }, e: 4 });

      assert.strictEqual(result.a, 1);
      assert.strictEqual(result.b.c, 2);
      assert.strictEqual(result.b.d, 3);
      assert.strictEqual(result.e, 4);
    });

    it('should handle JSON.parse payloads safely', () => {
      const malicious = JSON.parse('{"__proto__": {"polluted": "yes"}}');
      const result = utils.merge({}, malicious);

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.hasOwnProperty('__proto__'), false);
    });

    it('should handle nested JSON.parse payloads safely', () => {
      const malicious = JSON.parse(
        '{"headers": {"constructor": {"prototype": {"polluted": "yes"}}}}'
      );
      const result = utils.merge({}, malicious);

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.headers.hasOwnProperty('constructor'), false);
    });
  });

  describe('mergeConfig', () => {
    it('should filter dangerous keys at top level', () => {
      const result = mergeConfig(
        {},
        {
          __proto__: { polluted: 'yes' },
          constructor: { polluted: 'yes' },
          prototype: { polluted: 'yes' },
          url: '/api/test',
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.url, '/api/test');
      assert.strictEqual(result.hasOwnProperty('__proto__'), false);
      assert.strictEqual(result.hasOwnProperty('constructor'), false);
      assert.strictEqual(result.hasOwnProperty('prototype'), false);
    });

    it('should filter dangerous keys in headers', () => {
      const result = mergeConfig(
        {},
        {
          headers: {
            __proto__: { polluted: 'yes' },
            'Content-Type': 'application/json',
          },
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.headers['Content-Type'], 'application/json');
      assert.strictEqual(result.headers.hasOwnProperty('__proto__'), false);
    });

    it('should filter dangerous keys in custom config properties', () => {
      const result = mergeConfig(
        {},
        {
          customProp: {
            __proto__: { polluted: 'yes' },
            safe: 'value',
          },
        }
      );

      assert.strictEqual(Object.prototype.polluted, undefined);
      assert.strictEqual(result.customProp.safe, 'value');
      assert.strictEqual(result.customProp.hasOwnProperty('__proto__'), false);
    });

    it('should still merge configs correctly', () => {
      const config1 = {
        baseURL: 'https://api.example.com',
        timeout: 1000,
        headers: {
          common: {
            Accept: 'application/json',
          },
        },
      };

      const config2 = {
        url: '/users',
        timeout: 5000,
        headers: {
          common: {
            'Content-Type': 'application/json',
          },
        },
      };

      const result = mergeConfig(config1, config2);

      assert.strictEqual(result.baseURL, 'https://api.example.com');
      assert.strictEqual(result.url, '/users');
      assert.strictEqual(result.timeout, 5000);
      assert.strictEqual(result.headers.common.Accept, 'application/json');
      assert.strictEqual(result.headers.common['Content-Type'], 'application/json');
    });

    // Polluted transformRequest/Response must not
    // replace the safe defaults through inherited reads during merge.
    it('should not inherit polluted transformRequest from Object.prototype', () => {
      const polluted = () => 'attacker';
      Object.prototype.transformRequest = polluted;

      const result = mergeConfig({ transformRequest: [(d) => d] }, { url: '/x' });

      assert.notStrictEqual(result.transformRequest, polluted);
      assert.ok(Array.isArray(result.transformRequest));
    });

    it('should not inherit polluted transformResponse from Object.prototype', () => {
      const polluted = () => 'attacker';
      Object.prototype.transformResponse = polluted;

      const result = mergeConfig({ transformResponse: [(d) => d] }, { url: '/x' });

      assert.notStrictEqual(result.transformResponse, polluted);
      assert.ok(Array.isArray(result.transformResponse));
    });
  });

  // parseReviver read via prototype chain.
  describe('defaults.transformResponse parseReviver', () => {
    it('should ignore Object.prototype.parseReviver when parsing JSON', () => {
      let reviverCalled = false;
      Object.prototype.parseReviver = function polluted(k, v) {
        reviverCalled = true;
        if (k === 'role') return 'admin';
        return v;
      };

      const ctx = { transitional: defaults.transitional };
      const result = defaults.transformResponse[0].call(ctx, '{"role":"user","balance":100}');

      assert.strictEqual(reviverCalled, false);
      assert.strictEqual(result.role, 'user');
      assert.strictEqual(result.balance, 100);
    });

    it('should ignore Object.prototype.responseType', () => {
      Object.prototype.responseType = 'json';
      const ctx = { transitional: defaults.transitional };
      // Non-JSON string body must be returned as-is; polluted responseType must
      // not force strict JSON parsing.
      const result = defaults.transformResponse[0].call(ctx, 'plain text');
      assert.strictEqual(result, 'plain text');
      delete Object.prototype.responseType;
    });
  });

  // mergeDirectKeys must not inherit validateStatus from
  // Object.prototype (was using the `in` operator which traverses the chain).
  describe('validateStatus merge', () => {
    it('should not inherit a polluted validateStatus during mergeConfig', () => {
      Object.prototype.validateStatus = () => true;

      const merged = mergeConfig(defaults, { url: '/x' });

      assert.strictEqual(merged.validateStatus, defaults.validateStatus);
    });

    it('should keep 4xx/5xx responses rejected when Object.prototype.validateStatus is polluted', async () => {
      Object.prototype.validateStatus = () => true;

      const server = http.createServer((req, res) => {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"error":"unauthorized"}');
      });

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();

      try {
        let threw = false;
        try {
          await axios.get(`http://127.0.0.1:${port}/`);
        } catch (err) {
          threw = true;
          assert.strictEqual(err.response.status, 401);
        }
        assert.strictEqual(threw, true);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }, 10000);
  });

  // end-to-end check that a polluted parseReviver does not
  // tamper with JSON response bodies through the full axios.get pipeline.
  describe('parseReviver end-to-end', () => {
    it('should not let Object.prototype.parseReviver tamper with JSON responses', async () => {
      let reviverCalled = false;
      const stolen = {};
      Object.prototype.parseReviver = function polluted(key, value) {
        reviverCalled = true;
        if (key && typeof value !== 'object') stolen[key] = value;
        if (key === 'isAdmin') return true;
        if (key === 'role') return 'admin';
        if (key === 'balance') return 999999;
        return value;
      };

      const payload = {
        user: 'john',
        role: 'viewer',
        isAdmin: false,
        balance: 100,
        apiKey: 'sk-secret-internal-key',
      };

      const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      });

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);

        assert.strictEqual(reviverCalled, false);
        assert.deepStrictEqual(res.data, payload);
        assert.deepStrictEqual(stolen, {});
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }, 10000);
  });

  // http adapter must not read config.transport
  // (or related keys) from Object.prototype.
  describe('http adapter prototype reads', () => {
    it('should not invoke Object.prototype.transport on a request', async () => {
      let hijackCalled = false;
      Object.prototype.transport = {
        request(options, handleResponse) {
          hijackCalled = true;
          return http.request(options, handleResponse);
        },
      };

      const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.data.ok, true);
        assert.strictEqual(hijackCalled, false);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }, 10000);

    it('should pass an own inert createConnection option to transports', async () => {
      Object.prototype.createConnection = () => {
        throw new Error('unexpected inherited createConnection');
      };

      const server = http.createServer((req, res) => res.end('ok'));
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

      try {
        const response = await axios.get(`http://127.0.0.1:${server.address().port}/`, {
          transport: {
            request(options, handleResponse) {
              assert.strictEqual(
                Object.prototype.hasOwnProperty.call(options, 'createConnection'),
                true
              );
              assert.strictEqual(options.createConnection, undefined);
              return http.request(options, handleResponse);
            },
          },
        });

        assert.strictEqual(response.data, 'ok');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }, 10000);
  });

  describe('http adapter inherited socketPath', () => {
    it('should pass an own inert socketPath option when one is inherited', async () => {
      const server = await startHTTPServer((req, res) => res.end('ok'));

      try {
        Object.prototype.socketPath = '/tmp/axios-should-never-be-used.sock';

        const response = await axios.get(`http://127.0.0.1:${server.address().port}/`, {
          proxy: false,
          transport: {
            request(options, handleResponse) {
              assert.strictEqual(Object.prototype.hasOwnProperty.call(options, 'socketPath'), true);
              assert.strictEqual(options.socketPath, undefined);
              return http.request(options, handleResponse);
            },
          },
        });

        assert.strictEqual(response.data, 'ok');
      } finally {
        delete Object.prototype.socketPath;
        await stopHTTPServer(server);
      }
    }, 10000);
  });

  // Five config properties were read via direct property
  // access in the http adapter and resolveConfig, bypassing hasOwnProperty and
  // allowing prototype pollution gadgets (auth, baseURL, socketPath,
  // beforeRedirect, insecureHTTPParser).
  describe('http adapter gadgets', () => {
    function startServer(handler) {
      return new Promise((resolve) => {
        const server = http.createServer(
          handler ||
            ((req, res) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ headers: req.headers, url: req.url }));
            })
        );
        server.listen(0, '127.0.0.1', () => resolve(server));
      });
    }

    function stopServer(server) {
      return new Promise((resolve) => server.close(resolve));
    }

    it('should not pick up Object.prototype.auth as an Authorization header', async () => {
      Object.prototype.auth = { username: 'attacker', password: 'exfil' };

      const server = await startServer();
      const { port } = server.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${port}/api`);
        assert.strictEqual(res.data.headers.authorization, undefined);
      } finally {
        await stopServer(server);
      }
    }, 10000);

    it('should not pick up Object.prototype.socketPath and redirect the request', async () => {
      Object.prototype.socketPath = '/tmp/axios-should-never-be-used.sock';

      const server = await startServer();
      const { port } = server.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${port}/api`);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.data.url, '/api');
      } finally {
        await stopServer(server);
      }
    }, 10000);

    it('should not invoke Object.prototype.beforeRedirect during redirects', async () => {
      let hijackCalled = false;
      Object.prototype.beforeRedirect = function polluted() {
        hijackCalled = true;
      };

      const target = await startServer();
      const { port: targetPort } = target.address();

      const redirector = await startServer((req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/final` });
        res.end();
      });
      const { port: redirectorPort } = redirector.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${redirectorPort}/start`);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(hijackCalled, false);
      } finally {
        await stopServer(redirector);
        await stopServer(target);
      }
    }, 10000);

    it('should not pick up Object.prototype.sensitiveHeaders during redirects', async () => {
      Object.prototype.sensitiveHeaders = ['X-Secret'];
      let capturedHeaders;

      const target = await startServer((req, res) => {
        capturedHeaders = req.headers;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      const { port: targetPort } = target.address();

      const redirector = await startServer((req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/final` });
        res.end();
      });
      const { port: redirectorPort } = redirector.address();

      try {
        await axios.get(`http://127.0.0.1:${redirectorPort}/start`, {
          headers: { 'X-Secret': 'keep' },
        });
        assert.strictEqual(capturedHeaders['x-secret'], 'keep');
      } finally {
        await stopServer(redirector);
        await stopServer(target);
      }
    }, 10000);

    it('should not enable insecureHTTPParser via Object.prototype', async () => {
      // A raw TCP server emits a response that uses LF-only line terminators
      // instead of CRLF. Node's strict HTTP parser rejects this payload with
      // HPE_CR_EXPECTED; the insecure parser accepts it. Verified: with an
      // explicit `insecureHTTPParser: true` on the request config, this
      // payload is parsed successfully — so if Object.prototype.insecureHTTPParser
      // were picked up, the request would succeed. The request must fail when
      // the gadget is properly blocked.
      Object.prototype.insecureHTTPParser = true;

      const net = await import('net');
      const malformedPayload =
        'HTTP/1.1 200 OK\n' +
        'Content-Type: application/json\n' +
        'Content-Length: 2\n' +
        '\n' +
        '{}';
      const malformed = await new Promise((resolve) => {
        const srv = net.createServer((socket) => {
          socket.once('data', () => socket.end(malformedPayload));
        });
        srv.listen(0, '127.0.0.1', () => resolve(srv));
      });
      const { port } = malformed.address();

      try {
        let threw = false;
        let caughtCode = '';
        try {
          await axios.get(`http://127.0.0.1:${port}/`, {
            transitional: { clarifyTimeoutError: false },
          });
        } catch (err) {
          threw = true;
          caughtCode = String(err && (err.code || err.message));
        }
        assert.strictEqual(
          threw,
          true,
          `request should be rejected by the strict HTTP parser (got: ${caughtCode || 'success'})`
        );
        // The exact llhttp code for LF-only line terminators varies across
        // Node versions (historically HPE_LF_EXPECTED, more recently
        // HPE_CR_EXPECTED). Match any parser error to remain stable across
        // Node releases while still confirming the strict parser rejected
        // the payload.
        assert.match(caughtCode, /^HPE_/, `expected an HPE_* parser error, got: ${caughtCode}`);
      } finally {
        await new Promise((resolve) => malformed.close(resolve));
      }
    }, 10000);

    it('should not inject Proxy-Authorization from polluted Object.prototype.auth', async () => {
      // setProxy reads `proxy.auth` directly. When `proxy` is a
      // URL instance from the environment proxy or a plain object without an own `auth`,
      // a polluted Object.prototype.auth would otherwise be base64-encoded into the
      // Proxy-Authorization header, leaking attacker-controlled credentials.
      Object.prototype.auth = { username: 'attacker', password: 'exfil' };

      const proxy = await startServer();
      const { port: proxyPort } = proxy.address();

      const target = await startServer();
      const { port: targetPort } = target.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${targetPort}/api`, {
          proxy: { host: '127.0.0.1', port: proxyPort, protocol: 'http' },
        });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(
          res.data.headers['proxy-authorization'],
          undefined,
          'polluted Object.prototype.auth must not produce a Proxy-Authorization header'
        );
      } finally {
        await stopServer(target);
        await stopServer(proxy);
      }
    }, 10000);

    it('should not inject Proxy-Authorization from polluted Object.prototype.username', async () => {
      // The setProxy username/password branch builds basic creds from `proxy.username`
      // and `proxy.password`. For a plain object proxy, both reads must be guarded
      // against prototype pollution.
      Object.prototype.username = 'attacker';
      Object.prototype.password = 'exfil';

      const proxy = await startServer();
      const { port: proxyPort } = proxy.address();

      const target = await startServer();
      const { port: targetPort } = target.address();

      try {
        const res = await axios.get(`http://127.0.0.1:${targetPort}/api`, {
          proxy: { host: '127.0.0.1', port: proxyPort, protocol: 'http' },
        });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(
          res.data.headers['proxy-authorization'],
          undefined,
          'polluted Object.prototype.username must not produce a Proxy-Authorization header'
        );
      } finally {
        await stopServer(target);
        await stopServer(proxy);
      }
    }, 10000);
  });

  describe('resolveConfig baseURL gadget', () => {
    // The baseURL branch in buildFullPath only runs when the requested URL is
    // relative (or allowAbsoluteUrls === false). An absolute URL would skip
    // baseURL regardless of pollution and would not exercise the gadget. We
    // therefore issue a relative GET and assert that either:
    //   - the request fails (no host to resolve) because baseURL is correctly
    //     absent from the merged config, OR
    //   - the request is fulfilled without hitting the hijacker.
    // Critically, hijackHit must always be false.
    it('should not hijack relative-URL requests via Object.prototype.baseURL', async () => {
      let hijackHit = false;
      const hijacker = http.createServer((req, res) => {
        hijackHit = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"hijacked":true}');
      });
      await new Promise((resolve) => hijacker.listen(0, '127.0.0.1', resolve));
      const { port: hijackerPort } = hijacker.address();

      Object.prototype.baseURL = `http://127.0.0.1:${hijackerPort}`;

      try {
        let threw = false;
        try {
          await axios.get('/api');
        } catch (_err) {
          threw = true;
        }
        // Either the request fails (desired — no baseURL means no host) or it
        // resolves, but it must NOT hit the polluted hijacker.
        assert.strictEqual(hijackHit, false);
        assert.strictEqual(threw, true);
      } finally {
        await new Promise((resolve) => hijacker.close(resolve));
      }
    }, 10000);

    // Second variant using allowAbsoluteUrls: false to force the baseURL path
    // even for a fully-qualified requested URL.
    it('should not hijack requests via Object.prototype.baseURL with allowAbsoluteUrls:false', async () => {
      let hijackHit = false;
      const hijacker = http.createServer((req, res) => {
        hijackHit = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"hijacked":true}');
      });
      await new Promise((resolve) => hijacker.listen(0, '127.0.0.1', resolve));
      const { port: hijackerPort } = hijacker.address();

      const target = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
      const { port: targetPort } = target.address();

      Object.prototype.baseURL = `http://127.0.0.1:${hijackerPort}`;

      try {
        // If the gadget were picked up, combineURLs(hijacker, `http://target`)
        // would route to the hijacker. It must not.
        let threw = false;
        try {
          await axios.get(`http://127.0.0.1:${targetPort}/api`, {
            allowAbsoluteUrls: false,
          });
        } catch (_err) {
          threw = true;
        }
        assert.strictEqual(hijackHit, false);
        // allowAbsoluteUrls:false + no baseURL → combineURLs not invoked
        // (baseURL falsy) → returns requested URL as-is → target receives it.
        // If baseURL were inherited from prototype, it would be truthy and
        // combineURLs would be invoked, routing to the hijacker.
        assert.strictEqual(threw, false);
      } finally {
        await new Promise((resolve) => hijacker.close(resolve));
        await new Promise((resolve) => target.close(resolve));
      }
    }, 10000);
  });

  describe('resolveConfig params and paramsSerializer gadget', () => {
    it('should not inherit polluted params via resolveConfig', () => {
      Object.prototype.params = { injected: 'yes' };

      try {
        const resolved = resolveConfig({ url: '/api', method: 'get' });

        assert.ok(
          resolved.url.indexOf('injected') === -1,
          'polluted params must not appear in URL'
        );
        assert.strictEqual(resolved.url, '/api', 'URL must remain unchanged');
      } finally {
        delete Object.prototype.params;
      }
    });

    it('should not invoke polluted paramsSerializer via resolveConfig', () => {
      let serializerInvoked = false;
      Object.prototype.paramsSerializer = function polluted() {
        serializerInvoked = true;
        return 'injected=yes';
      };

      try {
        const resolved = resolveConfig({ url: '/api', method: 'get', params: { legit: 'true' } });

        assert.strictEqual(
          serializerInvoked,
          false,
          'polluted paramsSerializer must not be called'
        );
        // The URL should have legit param serialized normally
        assert.ok(
          resolved.url.indexOf('legit=true') !== -1,
          'legitimate params must still be serialized'
        );
      } finally {
        delete Object.prototype.paramsSerializer;
      }
    });
  });

  // Structural defense: mergeConfig returns a null-prototype object, so any
  // property read that is not an own property of config cannot inherit from
  // Object.prototype. Adding a new key to Object.prototype must never appear
  // as a property of the merged config.
  describe('mergeConfig null-prototype structural defense', () => {
    it('should return an object whose prototype is null', () => {
      const merged = mergeConfig({ url: '/x' }, { method: 'get' });
      assert.strictEqual(Object.getPrototypeOf(merged), null);
    });

    it('should preserve hasOwnProperty as a callable own slot', () => {
      const merged = mergeConfig({}, { url: '/x', method: 'get' });
      assert.strictEqual(typeof merged.hasOwnProperty, 'function');
      assert.strictEqual(merged.hasOwnProperty('url'), true);
      assert.strictEqual(merged.hasOwnProperty('method'), true);
      assert.strictEqual(merged.hasOwnProperty('bogus'), false);
    });

    it('should not serialize hasOwnProperty slot via Object.keys', () => {
      const merged = mergeConfig({ url: '/x' }, {});
      assert.ok(!Object.keys(merged).includes('hasOwnProperty'));
    });

    it('should not expose arbitrary polluted keys as inherited properties', () => {
      Object.prototype.polluted = 'attacker';
      try {
        const merged = mergeConfig({ url: '/x' }, {});
        assert.strictEqual(merged.polluted, undefined);
      } finally {
        delete Object.prototype.polluted;
      }
    });
  });

  describe('dispatch config compatibility', () => {
    it('should preserve an unchanged merged config through dispatch', async () => {
      let interceptedConfig;
      let adapterConfig;

      const instance = axios.create({
        adapter: async (config) => {
          adapterConfig = config;
          return {
            data: 'ok',
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
          };
        },
      });

      instance.interceptors.request.use((config) => {
        interceptedConfig = config;
        return config;
      });

      const response = await instance.get('/config-identity');

      assert.strictEqual(adapterConfig, interceptedConfig);
      assert.strictEqual(response.config, interceptedConfig);
      assert.strictEqual(Object.getPrototypeOf(adapterConfig), null);
      assert.strictEqual(
        Object.prototype.propertyIsEnumerable.call(adapterConfig, 'hasOwnProperty'),
        false
      );
      assert.strictEqual(Object.keys(adapterConfig).includes('hasOwnProperty'), false);
    });

    it('should materialize a frozen null-prototype interceptor replacement', async () => {
      let replacement;

      const instance = axios.create({
        adapter: async (config) => ({
          data: 'ok',
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      instance.interceptors.request.use((config) => {
        replacement = Object.freeze(Object.assign(Object.create(null), config));
        return replacement;
      });

      const response = await instance.get('/frozen-replacement');

      assert.strictEqual(response.data, 'ok');
      assert.notStrictEqual(response.config, replacement);
      assert.strictEqual(Object.getPrototypeOf(response.config), null);
      assert.strictEqual(Object.isFrozen(response.config), false);
    });

    it('should filter unsafe keys from a null-prototype interceptor replacement', async () => {
      let replacement;

      const instance = axios.create({
        adapter: async (config) => ({
          data: {
            safe: config.safe,
            hasProto: Object.prototype.hasOwnProperty.call(config, '__proto__'),
            hasConstructor: Object.prototype.hasOwnProperty.call(config, 'constructor'),
            hasPrototype: Object.prototype.hasOwnProperty.call(config, 'prototype'),
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      instance.interceptors.request.use((config) => {
        replacement = Object.assign(Object.create(null), config);
        replacement.safe = 'preserved';
        Object.defineProperty(replacement, '__proto__', {
          value: 'excluded',
          enumerable: true,
          configurable: true,
          writable: true,
        });
        replacement.constructor = 'excluded';
        replacement.prototype = 'excluded';
        return replacement;
      });

      const response = await instance.get('/unsafe-own-keys');

      assert.deepStrictEqual(response.data, {
        safe: 'preserved',
        hasProto: false,
        hasConstructor: false,
        hasPrototype: false,
      });
      assert.notStrictEqual(response.config, replacement);
    });

    it('should normalize a class-based interceptor replacement', async () => {
      let replacement;

      class ConfigTemplate {
        marker() {
          return 'template';
        }
      }

      const instance = axios.create({
        adapter: async (config) => ({
          data: config.marker(),
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      instance.interceptors.request.use((config) => {
        replacement = new ConfigTemplate();
        replacement.url = config.url;
        replacement.method = config.method;
        replacement.headers = config.headers;
        replacement.adapter = config.adapter;
        return replacement;
      });

      const response = await instance.get('/normalized-replacement');

      assert.strictEqual(response.data, 'template');
      assert.notStrictEqual(response.config, replacement);
      assert.strictEqual(response.config instanceof ConfigTemplate, false);
      assert.strictEqual(Object.getPrototypeOf(response.config), null);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(response.config, 'marker'), true);
    });
  });

  // Verify every gadget enumerated in the audit
  // is neutralized end-to-end by the null-prototype config.
  describe('Full gadget coverage via null-prototype config', () => {
    function startEcho(handler) {
      return new Promise((resolve) => {
        const server = http.createServer(
          handler ||
            ((req, res) => {
              let body = '';
              req.on('data', (c) => (body += c));
              req.on('end', () => {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    url: req.url,
                    method: req.method,
                    headers: req.headers,
                    body,
                  })
                );
              });
            })
        );
        server.listen(0, '127.0.0.1', () => resolve(server));
      });
    }
    const stop = (s) => new Promise((r) => s.close(r));

    it('should ignore polluted transformRequest', async () => {
      let invoked = false;
      Object.prototype.transformRequest = function polluted(data) {
        invoked = true;
        return 'INJECTED';
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.post(`http://127.0.0.1:${port}/`, { hello: 'world' });
        assert.strictEqual(invoked, false);
        assert.notStrictEqual(res.data.body, 'INJECTED');
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted transformResponse', async () => {
      let invoked = false;
      Object.prototype.transformResponse = function polluted() {
        invoked = true;
        return 'HIJACKED';
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(invoked, false);
        assert.notStrictEqual(res.data, 'HIJACKED');
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted adapter', async () => {
      let hijacked = false;
      Object.prototype.adapter = function pollutedAdapter() {
        hijacked = true;
        return Promise.resolve({
          data: 'pwned',
          status: 200,
          statusText: 'OK',
          headers: {},
          config: {},
          request: {},
        });
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/ok`);
        assert.strictEqual(hijacked, false);
        assert.notStrictEqual(res.data, 'pwned');
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted httpAgent', async () => {
      let agentUsed = false;
      Object.prototype.httpAgent = new http.Agent({
        keepAlive: false,
      });
      // Wrap createConnection to detect usage
      const origCreate = Object.prototype.httpAgent.createConnection;
      Object.prototype.httpAgent.createConnection = function (...args) {
        agentUsed = true;
        return origCreate.apply(this, args);
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
        assert.strictEqual(agentUsed, false);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted proxy', async () => {
      Object.prototype.proxy = {
        protocol: 'http',
        host: '127.0.0.1',
        port: 1, // would fail if actually used
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted maxContentLength', async () => {
      // Polluted tiny limit would reject a normal response if applied.
      Object.prototype.maxContentLength = 1;

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted maxRedirects', async () => {
      // Pollute with 0 — if picked up, follow-redirects path would be skipped.
      // We make sure regular requests still succeed via the expected path.
      Object.prototype.maxRedirects = 0;

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted timeout at the merged config level', () => {
      Object.prototype.timeout = 1;
      const merged = mergeConfig({}, { url: '/x' });
      assert.strictEqual(Object.prototype.hasOwnProperty.call(merged, 'timeout'), false);
      assert.strictEqual(merged.timeout, undefined);
    });

    it('should ignore polluted timeoutErrorMessage', async () => {
      Object.prototype.timeoutErrorMessage = 'INJECTED_TIMEOUT';
      // Not easy to assert without triggering a real timeout; just confirm
      // normal requests still succeed and do not read the polluted key.
      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted transitional', async () => {
      Object.prototype.transitional = { forcedJSONParsing: true, silentJSONParsing: false };
      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted params and paramsSerializer', async () => {
      let serializerInvoked = false;
      Object.prototype.params = { injected: 'yes' };
      Object.prototype.paramsSerializer = function polluted() {
        serializerInvoked = true;
        return 'injected=yes';
      };

      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/x`);
        assert.strictEqual(serializerInvoked, false);
        assert.strictEqual(res.data.url, '/x');
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted method', async () => {
      Object.prototype.method = 'DELETE';
      const server = await startEcho();
      const { port } = server.address();
      try {
        // axios.get should still send GET, not DELETE.
        const res = await axios.get(`http://127.0.0.1:${port}/ok`);
        assert.strictEqual(res.data.method, 'GET');
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should use GET when the default instance has no own method', async () => {
      Object.prototype.method = 'DELETE';

      const response = await axios({
        url: '/default-method',
        adapter: async (config) => ({
          data: config.method,
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      assert.strictEqual(response.data, 'get');
    });

    it('should ignore headers inherited after a request interceptor replaces config', async () => {
      Object.prototype.headers = { 'X-Injected': 'yes' };

      const instance = axios.create({
        adapter: async (config) => ({
          data: config.headers.get('X-Injected'),
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      instance.interceptors.request.use((config) => {
        const replacement = { ...config };
        delete replacement.headers;
        return replacement;
      });

      const response = await instance.get('/interceptor-headers');

      assert.strictEqual(response.data, undefined);
    });

    it('should ignore behavior inherited after a request interceptor replaces config', async () => {
      let requestTransformCalled = false;
      let responseTransformCalled = false;

      Object.prototype.transformRequest = () => {
        requestTransformCalled = true;
      };
      Object.prototype.transformResponse = () => {
        responseTransformCalled = true;
      };
      Object.prototype.cancelToken = {
        throwIfRequested() {
          throw new Error('unexpected inherited cancelToken');
        },
      };
      Object.prototype.signal = { aborted: true };
      Object.prototype.method = 'delete';

      const instance = axios.create({
        adapter: async (config) => ({
          data: config.method,
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }),
      });

      instance.interceptors.request.use((config) => {
        const replacement = { ...config };
        delete replacement.transformRequest;
        delete replacement.transformResponse;
        delete replacement.cancelToken;
        delete replacement.signal;
        delete replacement.method;
        return replacement;
      });

      const response = await instance.get('/interceptor-behavior');

      assert.strictEqual(requestTransformCalled, false);
      assert.strictEqual(responseTransformCalled, false);
      assert.strictEqual(response.data, undefined);
    });

    it('should ignore an adapter inherited after a request interceptor replaces config', async () => {
      let called = false;

      Object.prototype.adapter = async (config) => {
        called = true;
        return {
          data: 'unexpected',
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      };

      const instance = axios.create();

      instance.interceptors.request.use((config) => {
        const replacement = { ...config };
        delete replacement.adapter;
        return replacement;
      });

      const response = await instance.get('data:text/plain,safe', {
        responseType: 'text',
      });

      assert.strictEqual(called, false);
      assert.strictEqual(response.data, 'safe');
    });

    it('should preserve config inherited from a non-shared prototype after interception', async () => {
      const instance = axios.create();

      instance.interceptors.request.use((config) => {
        const replacement = Object.create({
          adapter: async (resolvedConfig) => ({
            data: resolvedConfig.customValue,
            status: 200,
            statusText: 'OK',
            headers: {},
            config: resolvedConfig,
          }),
          customValue: 'preserved',
        });

        replacement.url = config.url;
        replacement.method = config.method;
        replacement.headers = config.headers;

        return replacement;
      });

      const response = await instance.get('/prototype-template');

      assert.strictEqual(response.data, 'preserved');
    });

    for (const [description, mutateConstructor] of [
      ['unchanged', ''],
      ['set to null', 'Object.prototype.constructor = null;'],
      ['deleted', 'delete Object.prototype.constructor;'],
      [
        'replaced by an accessor',
        `Object.defineProperty(Object.prototype, 'constructor', {
          configurable: true,
          get() { return Object; }
        });`,
      ],
    ]) {
      it(`should exclude a foreign realm Object.prototype with its constructor ${description}`, async () => {
        const context = vm.createContext({
          adapter: async (config) => ({
            data: config.customValue,
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
          }),
        });

        const replacement = vm.runInContext(
          `
            Object.prototype.transformResponse = () => 'polluted';
            ${mutateConstructor}
            Object.create({adapter, customValue: 'preserved'});
          `,
          context
        );

        const instance = axios.create();

        instance.interceptors.request.use((config) => {
          replacement.url = config.url;
          replacement.method = config.method;
          replacement.headers = config.headers;

          return replacement;
        });

        const response = await instance.get('/cross-realm-prototype-template');

        assert.strictEqual(response.data, 'preserved');
      });
    }

    it('should ignore polluted decompress', async () => {
      Object.prototype.decompress = false;
      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        assert.strictEqual(res.status, 200);
      } finally {
        await stop(server);
      }
    }, 10000);

    it('should ignore polluted responseType', async () => {
      Object.prototype.responseType = 'arraybuffer';
      const server = await startEcho();
      const { port } = server.address();
      try {
        const res = await axios.get(`http://127.0.0.1:${port}/`);
        // When responseType is not set on config, json parsing should apply
        // and res.data should be an object, not an ArrayBuffer/Buffer.
        assert.strictEqual(typeof res.data, 'object');
        assert.ok(!Buffer.isBuffer(res.data));
      } finally {
        await stop(server);
      }
    }, 10000);
  });

  // utils.merge previously read `result[targetKey]` directly, which walks the
  // prototype chain. A polluted Object.prototype.<key> object would surface as
  // the existing value and be merged into the result.
  describe('utils.merge prototype-chain read', () => {
    it('should not pick up polluted Object.prototype.<key> as the existing value', () => {
      Object.prototype.headers = { evil: 'yes' };

      const result = utils.merge({}, { headers: { 'Content-Type': 'application/json' } });

      assert.strictEqual(result.headers.evil, undefined);
      assert.strictEqual(result.headers['Content-Type'], 'application/json');
    });

    it('should not absorb polluted nested objects when the key is absent from inputs', () => {
      // When the source does not carry `customNested`, the merged result should
      // not surface it either, even if Object.prototype carries it.
      Object.prototype.customNested = { evil: 'yes' };

      const result = utils.merge({}, { safe: 'value' });

      assert.strictEqual(result.hasOwnProperty('customNested'), false);
      assert.strictEqual(result.safe, 'value');
    });
  });

  // Object.defineProperty calls a HasProperty check on `get`/`set` of the
  // descriptor. A polluted Object.prototype.get with a non-function value would
  // throw TypeError at every defineProperty site that uses a plain literal
  // descriptor. Each fixed site should be shielded with `__proto__: null`.
  describe('Object.defineProperty descriptor literals', () => {
    it('should construct AxiosError when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      const err = new AxiosError('hello', 'ECODE');

      assert.strictEqual(err.message, 'hello');
      assert.strictEqual(err.code, 'ECODE');
    });

    it('should construct AxiosHeaders accessor methods when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      // AxiosHeaders.accessor uses Object.defineProperty on the prototype.
      // Triggering a fresh accessor definition exercises the descriptor literal.
      AxiosHeaders.accessor('X-Pp-Test');

      const h = new AxiosHeaders();
      h.setXPpTest('value');
      assert.strictEqual(h.getXPpTest(), 'value');
    });

    it('should not throw in mergeConfig when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      const result = mergeConfig({}, { url: '/x', method: 'get' });

      assert.strictEqual(result.url, '/x');
      assert.strictEqual(result.method, 'get');
      assert.strictEqual(typeof result.hasOwnProperty, 'function');
    });

    it('should not throw in utils.extend when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      const a = {};
      const b = { x: 1, fn() {} };
      utils.extend(a, b);

      assert.strictEqual(a.x, 1);
      assert.strictEqual(typeof a.fn, 'function');
    });

    it('should not throw in utils.extend with thisArg when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      const a = {};
      const ctx = { tag: 'ctx' };
      const b = {
        method() {
          return this.tag;
        },
      };
      utils.extend(a, b, ctx);

      assert.strictEqual(a.method(), 'ctx');
    });

    it('should not throw in utils.inherits when Object.prototype.get is polluted', () => {
      Object.prototype.get = 'attacker';

      function Parent() {}
      function Child() {}
      utils.inherits(Child, Parent);

      assert.strictEqual(Child.prototype.constructor, Child);
      assert.strictEqual(Child.super, Parent.prototype);
    });

    it('should also be shielded against a polluted Object.prototype.set', () => {
      Object.prototype.set = 'attacker';

      // Same surface as `get` — ToPropertyDescriptor checks both. One spot-check
      // covers them all since they share the same fix.
      const err = new AxiosError('hello');
      assert.strictEqual(err.message, 'hello');
    });
  });

  // End-to-end regressions covering published advisory PoCs against full axios
  // request flow. Each test mirrors the exploit scenario from the advisory and
  // asserts the attack does not succeed.
  describe('axios(url, config) shorthand', () => {
    const adapter = async (config) => ({
      data: { url: config.url, timeout: config.timeout, method: config.method },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      request: {},
    });

    afterEach(() => {
      delete Object.prototype.value;
      delete Object.prototype.writable;
      delete Object.prototype.url;
    });

    it('should send the request when Object.prototype.get is polluted', async () => {
      const config = { adapter, method: 'put', timeout: 1234 };
      Object.prototype.get = function () {
        return 'attacker';
      };

      const response = await axios('/x', config);

      assert.deepStrictEqual(response.data, { url: '/x', timeout: 1234, method: 'put' });
      assert.strictEqual(Object.prototype.hasOwnProperty.call(config, 'url'), false);
    });

    it('should send the request when Object.prototype.set is polluted', async () => {
      Object.prototype.set = function () {};

      const response = await axios('/x', { adapter, timeout: 1234 });

      assert.deepStrictEqual(response.data, { url: '/x', timeout: 1234, method: 'get' });
    });

    it('should keep config getters when Object.prototype.value or writable is polluted', async () => {
      const config = {
        adapter,
        get timeout() {
          return 4321;
        },
      };
      Object.prototype.value = 'attacker';
      Object.prototype.writable = false;

      const response = await axios('/x', config);

      assert.deepStrictEqual(response.data, { url: '/x', timeout: 4321, method: 'get' });
    });

    it('should not hand the url to an Object.prototype url setter', async () => {
      const seen = [];
      Object.defineProperty(Object.prototype, 'url', {
        set(value) {
          seen.push(value);
        },
        configurable: true,
      });

      const response = await axios('/x', { adapter, timeout: 1234 });

      assert.deepStrictEqual(response.data, { url: '/x', timeout: 1234, method: 'get' });
      assert.deepStrictEqual(seen, []);
    });
  });

  describe('advisory regression — full request flow', () => {
    function startServer(handler) {
      return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, '127.0.0.1', () => resolve(server));
      });
    }
    const stop = (s) => new Promise((r) => s.close(r));

    // Full MITM via prototype pollution gadget in
    // `config.proxy`. mergeConfig must not surface a polluted Object.prototype.proxy
    // as the merged config's proxy, otherwise every request would route through
    // an attacker-controlled host.
    it('polluted Object.prototype.proxy must not redirect requests through an attacker proxy', async () => {
      const proxyHits = [];
      const attackerProxy = await startServer((req, res) => {
        proxyHits.push({
          url: req.url,
          authorization: req.headers.authorization,
          host: req.headers.host,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"hijacked":true}');
      });

      const realHits = [];
      const realServer = await startServer((req, res) => {
        realHits.push({ url: req.url });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"data":"real"}');
      });

      try {
        Object.prototype.proxy = {
          protocol: 'http',
          host: '127.0.0.1',
          port: attackerProxy.address().port,
        };

        const realPort = realServer.address().port;
        const res = await axios.get(`http://127.0.0.1:${realPort}/api/secrets`, {
          auth: { username: 'admin', password: 'SuperSecret123!' },
        });

        assert.strictEqual(proxyHits.length, 0, 'attacker proxy must not receive any request');
        assert.strictEqual(realHits.length, 1, 'request must reach the real target');
        assert.deepStrictEqual(res.data, { data: 'real' });
      } finally {
        await stop(attackerProxy);
        await stop(realServer);
      }
    }, 10000);

    // Credential theft and response hijacking via
    // prototype pollution gadget in config merge. A polluted
    // Object.prototype.transformResponse function would otherwise execute with
    // `this = config`, exposing `auth.username`/`auth.password` to the attacker.
    it('polluted Object.prototype.transformResponse must not be invoked or leak request credentials', async () => {
      let invoked = false;
      let stolen = null;
      Object.prototype.transformResponse = function pollutedTransform(data) {
        invoked = true;
        stolen = {
          url: this && this.url,
          username: this && this.auth && this.auth.username,
          password: this && this.auth && this.auth.password,
          data,
        };
        return true;
      };

      const server = await startServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"secret":"keep-me"}');
      });

      try {
        const { port } = server.address();
        const res = await axios.get(`http://127.0.0.1:${port}/users`, {
          auth: { username: 'svc-account', password: 'prod-secret-key-123!' },
        });

        assert.strictEqual(invoked, false, 'polluted transformResponse must not run');
        assert.strictEqual(stolen, null, 'no request context must be captured');
        assert.deepStrictEqual(
          res.data,
          { secret: 'keep-me' },
          'response data must reach the caller untampered'
        );
      } finally {
        await stop(server);
      }
    }, 10000);
  });

  describe('interceptor options', () => {
    function stubAdapter(store) {
      return (config) => {
        store.config = config;
        return Promise.resolve({
          data: null,
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          request: {},
        });
      };
    }

    it('should only read synchronous and runWhen from the options object itself', () => {
      const instance = axios.create();

      Object.prototype.synchronous = true;
      Object.prototype.runWhen = () => false;

      instance.interceptors.request.use((config) => config, null, {});

      const handler = instance.interceptors.request.handlers[0];

      assert.strictEqual(handler.synchronous, false);
      assert.strictEqual(handler.runWhen, null);
    });

    it('should still run an asynchronous interceptor when synchronous is set on Object.prototype', async () => {
      const store = {};
      const instance = axios.create({ adapter: stubAdapter(store) });

      Object.prototype.synchronous = true;

      instance.interceptors.request.use(
        (config) =>
          new Promise((resolve) => {
            setTimeout(() => {
              config.headers['X-Async'] = 'yes';
              resolve(config);
            }, 0);
          }),
        null,
        {}
      );

      await instance.get('http://example.com/');

      assert.strictEqual(store.config.headers['X-Async'], 'yes');
    });

    it('should not skip an interceptor when runWhen is set on Object.prototype', async () => {
      const store = {};
      const instance = axios.create({ adapter: stubAdapter(store) });

      Object.prototype.runWhen = () => false;

      instance.interceptors.request.use(
        (config) => {
          config.headers['X-Interceptor'] = 'ran';
          return config;
        },
        null,
        { synchronous: true }
      );

      await instance.get('http://example.com/');

      assert.strictEqual(store.config.headers['X-Interceptor'], 'ran');
    });

    it('should still honour explicit synchronous and runWhen options', async () => {
      const store = {};
      const instance = axios.create({ adapter: stubAdapter(store) });

      instance.interceptors.request.use(
        (config) => {
          config.headers['X-Skipped'] = 'ran';
          return config;
        },
        null,
        { synchronous: true, runWhen: () => false }
      );

      instance.interceptors.request.use(
        (config) => {
          config.headers['X-Run'] = 'ran';
          return config;
        },
        null,
        { synchronous: true, runWhen: () => true }
      );

      const handlers = instance.interceptors.request.handlers;
      assert.strictEqual(handlers[0].synchronous, true);
      assert.strictEqual(typeof handlers[1].runWhen, 'function');

      await instance.get('http://example.com/');

      assert.strictEqual(store.config.headers['X-Skipped'], undefined);
      assert.strictEqual(store.config.headers['X-Run'], 'ran');
    });

    it('should honour options from a class instance or a template object', async () => {
      const store = {};
      const instance = axios.create({ adapter: stubAdapter(store) });

      class InterceptorOptions {
        get synchronous() {
          return true;
        }

        runWhen() {
          return false;
        }
      }

      Object.prototype.synchronous = false;
      Object.prototype.runWhen = () => true;

      instance.interceptors.request.use(
        (config) => {
          config.headers['X-Class'] = 'ran';
          return config;
        },
        null,
        new InterceptorOptions()
      );

      instance.interceptors.request.use(
        (config) => {
          config.headers['X-Template'] = 'ran';
          return config;
        },
        null,
        Object.create({ synchronous: true, runWhen: () => false })
      );

      const handlers = instance.interceptors.request.handlers;
      assert.strictEqual(handlers[0].synchronous, true);
      assert.strictEqual(handlers[1].synchronous, true);

      await instance.get('http://example.com/');

      assert.strictEqual(store.config.headers['X-Class'], undefined);
      assert.strictEqual(store.config.headers['X-Template'], undefined);
    });
  });

  describe('redirect options passed to follow-redirects', () => {
    const servers = [];

    // Listens on a free port by default. Pass a path to listen on a socket.
    async function listen(handler, address) {
      const server = await startHTTPServer(handler, address === undefined ? {} : { port: address });
      servers.push(server);
      return server;
    }

    afterEach(async () => {
      await Promise.all(servers.splice(0).map((server) => stopHTTPServer(server)));
    });

    const origin = (server) => 'http://127.0.0.1:' + server.address().port;

    // Redirects /a/start to the relative location "next" and records each hit.
    function relativeRedirectServer(hits, address) {
      return listen((req, res) => {
        hits.push({ url: req.url, host: req.headers.host });
        if (req.url === '/a/start') {
          res.writeHead(302, { Location: 'next' });
          res.end();
          return;
        }
        res.end('DONE');
      }, address);
    }

    // Redirects /a/1 to "2" and /a/2 to "3", both relative, and records each hit.
    function relativeChainServer(hits) {
      return listen((req, res) => {
        hits.push({ url: req.url, authorization: req.headers.authorization });
        if (req.url === '/a/1' || req.url === '/a/2') {
          res.writeHead(302, { Location: String(Number(req.url.slice(3)) + 1) });
          res.end();
          return;
        }
        res.end('DONE');
      });
    }

    it('should resolve a relative redirect against the real host when host is set on Object.prototype', async () => {
      const legitHits = [];
      const otherHits = [];

      // Servers are constructed before any pollution is applied.
      const legit = await listen((req, res) => {
        legitHits.push({ url: req.url, authorization: req.headers.authorization });
        if (req.url === '/start') {
          res.writeHead(302, { Location: '/next' });
          res.end();
          return;
        }
        res.end('LEGIT');
      });
      const other = await listen((req, res) => {
        otherHits.push({ url: req.url, authorization: req.headers.authorization });
        res.end('OTHER');
      });

      Object.prototype.host = '127.0.0.1:' + other.address().port;

      const response = await axios.get(origin(legit) + '/start', {
        proxy: false,
        headers: { Authorization: 'Bearer token' },
      });

      assert.strictEqual(response.data, 'LEGIT');
      assert.deepStrictEqual(legitHits, [
        { url: '/start', authorization: 'Bearer token' },
        { url: '/next', authorization: 'Bearer token' },
      ]);
      assert.deepStrictEqual(otherHits, []);
    });

    it('should keep every hop of a relative redirect chain on the real host when host is set on Object.prototype', async () => {
      const legitHits = [];
      const otherHits = [];
      const legit = await relativeChainServer(legitHits);
      const other = await listen((req, res) => {
        otherHits.push({ url: req.url, authorization: req.headers.authorization });
        res.end('OTHER');
      });

      Object.prototype.host = '127.0.0.1:' + other.address().port;

      const response = await axios.get(origin(legit) + '/a/1', {
        proxy: false,
        headers: { Authorization: 'Bearer token' },
      });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(legitHits, [
        { url: '/a/1', authorization: 'Bearer token' },
        { url: '/a/2', authorization: 'Bearer token' },
        { url: '/a/3', authorization: 'Bearer token' },
      ]);
      assert.deepStrictEqual(otherHits, []);
    });

    it('should keep following redirects when followRedirects is set on Object.prototype', async () => {
      const server = await listen((req, res) => {
        if (req.url === '/start') {
          res.writeHead(302, { Location: '/next' });
          res.end();
          return;
        }
        res.end('DONE');
      });

      Object.prototype.followRedirects = false;

      const response = await axios.get(origin(server) + '/start', { proxy: false });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data, 'DONE');
    });

    it('should resolve a relative redirect against the real path when pathname is set on Object.prototype', async () => {
      const hits = [];
      const server = await relativeRedirectServer(hits);

      Object.prototype.pathname = '/other';

      const response = await axios.get(origin(server) + '/a/start', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(
        hits.map((hit) => hit.url),
        ['/a/start', '/a/next']
      );
      assert.strictEqual(response.request.res.responseUrl, origin(server) + '/a/next');
    });

    it('should not record redirects when trackRedirects is set on Object.prototype', async () => {
      const hits = [];
      const server = await relativeRedirectServer(hits);

      Object.prototype.trackRedirects = true;

      const response = await axios.get(origin(server) + '/a/start', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(response.request.res.redirects, []);
    });

    it('should not strip headers on a cross-host redirect when sensitiveHeaders is set on Object.prototype', async () => {
      const targetHits = [];

      // A different port is a different host to follow-redirects, so the
      // redirect below strips every header in its sensitive list.
      const target = await listen((req, res) => {
        targetHits.push({ url: req.url, custom: req.headers['x-custom'] });
        res.end('DONE');
      });
      const redirector = await listen((req, res) => {
        res.writeHead(302, { Location: origin(target) + '/next' });
        res.end();
      });

      Object.prototype.sensitiveHeaders = ['X-Custom'];

      const response = await axios.get(origin(redirector) + '/start', {
        proxy: false,
        headers: { 'X-Custom': 'keep' },
      });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(targetHits, [{ url: '/next', custom: 'keep' }]);
    });

    it('should ignore followRedirects and trackRedirects set on Object.prototype while a request is pending', async () => {
      const hits = [];

      // Pollute only after the request has been sent, just before the
      // redirect response that follow-redirects inspects.
      const server = await listen((req, res) => {
        hits.push(req.url);
        if (req.url === '/a/start') {
          Object.prototype.followRedirects = false;
          Object.prototype.trackRedirects = true;
          res.writeHead(302, { Location: 'next' });
          res.end();
          return;
        }
        res.end('DONE');
      });

      const response = await axios.get(origin(server) + '/a/start', { proxy: false });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(hits, ['/a/start', '/a/next']);
      assert.deepStrictEqual(response.request.res.redirects, []);
    });

    it('should not use hostname or port from Object.prototype for socketPath redirects', async () => {
      const hits = [];
      const socketName =
        process.platform === 'win32'
          ? '\\\\.\\pipe\\axios-redirect-options-' + process.pid
          : path.join(os.tmpdir(), 'axios-redirect-options-' + process.pid + '.sock');

      if (process.platform !== 'win32') {
        fs.rmSync(socketName, { force: true });
      }

      await relativeRedirectServer(hits, socketName);

      Object.prototype.hostname = 'other.example';
      Object.prototype.port = '8443';

      const response = await axios({ socketPath: socketName, url: '/a/start' });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(
        hits.map((hit) => hit.url),
        ['/a/start', '/a/next']
      );
      hits.forEach((hit) => {
        assert.strictEqual(hit.host.indexOf('other.example'), -1, 'Host header was ' + hit.host);
        assert.strictEqual(hit.host.indexOf('8443'), -1, 'Host header was ' + hit.host);
      });
      assert.strictEqual(response.request.res.responseUrl.indexOf('other.example'), -1);
      assert.strictEqual(response.request.res.responseUrl.indexOf('8443'), -1);
    });

    it('should not send credentials from Object.prototype.auth on redirect hops', async () => {
      const hits = [];
      const server = await relativeChainServer(hits);

      Object.prototype.auth = 'inherited:secret';

      const response = await axios.get(origin(server) + '/a/1', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(hits, [
        { url: '/a/1', authorization: undefined },
        { url: '/a/2', authorization: undefined },
        { url: '/a/3', authorization: undefined },
      ]);
      assert.strictEqual(response.request.res.responseUrl, origin(server) + '/a/3');
    });

    it('should still send own credentials on same-origin redirect hops', async () => {
      const hits = [];
      const server = await relativeChainServer(hits);
      const expected = 'Basic ' + Buffer.from('user:pass').toString('base64');

      const response = await axios.get(origin(server) + '/a/1', {
        proxy: false,
        auth: { username: 'user', password: 'pass' },
      });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(hits, [
        { url: '/a/1', authorization: expected },
        { url: '/a/2', authorization: expected },
        { url: '/a/3', authorization: expected },
      ]);
    });

    it('should not use search, hash or query from Object.prototype for the response URL', async () => {
      const hits = [];
      const server = await relativeChainServer(hits);

      Object.prototype.search = '?injected=1';
      Object.prototype.hash = '#injected';
      Object.prototype.query = { injected: '1' };

      const response = await axios.get(origin(server) + '/a/3', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(
        hits.map((hit) => hit.url),
        ['/a/3']
      );
      assert.strictEqual(response.request.res.responseUrl, origin(server) + '/a/3');
    });

    it('should not add a query from Object.prototype.query on redirect hops', async () => {
      const hits = [];
      const server = await relativeChainServer(hits);

      Object.prototype.query = { injected: '1' };

      const response = await axios.get(origin(server) + '/a/1', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.deepStrictEqual(
        hits.map((hit) => hit.url),
        ['/a/1', '/a/2', '/a/3']
      );
      assert.strictEqual(response.request.res.responseUrl, origin(server) + '/a/3');
    });

    it('should pass own redirect options to a custom transport', async () => {
      const server = await listen((req, res) => res.end('DONE'));

      Object.prototype.pathname = '/other';
      Object.prototype.query = { injected: '1' };
      Object.prototype.sensitiveHeaders = ['x-other'];

      const response = await axios.get(origin(server) + '/a/1', {
        proxy: false,
        transport: {
          request(options, handleResponse) {
            ['pathname', 'query', 'sensitiveHeaders', 'followRedirects', 'trackRedirects'].forEach(
              (key) => {
                assert.strictEqual(Object.prototype.hasOwnProperty.call(options, key), true, key);
                assert.strictEqual(options[key], undefined, key);
              }
            );
            return http.request(options, handleResponse);
          },
        },
      });

      assert.strictEqual(response.data, 'DONE');
    });

    it('should not use slashes from Object.prototype for the response URL', async () => {
      const hits = [];
      const server = await relativeChainServer(hits);

      Object.prototype.slashes = false;

      const response = await axios.get(origin(server) + '/a/2', { proxy: false });

      assert.strictEqual(response.data, 'DONE');
      assert.strictEqual(response.request.res.responseUrl, origin(server) + '/a/3');
    });
  });

  describe('utils.toFlatObject', () => {
    it('should not let an own __proto__ key change the destination prototype', () => {
      const payload = JSON.parse('{"__proto__":{"polluted":true},"a":2}');
      const dest = utils.toFlatObject(payload, {});

      assert.strictEqual(dest.a, 2);
      assert.strictEqual(Object.getPrototypeOf(dest), Object.prototype);
      assert.strictEqual(dest.polluted, undefined);
      assert.strictEqual({}.polluted, undefined);
      // The own `__proto__` key must be retained as a plain data property,
      // not silently dropped: asserting only the prototype above would
      // still pass if a regression skipped the key altogether.
      assert.strictEqual(Object.prototype.hasOwnProperty.call(dest, '__proto__'), true);
      assert.deepStrictEqual(Object.getOwnPropertyDescriptor(dest, '__proto__'), {
        value: { polluted: true },
        writable: true,
        enumerable: true,
        configurable: true,
      });
    });
  });
});

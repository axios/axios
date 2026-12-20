import { describe, it, expect } from 'vitest';
import { isNativeError } from 'node:util/types';
import http from 'http';
import https from 'https';
import AxiosError from '../../../lib/core/AxiosError.js';
import AxiosHeaders from '../../../lib/core/AxiosHeaders.js';
import axios from '../../../index.js';
import { startHTTPServer, stopHTTPServer } from '../../setup/server.js';

describe('core::AxiosError', () => {
  it('creates an error with message, config, code, request, response, stack and isAxiosError', () => {
    const request = { path: '/foo' };
    const response = { status: 200, data: { foo: 'bar' } };
    const error = new AxiosError('Boom!', 'ESOMETHING', { foo: 'bar' }, request, response);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Boom!');
    expect(error.config).toEqual({ foo: 'bar' });
    expect(error.code).toBe('ESOMETHING');
    expect(error.request).toBe(request);
    expect(error.response).toBe(response);
    expect(error.isAxiosError).toBe(true);
    expect(error.stack).toBeDefined();
  });

  it('serializes to JSON safely', () => {
    // request/response are intentionally omitted from the serialized shape
    // to avoid circular-reference problems.
    const request = { path: '/foo' };
    const response = { status: 200, data: { foo: 'bar' } };
    const error = new AxiosError('Boom!', 'ESOMETHING', { foo: 'bar' }, request, response);
    const json = error.toJSON();

    expect(json.message).toBe('Boom!');
    expect(json.config).toEqual({ foo: 'bar' });
    expect(json.code).toBe('ESOMETHING');
    expect(json.status).toBe(200);
    expect(json.request).toBeUndefined();
    expect(json.response).toBeUndefined();
  });

  it('serializes Set values in config snapshots', () => {
    const error = new AxiosError('Boom!', 'ESOMETHING', {
      tags: new Set(['a', 'b']),
      nested: {
        ids: new Set([1, 2]),
      },
    });

    expect(error.toJSON().config).toEqual({
      tags: ['a', 'b'],
      nested: {
        ids: [1, 2],
      },
    });
  });

  describe('AxiosError.from', () => {
    it('adds config, code, request and response to the wrapped error', () => {
      const error = new Error('Boom!');
      const request = { path: '/foo' };
      const response = { status: 200, data: { foo: 'bar' } };

      const axiosError = AxiosError.from(error, 'ESOMETHING', { foo: 'bar' }, request, response);

      expect(axiosError.config).toEqual({ foo: 'bar' });
      expect(axiosError.code).toBe('ESOMETHING');
      expect(axiosError.request).toBe(request);
      expect(axiosError.response).toBe(response);
      expect(axiosError.isAxiosError).toBe(true);
    });

    it('returns an AxiosError instance', () => {
      const axiosError = AxiosError.from(new Error('Boom!'), 'ESOMETHING', { foo: 'bar' });

      expect(axiosError).toBeInstanceOf(AxiosError);
    });

    it('preserves status from the original error when response is not provided', () => {
      const error = new Error('Network Error');
      error.status = 404;

      const axiosError = AxiosError.from(error, 'ERR_NETWORK', { foo: 'bar' });

      expect(axiosError.status).toBe(404);
    });

    it('prefers response.status over error.status when response is provided', () => {
      const error = new Error('Error');
      error.status = 500;
      const response = { status: 404 };

      const axiosError = AxiosError.from(error, 'ERR_BAD_REQUEST', {}, null, response);

      expect(axiosError.status).toBe(404);
    });

    it('synthesizes a message from AggregateError.errors when the aggregate message is empty (#6721)', () => {
      const timeout = Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), {
        code: 'ETIMEDOUT',
      });
      const unreach = Object.assign(new Error('connect EHOSTUNREACH ::1:443'), {
        code: 'EHOSTUNREACH',
      });
      const aggregate = new AggregateError([timeout, unreach]);
      expect(aggregate.message).toBe('');

      const axiosError = AxiosError.from(aggregate, 'ETIMEDOUT', { foo: 'bar' });

      const expectedMessage = 'connect ETIMEDOUT 1.2.3.4:443; connect EHOSTUNREACH ::1:443';
      expect(axiosError.message).toBe(expectedMessage);
      expect(axiosError.toJSON().message).toBe(expectedMessage);
    });

    it('preserves an explicit AggregateError message', () => {
      const aggregate = new AggregateError([new Error('inner failure')], 'outer failure');

      const axiosError = AxiosError.from(aggregate, 'ETIMEDOUT', {});

      expect(axiosError.message).toBe('outer failure');
    });

    it('ignores aggregate entries that cannot be converted to strings', () => {
      const throwsOnCoercion = {
        [Symbol.toPrimitive]() {
          throw new Error('cannot convert');
        },
      };
      const aggregate = new AggregateError([Object.create(null), throwsOnCoercion]);

      const axiosError = AxiosError.from(aggregate, 'ETIMEDOUT', {});

      expect(axiosError).toBeInstanceOf(AxiosError);
      expect(axiosError.message).toBe('AggregateError');
      expect(axiosError.cause).toBe(aggregate);
    });

    it('leaves a normal error message unchanged', () => {
      const axiosError = AxiosError.from(new Error('Boom!'), 'ESOMETHING', {});

      expect(axiosError.message).toBe('Boom!');
    });
  });

  describe('AxiosError.from stack preservation (#6670)', () => {
    const nativeStack = 'Error: Boom!\n    at somewhereDeepInNode (node:internal/x:1:1)';

    it('appends the wrapped error stack to the AxiosError stack', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;

      const axiosError = AxiosError.from(error, 'ERR_NETWORK', { foo: 'bar' });

      expect(axiosError.stack).toContain('\nCaused by: Error: Boom!');
      expect(axiosError.stack).toContain('at somewhereDeepInNode');
    });

    it('keeps the axios frames ahead of the cause section', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;

      const axiosError = AxiosError.from(error, 'ERR_NETWORK');
      const [head, tail] = axiosError.stack.split('\nCaused by: ');

      expect(head).not.toContain('somewhereDeepInNode');
      expect(tail).toBe(nativeStack);
    });

    it('still exposes the wrapped error through cause', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;

      const axiosError = AxiosError.from(error, 'ERR_NETWORK');

      expect(axiosError.cause).toBe(error);
      expect(axiosError.cause.stack).toBe(nativeStack);
    });

    it('nests rather than repeats the cause section when an AxiosError is re-wrapped', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;

      const inner = AxiosError.from(error, 'ERR_NETWORK');
      const outer = AxiosError.from(inner, 'ERR_BAD_RESPONSE');

      expect(outer.stack.split(nativeStack).length - 1).toBe(1);
      expect(outer.stack.endsWith('\nCaused by: ' + inner.stack)).toBe(true);
      expect(outer.stack.split('\nCaused by: ')).toHaveLength(3);
      expect(outer.cause).toBe(inner);
    });

    it.each([undefined, null, '', 42, {}])('ignores an unusable wrapped stack: %s', (stack) => {
      const error = new Error('Boom!');
      error.stack = stack;

      const axiosError = AxiosError.from(error, 'ERR_NETWORK');

      expect(axiosError.stack).not.toContain('Caused by:');
    });

    it('does not throw when reading the wrapped stack throws', () => {
      const error = new Error('Boom!');
      Object.defineProperty(error, 'stack', {
        get() {
          throw new Error('stack hook exploded');
        },
      });

      expect(() => AxiosError.from(error, 'ERR_NETWORK')).not.toThrow();
    });

    it.each([undefined, null, '', 42, {}])('preserves a nonstandard target stack: %s', (stack) => {
      const error = new Error('Boom!');
      error.stack = nativeStack;
      const original = Error.prepareStackTrace;
      let axiosError;

      Error.prepareStackTrace = () => stack;

      try {
        axiosError = AxiosError.from(error, 'ERR_NETWORK');
        expect(axiosError.stack).toBe(stack);
      } finally {
        Error.prepareStackTrace = original;
      }

      expect(axiosError.cause).toBe(error);
      expect(axiosError.code).toBe('ERR_NETWORK');
    });

    it('preserves the failure when formatting the target stack throws', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;
      const original = Error.prepareStackTrace;
      let axiosError;

      Error.prepareStackTrace = () => {
        throw new Error('stack hook exploded');
      };

      try {
        axiosError = AxiosError.from(error, 'ERR_NETWORK');
      } finally {
        Error.prepareStackTrace = original;
      }

      expect(axiosError.cause).toBe(error);
      expect(axiosError.message).toBe('Boom!');
      expect(axiosError.code).toBe('ERR_NETWORK');
    });

    it('uses the wrapped error name in the materialized stack header', () => {
      const error = new TypeError('Boom!');
      const axiosError = AxiosError.from(error, 'ERR_NETWORK');

      expect(axiosError.stack.startsWith('TypeError: Boom!\n')).toBe(true);
    });

    it('preserves a target stack made read-only by instrumentation', () => {
      const error = new Error('Boom!');
      error.stack = nativeStack;
      const original = Error.prepareStackTrace;
      let axiosError;

      Error.prepareStackTrace = (target) => {
        Object.defineProperty(target, 'stack', {
          value: 'read-only stack',
          writable: false,
          configurable: true,
        });
        return 'read-only stack';
      };

      try {
        axiosError = AxiosError.from(error, 'ERR_NETWORK');
      } finally {
        Error.prepareStackTrace = original;
      }

      expect(axiosError.stack).toBe('read-only stack');
      expect(axiosError.cause).toBe(error);
    });
  });

  describe('cause serialization (regression #7205)', () => {
    // A wrapped low-level error carrying a circular reference, like a Node
    // socket/request held by network errors.
    const makeCircularCause = () => {
      const cause = new Error('socket hang up');
      cause.code = 'ECONNRESET';
      const socket = { name: 'Socket' };
      socket.self = socket; // circular
      cause.socket = socket;
      return cause;
    };

    it('sets `cause` as a non-enumerable own property (native Error parity)', () => {
      const axiosError = AxiosError.from(new Error('boom'), 'ERR_NETWORK', { url: '/x' });
      const descriptor = Object.getOwnPropertyDescriptor(axiosError, 'cause');

      expect(descriptor).toBeDefined();
      expect(descriptor.enumerable).toBe(false);
      expect(Object.keys(axiosError)).not.toContain('cause');
      expect('cause' in axiosError).toBe(true); // still discoverable via `in`
    });

    it('keeps `cause` fully accessible for debugging', () => {
      const original = makeCircularCause();
      const axiosError = AxiosError.from(original, 'ERR_NETWORK', { url: '/x' });

      expect(axiosError.cause).toBe(original);
      expect(axiosError.cause.code).toBe('ECONNRESET');
    });

    it('does not break structured loggers / own-property serialization', () => {
      const axiosError = AxiosError.from(makeCircularCause(), 'ERR_NETWORK', { url: '/x' });

      // pino/winston-style: enumerate own enumerable props and serialize.
      const loggerWalk = () =>
        JSON.stringify(Object.fromEntries(Object.entries(axiosError)));

      expect(loggerWalk).not.toThrow();
      expect(() => JSON.stringify(axiosError)).not.toThrow();
      expect(() => JSON.stringify({ wrapped: axiosError })).not.toThrow();
    });

    it('omits `cause` from toJSON() output', () => {
      const axiosError = AxiosError.from(makeCircularCause(), 'ERR_NETWORK', { url: '/x' });

      expect(axiosError.toJSON()).not.toHaveProperty('cause');
    });
  });

  it('is recognized as a native error by Node util/types', () => {
    expect(isNativeError(new AxiosError('My Axios Error'))).toBe(true);
  });

  it('supports static error-code properties', () => {
    const error = new AxiosError('My Axios Error', AxiosError.ECONNABORTED);

    expect(error.code).toBe(AxiosError.ECONNABORTED);
  });

  it('sets status when response is passed to constructor', () => {
    const error = new AxiosError('test', 'foo', {}, {}, { status: 400 });

    expect(error.status).toBe(400);
  });

  describe('status field behaviour (issue #5330)', () => {
    it('error.status equals response.status for 4xx errors', () => {
      // Regression test: error.status must be directly accessible without
      // going through error.response.status.
      const error = new AxiosError(
        'Request failed with status code 404',
        AxiosError.ERR_BAD_REQUEST,
        {},
        {},
        { status: 404, statusText: 'Not Found' }
      );

      expect(error.status).toBe(404);
      expect(error.status).toBe(error.response.status);
    });

    it('error.status equals response.status for 5xx errors', () => {
      const error = new AxiosError(
        'Request failed with status code 503',
        AxiosError.ERR_BAD_RESPONSE,
        {},
        {},
        { status: 503, statusText: 'Service Unavailable' }
      );

      expect(error.status).toBe(503);
    });

    it('error.status is undefined when no response is provided (network errors)', () => {
      // Network errors (ECONNREFUSED, ETIMEDOUT, etc.) have no HTTP response,
      // so error.status must be undefined — not 0 or null.
      const error = new AxiosError('Network Error', AxiosError.ERR_NETWORK, {}, {});

      expect(error.status).toBeUndefined();
      expect(error.response).toBeUndefined();
    });

    it('error.status is included in toJSON output', () => {
      const error = new AxiosError('test', 'ERR_BAD_REQUEST', {}, {}, { status: 401 });

      expect(error.toJSON().status).toBe(401);
    });
  });

  it('keeps message enumerable for backward compatibility', () => {
    const error = new AxiosError('Test error message', 'ERR_TEST', { foo: 'bar' });

    expect(Object.keys(error)).toContain('message');
    expect(Object.entries(error).find(([key]) => key === 'message')?.[1]).toBe('Test error message');
    expect({ ...error }.message).toBe('Test error message');
    expect(Object.getOwnPropertyDescriptor(error, 'message')?.enumerable).toBe(true);
  });

  // Opt-in redaction: when `config.redact` is an array of key names, every
  // matching key (case-insensitive, at any depth) has its value replaced with
  // the redaction marker in the toJSON snapshot. Undefined leaves the legacy
  // serialization untouched so existing consumers see no behavior change.
  describe('toJSON redaction via config.redact', () => {
    it('leaves config untouched when redact is undefined', () => {
      const config = {
        url: '/api',
        auth: { username: 'alice', password: 'secret' },
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();

      expect(json.config.auth.username).toBe('alice');
      expect(json.config.auth.password).toBe('secret');
    });

    it('labels a config value whose getter throws instead of throwing', () => {
      const config = { url: '/x' };
      Object.defineProperty(config, 'data', {
        enumerable: true,
        get() {
          throw new Error('config getter exploded');
        },
      });

      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.data).toBe('[UNREADABLE ****]');
      expect(json.config.url).toBe('/x');
      expect(() => JSON.stringify(error)).not.toThrow();
    });

    it('labels a config value whose getter throws when redaction is on', () => {
      const config = { url: '/x', password: 'secret', redact: ['password'] };
      Object.defineProperty(config, 'data', {
        enumerable: true,
        get() {
          throw new Error('config getter exploded');
        },
      });

      const json = new AxiosError('Boom', 'ECODE', config).toJSON();

      expect(json.config.data).toBe('[UNREADABLE ****]');
      expect(json.config.password).toBe('[REDACTED ****]');
      expect(json.config.url).toBe('/x');
    });

    it('ignores inherited redact accessors', () => {
      const prototype = {};
      Object.defineProperty(prototype, 'redact', {
        get() {
          throw new Error('inherited redact getter should not run');
        },
      });

      const config = Object.create(prototype);
      config.auth = { username: 'alice', password: 'secret' };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();

      expect(json.config.auth.username).toBe('alice');
      expect(json.config.auth.password).toBe('secret');
    });

    it('leaves config untouched when redact is an empty array', () => {
      const config = {
        auth: { username: 'alice', password: 'secret' },
        redact: [],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(error.toJSON().config.auth.password).toBe('secret');
    });

    it('replaces top-level matching keys with the redaction marker', () => {
      const config = {
        url: '/api',
        auth: { username: 'alice', password: 'secret' },
        redact: ['auth'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();

      expect(json.config.url).toBe('/api');
      expect(json.config.auth).toBe('[REDACTED ****]');
    });

    it('replaces matching keys at any nesting depth', () => {
      const config = {
        auth: { username: 'alice', password: 'secret' },
        proxy: { auth: { username: 'pu', password: 'pp' } },
        redact: ['password'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();

      expect(json.config.auth.username).toBe('alice');
      expect(json.config.auth.password).toBe('[REDACTED ****]');
      expect(json.config.proxy.auth.password).toBe('[REDACTED ****]');
      expect(json.config.proxy.auth.username).toBe('pu');
    });

    it('matches case-insensitively', () => {
      const config = {
        headers: { Authorization: 'Bearer abc' },
        redact: ['authorization'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(error.toJSON().config.headers.Authorization).toBe('[REDACTED ****]');
    });

    it('redacts headers stored in an AxiosHeaders instance', () => {
      const headers = new AxiosHeaders();
      headers.set('Authorization', 'Bearer abc');
      headers.set('X-Trace', 'trace-id');

      const config = { headers, redact: ['Authorization'] };
      const error = new AxiosError('Boom', 'ECODE', config);

      const serialized = error.toJSON().config.headers;
      expect(serialized.Authorization).toBe('[REDACTED ****]');
      expect(serialized['X-Trace']).toBe('trace-id');
    });

    it('redacts inside arrays of objects', () => {
      const config = {
        items: [{ token: 't1' }, { token: 't2', name: 'keep' }],
        redact: ['token'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();
      expect(json.config.items[0].token).toBe('[REDACTED ****]');
      expect(json.config.items[1].token).toBe('[REDACTED ****]');
      expect(json.config.items[1].name).toBe('keep');
    });

    it('does not crash on circular config references', () => {
      const config = { auth: { password: 'secret' }, redact: ['password'] };
      config.self = config;

      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();
      expect(json.config.auth.password).toBe('[REDACTED ****]');
      expect(Object.prototype.hasOwnProperty.call(json.config, 'self')).toBe(false);
    });

    it('preserves legacy toJSONObject handling for values with toJSON', () => {
      const issuedAt = new Date('2026-01-01T00:00:00.000Z');
      const endpoint = new URL('https://example.com/users');
      const config = {
        issuedAt,
        endpoint,
        auth: { password: 'secret' },
        redact: ['password'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      const json = error.toJSON();

      expect(json.config.issuedAt).toBe(issuedAt);
      expect(json.config.endpoint).toBe(endpoint);
      expect(json.config.auth.password).toBe('[REDACTED ****]');
    });

    it('does not let a polluted Object.prototype.toJSON bypass redaction', () => {
      class Credentials {
        constructor() {
          this.password = 'secret';
        }
      }

      Object.prototype.toJSON = function () {
        return this;
      };

      const config = {
        auth: { password: 'secret' },
        credentials: new Credentials(),
        items: [{ token: 't1' }],
        redact: ['password', 'token'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      try {
        const json = error.toJSON();

        expect(json.config.auth.password).toBe('[REDACTED ****]');
        expect(json.config.credentials.password).toBe('[REDACTED ****]');
        expect(json.config.items[0].token).toBe('[REDACTED ****]');
      } finally {
        delete Object.prototype.toJSON;
      }
    });

    it('copies __proto__ as data without changing the redaction output prototype', () => {
      const config = { redact: ['password'] };
      Object.defineProperty(config, '__proto__', {
        value: { password: 'secret' },
        enumerable: true,
        configurable: true,
      });

      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(Object.getPrototypeOf(json.config)).toBe(null);
      expect(Object.prototype.hasOwnProperty.call(json.config, '__proto__')).toBe(true);
      expect(json.config.__proto__.password).toBe('[REDACTED ****]');
    });

    it('does not mutate the original config or AxiosHeaders', () => {
      const headers = new AxiosHeaders();
      headers.set('Authorization', 'Bearer abc');

      const config = {
        auth: { username: 'alice', password: 'secret' },
        headers,
        redact: ['password', 'Authorization'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      error.toJSON();

      expect(config.auth.password).toBe('secret');
      expect(headers.get('Authorization')).toBe('Bearer abc');
    });

    it('keeps the redact array itself visible in the snapshot', () => {
      const config = {
        auth: { password: 'secret' },
        redact: ['password'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      // Useful for debugging — operators can see what was being redacted.
      expect(error.toJSON().config.redact).toEqual(['password']);
    });
  });

  describe('toJSON agent serialization', () => {
    it('replaces agent instances with a label instead of walking the socket pool', () => {
      const httpAgent = new http.Agent({ keepAlive: true });
      const httpsAgent = new https.Agent({ keepAlive: true });

      // a populated pool is the OOM trigger: every host key shares the same
      // request/response subgraphs, and the per-path walk re-serializes them
      // for each path (#11145)
      const shared = { remote: {}, queue: [] };
      for (let i = 0; i < 8; i++) {
        const socket = { req: { shared, socket: null }, res: { shared } };
        socket.req.socket = socket;
        httpAgent.sockets[`host${i}:80:`] = [socket];
        httpAgent.requests[`host${i}:80:`] = [{ shared }];
      }
      // a shared node reached through 2^14 paths, like the timer lists that
      // pooled sockets link together, serializes to hundreds of kilobytes
      // when the agent is walked
      let dag = { leaf: true };
      for (let i = 0; i < 14; i++) {
        dag = { a: dag, b: dag };
      }
      httpAgent.sockets['dag:80:'] = [{ dag }];

      const config = { url: '/api', httpAgent, httpsAgent };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config).toEqual({ url: '/api', httpAgent: '[Agent]', httpsAgent: '[Agent]' });
      expect(JSON.stringify(json.config).length).toBeLessThan(2000);

      // the live config is not mutated by serialization
      expect(config.httpAgent).toBe(httpAgent);
    });

    it('labels third-party agent classes by their constructor name', () => {
      class AgentkeepAlive {}
      const config = { httpAgent: new AgentkeepAlive() };
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(error.toJSON().config.httpAgent).toBe('[AgentkeepAlive]');
    });

    it('leaves non-instance values under agent keys untouched', () => {
      const config = {
        httpAgent: true,
        httpsAgent: { keepAlive: true },
        nested: { httpAgent: ['a'], httpsAgent: null },
      };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.httpAgent).toBe(true);
      expect(json.config.httpsAgent).toEqual({ keepAlive: true });
      expect(json.config.nested.httpAgent).toEqual(['a']);
      expect(json.config.nested.httpsAgent).toBeNull();
    });

    it('does not invoke inherited agent accessors', () => {
      const config = Object.create({
        get httpAgent() {
          throw new Error('inherited accessor invoked');
        },
      });
      config.url = '/api';
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(() => error.toJSON()).not.toThrow();
      expect(error.toJSON().config).not.toHaveProperty('httpAgent');
    });

    it('labels agents reachable through a circular config reference', () => {
      const httpAgent = new http.Agent();
      const config = { url: '/api', httpAgent };
      config.self = config;
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      // the circular key is dropped by the visited check, and every path into
      // the config sees the label rather than the live agent
      expect(json.config.httpAgent).toBe('[Agent]');
      expect(json.config).not.toHaveProperty('self');
      expect(JSON.stringify(json.config).length).toBeLessThan(2000);
      expect(config.httpAgent).toBe(httpAgent);
    });

    it('labels agents inside a frozen config', () => {
      const httpAgent = new http.Agent();
      const config = Object.freeze({ url: '/api', httpAgent });
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      // the label is substituted while building the snapshot, so a frozen
      // config is read but never written
      expect(json.config.httpAgent).toBe('[Agent]');
      expect(JSON.stringify(json.config).length).toBeLessThan(2000);
      expect(config.httpAgent).toBe(httpAgent);
      expect(Object.isFrozen(config)).toBe(true);
    });

    it('labels agents exposed through an own accessor', () => {
      const httpAgent = new http.Agent();
      const config = {
        url: '/api',
        get httpAgent() {
          return httpAgent;
        },
      };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.httpAgent).toBe('[Agent]');
      expect(JSON.stringify(json.config).length).toBeLessThan(2000);
    });

    it('keeps getter values derived from the real agent', () => {
      const config = {
        httpAgent: new http.Agent({ keepAlive: true }),
        get agentMode() {
          return this.httpAgent.keepAlive ? 'keep-alive' : 'closed';
        },
      };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      // getters run against the real config, so derived scalars survive while
      // the agent itself still serializes as the bounded label
      expect(json.config.agentMode).toBe('keep-alive');
      expect(json.config.httpAgent).toBe('[Agent]');
    });

    it('labels agents reachable through a deeper circular reference', () => {
      const httpAgent = new http.Agent();
      const config = { url: '/api', httpAgent, inner: {} };
      config.inner.cfg = config;
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      // config -> inner -> cfg points back at an ancestor, so the visited
      // check drops it, and the agent on the config itself is still labeled
      expect(json.config.httpAgent).toBe('[Agent]');
      expect(json.config.inner).toEqual({});
      expect(JSON.stringify(json.config).length).toBeLessThan(2000);
    });

    it('keeps an inherited toJSON hook on the config when an agent is present', () => {
      const config = Object.create({
        toJSON() {
          return { snapshot: true };
        },
      });
      config.url = '/api';
      config.httpAgent = new http.Agent();
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      // toJSONObject returns toJSON-bearing sources untouched, so the hook
      // keeps deciding the snapshot and the config is not modified
      expect(JSON.stringify(json.config)).toBe('{"snapshot":true}');
      expect(config.httpAgent).toBeInstanceOf(http.Agent);
    });

    it('labels agents on the redact path too', () => {
      const config = {
        httpAgent: new http.Agent(),
        auth: { password: 'secret' },
        redact: ['password'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.httpAgent).toBe('[Agent]');
      expect(json.config.auth.password).toBe('[REDACTED ****]');
    });

    it('labels the config agent when the config is referenced back through arrays and class instances', () => {
      const config = { httpAgent: new http.Agent(), items: null, holder: null };
      class Holder {}
      config.items = [config];
      config.holder = new Holder();
      config.holder.config = config;
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.httpAgent).toBe('[Agent]');
      // the back-references hit toJSONObject's visited set and are dropped
      expect(json.config.items).toEqual([]);
      expect(json.config.holder.config).toBeUndefined();
    });

    it('runs custom config toJSON hooks against the real config', () => {
      const agent = new http.Agent({ keepAlive: true });
      const config = {
        httpAgent: agent,
        toJSON() {
          return { name: this.httpAgent.getName(), ka: this.httpAgent.keepAlive };
        },
      };
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(JSON.parse(JSON.stringify(error)).config).toEqual({ name: agent.getName(), ka: true });
    });

    it('does not read the value of a redact-matched key', () => {
      const config = { redact: ['secret'] };
      Object.defineProperty(config, 'secret', {
        enumerable: true,
        get() {
          throw new Error('must not be invoked');
        },
      });
      const error = new AxiosError('Boom', 'ECODE', config);

      expect(error.toJSON().config.secret).toBe('[REDACTED ****]');
    });

    it('still bounds agents inside arrays when a redact key matches the index', () => {
      // redactConfig only matches keys on non-array objects, so a numeric
      // redact entry must not stop the snapshot from bounding array elements.
      const config = {
        items: [{ httpAgent: new http.Agent() }],
        redact: ['0'],
      };
      const error = new AxiosError('Boom', 'ECODE', config);
      const json = error.toJSON();

      expect(json.config.items[0].httpAgent).toBe('[Agent]');
    });

    it('bounds agents reachable through Set elements', () => {
      const agent = new http.Agent();
      const error = new AxiosError('Boom', 'ECODE', {
        items: new Set([{ httpAgent: agent }]),
      });

      expect(error.toJSON().config.items[0].httpAgent).toBe('[Agent]');
    });

    it('bounds agents on Map properties without walking Map entries', () => {
      const badEntry = {};
      Object.defineProperty(badEntry, 'httpAgent', {
        enumerable: true,
        get() {
          throw new Error('map entry must not be walked');
        },
      });
      const map = new Map([['k', badEntry]]);
      map.meta = { httpAgent: new http.Agent() };
      const error = new AxiosError('Boom', 'ECODE', { map });

      expect(error.toJSON().config.map).toEqual({ meta: { httpAgent: '[Agent]' } });
    });

    it('bounds agents reachable through stream properties', () => {
      const fakeStream = {
        pipe() {},
        nested: { httpAgent: new http.Agent() },
      };
      const error = new AxiosError('Boom', 'ECODE', { data: fakeStream });

      expect(error.toJSON().config.data.nested.httpAgent).toBe('[Agent]');
    });

    it('preserves and bounds inherited array elements', () => {
      const proto = Object.create(Array.prototype);
      proto[0] = { httpAgent: new http.Agent() };
      const items = new Array(1);
      Object.setPrototypeOf(items, proto);
      const error = new AxiosError('Boom', 'ECODE', { items });

      expect(error.toJSON().config.items).toEqual([{ httpAgent: '[Agent]' }]);
    });

    it('preserves Date, URL, RegExp, and URLSearchParams values under httpAgent/httpsAgent keys', () => {
      const date = new Date('2026-01-01T00:00:00.000Z');
      const targetUrl = new URL('https://example.com/path');
      const pattern = /abc/i;
      const search = new URLSearchParams('a=1');

      const defaultError = new AxiosError('Boom', 'ECODE', {
        httpAgent: new http.Agent(),
        params: {
          httpAgent: date,
          httpsAgent: targetUrl,
        },
        nested: {
          httpAgent: pattern,
          httpsAgent: search,
        },
      });

      const defaultJson = JSON.parse(JSON.stringify(defaultError));
      expect(defaultJson.config.httpAgent).toBe('[Agent]');
      expect(defaultJson.config.params.httpAgent).toBe('2026-01-01T00:00:00.000Z');
      expect(defaultJson.config.params.httpsAgent).toBe('https://example.com/path');
      expect(defaultJson.config.nested.httpAgent).toEqual({});
      expect(defaultJson.config.nested.httpsAgent).toEqual({});

      const redactedError = new AxiosError('Boom', 'ECODE', {
        httpAgent: new https.Agent(),
        auth: { password: 'secret' },
        redact: ['password'],
        params: {
          httpAgent: date,
          httpsAgent: targetUrl,
        },
      });

      const redactedJson = JSON.parse(JSON.stringify(redactedError));
      expect(redactedJson.config.httpAgent).toBe('[Agent]');
      expect(redactedJson.config.auth.password).toBe('[REDACTED ****]');
      expect(redactedJson.config.params.httpAgent).toBe('2026-01-01T00:00:00.000Z');
      expect(redactedJson.config.params.httpsAgent).toBe('https://example.com/path');
    });

    const populatedAgent = () => {
      const agent = new http.Agent({ keepAlive: true });
      const shared = { remote: {}, queue: [] };
      for (let i = 0; i < 8; i++) {
        const socket = { req: { shared, socket: null }, res: { shared } };
        socket.req.socket = socket;
        agent.sockets[`host${i}:80:`] = [socket];
        agent.requests[`host${i}:80:`] = [{ shared }];
      }
      return agent;
    };

    it('labels the config agent when it is also referenced under another key', () => {
      const httpAgent = populatedAgent();
      const httpsAgent = new https.Agent();
      const config = {
        httpAgent,
        httpsAgent,
        meta: { transport: httpAgent },
        fetchOptions: { agent: httpsAgent },
      };

      for (const extra of [{}, { redact: ['password'] }]) {
        const json = new AxiosError('Boom', 'ECODE', { ...config, ...extra }).toJSON();

        expect(json.config.meta.transport).toBe('[Agent]');
        expect(json.config.fetchOptions.agent).toBe('[Agent]');
        expect(JSON.stringify(json.config).length).toBeLessThan(2000);
      }
    });

    it('labels the config agent inside arrays and Sets', () => {
      const httpAgent = populatedAgent();
      const config = { httpAgent, pool: [httpAgent], seen: new Set([httpAgent]) };

      const json = new AxiosError('Boom', 'ECODE', config).toJSON();
      expect(json.config.pool).toEqual(['[Agent]']);
      expect(json.config.seen).toEqual(['[Agent]']);

      const redacted = new AxiosError('Boom', 'ECODE', {
        ...config,
        redact: ['password'],
      }).toJSON();
      expect(redacted.config.pool).toEqual(['[Agent]']);
    });

    it('still walks class instances under other keys that are not the config agent', () => {
      class Meta {
        constructor() {
          this.region = 'eu';
        }
      }
      const config = { httpAgent: new http.Agent(), meta: new Meta(), list: [new Meta()] };
      const json = new AxiosError('Boom', 'ECODE', config).toJSON();

      expect(json.config.meta).toEqual({ region: 'eu' });
      expect(json.config.list).toEqual([{ region: 'eu' }]);
    });

    it('reads an agent accessor on the config only once', () => {
      const httpAgent = new http.Agent();
      let reads = 0;
      const config = {
        get httpAgent() {
          reads++;
          return httpAgent;
        },
      };
      const json = new AxiosError('Boom', 'ECODE', config).toJSON();

      expect(json.config.httpAgent).toBe('[Agent]');
      expect(reads).toBe(1);
    });

    it('falls back to the generic label for unusable class names', () => {
      const longName = 'A'.repeat(101);
      const Long = { [longName]: class {} }[longName];
      class Hostile {
        static get name() {
          return {
            toString() {
              throw new Error('toString must not be called');
            },
          };
        }
      }
      class Empty {
        static get name() {
          return '';
        }
      }
      class Sized {
        static get name() {
          return { length: 5 };
        }
      }
      const maxName = 'B'.repeat(100);
      const Max = { [maxName]: class {} }[maxName];

      const json = new AxiosError('Boom', 'ECODE', {
        httpAgent: new Long(),
        httpsAgent: new Hostile(),
        nested: { httpAgent: new Empty(), httpsAgent: new Max() },
        sized: { httpAgent: new Sized() },
      }).toJSON();

      expect(json.config.httpAgent).toBe('[Agent]');
      expect(json.config.httpsAgent).toBe('[Agent]');
      expect(json.config.nested.httpAgent).toBe('[Agent]');
      expect(json.config.nested.httpsAgent).toBe(`[${maxName}]`);
      expect(json.config.sized.httpAgent).toBe('[Agent]');
    });

    it('reads the constructor of an agent only once when labeling it', () => {
      class Custom {}
      const agent = new Custom();
      let reads = 0;
      Object.defineProperty(agent, 'constructor', {
        get() {
          reads++;
          return Custom;
        },
      });

      const json = new AxiosError('Boom', 'ECODE', { httpAgent: agent }).toJSON();
      expect(json.config.httpAgent).toBe('[Custom]');
      expect(reads).toBe(1);
    });

    it('labels an agent value that cannot be inspected instead of throwing', () => {
      const hostile = new Proxy(new http.Agent(), {
        getPrototypeOf() {
          throw new Error('getPrototypeOf trap');
        },
      });

      const json = new AxiosError('Boom', 'ECODE', { httpAgent: hostile }).toJSON();
      expect(json.config.httpAgent).toBe('[Agent]');
    });

    it('labels an agent whose constructor cannot be read with the generic label', () => {
      const agent = new http.Agent();
      Object.defineProperty(agent, 'constructor', {
        get() {
          throw new Error('constructor getter');
        },
      });

      const json = new AxiosError('Boom', 'ECODE', { httpAgent: agent }).toJSON();
      expect(json.config.httpAgent).toBe('[Agent]');
    });

    it('keeps the toJSON output of a class instance under an agent key', () => {
      class Described {
        constructor() {
          this.toJSON = () => ({ described: true });
        }
      }
      const config = { httpAgent: new Described(), nested: { httpsAgent: new Described() } };

      for (const extra of [{}, { redact: ['password'] }]) {
        const json = JSON.parse(
          JSON.stringify(new AxiosError('Boom', 'ECODE', { ...config, ...extra }))
        );

        expect(json.config.httpAgent).toEqual({ described: true });
        expect(json.config.nested.httpsAgent).toEqual({ described: true });
      }
    });

    it('does not let a config whose own properties cannot be read break serialization', () => {
      const config = new Proxy(
        { url: '/api' },
        {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'httpAgent' || key === 'httpsAgent') {
              throw new Error('getOwnPropertyDescriptor trap');
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          },
        }
      );

      expect(new AxiosError('Boom', 'ECODE', config).toJSON().config).toEqual({ url: '/api' });
    });

    it('labels an agent reached under any key by its shape', () => {
      const agent = populatedAgent();
      // the path a response stream passed as `data` keeps to the agent of the
      // request that produced it, with no agent on the failing config
      const socket = { _httpMessage: { method: 'GET', agent } };
      const config = { url: '/api', data: { socket }, pool: [agent], seen: new Set([agent]) };

      for (const extra of [{}, { redact: ['password'] }]) {
        const json = new AxiosError('Boom', 'ECODE', { ...config, ...extra }).toJSON();

        expect(json.config.data.socket._httpMessage).toEqual({ method: 'GET', agent: '[Agent]' });
        expect(json.config.pool).toEqual(['[Agent]']);
        expect(JSON.stringify(json.config).length).toBeLessThan(2000);
      }

      const seen = new AxiosError('Boom', 'ECODE', config).toJSON().config.seen;
      expect(seen).toEqual(['[Agent]']);
    });

    it('labels a custom agent class by its shape and constructor name', () => {
      class PooledAgent extends https.Agent {}
      const json = new AxiosError('Boom', 'ECODE', {
        transport: { agent: new PooledAgent() },
      }).toJSON();

      expect(json.config.transport.agent).toBe('[PooledAgent]');
    });

    it('does not label objects that only partly match the agent shape', () => {
      class Pool {
        constructor() {
          this.sockets = {};
          this.freeSockets = {};
          this.requests = {};
        }
      }
      class Inherited {
        addRequest() {}
      }
      Object.assign(Inherited.prototype, { sockets: {}, freeSockets: {}, requests: {} });
      const plain = { addRequest() {}, sockets: {}, freeSockets: {}, requests: {} };
      const withHook = Object.assign(new http.Agent(), { toJSON: () => 'hook' });
      // the shape check reads `sockets`, which this object refuses
      const guarded = new Proxy(
        { region: 'eu' },
        {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'sockets') {
              throw new Error('getOwnPropertyDescriptor trap');
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          },
        }
      );

      const json = JSON.parse(
        JSON.stringify(
          new AxiosError('Boom', 'ECODE', {
            pool: new Pool(),
            inherited: new Inherited(),
            plain,
            withHook,
            guarded,
          })
        )
      );

      expect(json.config.pool).toEqual({ sockets: {}, freeSockets: {}, requests: {} });
      expect(json.config.inherited).toEqual({});
      expect(json.config.plain).toEqual({ sockets: {}, freeSockets: {}, requests: {} });
      expect(json.config.withHook).toBe('hook');
      expect(json.config.guarded).toEqual({ region: 'eu' });
    });

    it('does not invoke getters while checking the agent shape', () => {
      const reads = [];
      class Pool {
        addRequest() {}
      }
      const pool = new Pool();
      for (const key of ['sockets', 'freeSockets', 'requests']) {
        Object.defineProperty(pool, key, {
          enumerable: true,
          get() {
            reads.push(key);
            return {};
          },
        });
      }

      const redacted = new AxiosError('Boom', 'ECODE', {
        meta: { pool },
        redact: ['sockets', 'freeSockets', 'requests'],
      }).toJSON();

      expect(reads).toEqual([]);
      expect(redacted.config.meta.pool).toEqual({
        sockets: '[REDACTED ****]',
        freeSockets: '[REDACTED ****]',
        requests: '[REDACTED ****]',
      });

      // accessor pool maps do not match the agent shape, so the object is
      // walked as before and only the walk itself reads the getters
      const walked = new AxiosError('Boom', 'ECODE', { meta: { pool } }).toJSON();
      expect(walked.config.meta.pool).toEqual({ sockets: {}, freeSockets: {}, requests: {} });
      expect(reads).toEqual(['sockets', 'freeSockets', 'requests']);
    });

    it('stops at a prototype chain that loops back on itself', () => {
      // an extensible Proxy may return itself from getPrototypeOf, so a walk
      // that does not track visited objects never ends
      class Looping {
        constructor(fields) {
          Object.assign(this, fields);
        }
      }
      const looping = (fields) => {
        const proxy = new Proxy(new Looping(fields), {
          getPrototypeOf() {
            return proxy;
          },
        });
        return proxy;
      };
      const pool = () => ({ sockets: {}, freeSockets: {}, requests: {} });
      const config = {
        httpAgent: looping({ keepAlive: true }),
        agent: looping({ ...pool(), addRequest() {} }),
      };

      for (const extra of [{}, { redact: ['password'] }]) {
        const json = new AxiosError('Boom', 'ECODE', { ...config, ...extra }).toJSON();

        expect(json.config.httpAgent).toBe('[Looping]');
        expect(json.config.agent).toBe('[Looping]');
      }

      // no addRequest() anywhere on the chain, so it is walked as before
      // (only the default path: the redact walk's instanceof check already
      // throws a RangeError on such a value, unchanged by the agent labels)
      const shaped = new AxiosError('Boom', 'ECODE', { shaped: looping(pool()) }).toJSON();
      expect(shaped.config.shaped).toEqual(pool());
    });

    it('labels the agent of a response stream sent as request data', async () => {
      const agent = new http.Agent({ keepAlive: true });
      const server = await startHTTPServer((req, res) => {
        if (req.url === '/up') {
          res.write('chunk');
          setTimeout(() => res.end('done'), 200);
          return;
        }
        req.resume();
        res.statusCode = 500;
        res.end('no');
      });

      try {
        const { port } = server.address();
        const upstream = await axios.get(`http://localhost:${port}/up`, {
          responseType: 'stream',
          httpAgent: agent,
          timeout: 5000,
        });
        const error = await axios
          .post(`http://localhost:${port}/fail`, upstream.data, { timeout: 5000 })
          .catch((err) => err);

        expect(error).toBeInstanceOf(AxiosError);
        const serialized = JSON.stringify(error.toJSON());
        expect(serialized).toContain('"[Agent]"');
        expect(serialized.length).toBeLessThan(200000);
      } finally {
        agent.destroy();
        await stopHTTPServer(server);
      }
    });
  });
});

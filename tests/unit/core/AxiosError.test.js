import { describe, it, expect } from 'vitest';
import { isNativeError } from 'node:util/types';
import vm from 'node:vm';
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

  describe('toJSON serializeErrorResponse via config.serializeErrorResponse', () => {
    it('includes a plain response snapshot when opted in', () => {
      const request = { path: '/foo' };
      const response = {
        status: 502,
        statusText: 'Bad Gateway',
        data: { error: 'upstream' },
        headers: { 'content-type': 'application/json' },
        config: { url: '/should-not-leak' },
        request: { path: '/should-not-leak' },
      };
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { url: '/foo', serializeErrorResponse: true },
        request,
        response
      );

      expect(error.toJSON()).toEqual({
        message: 'Boom!',
        name: 'AxiosError',
        description: undefined,
        number: undefined,
        fileName: undefined,
        lineNumber: undefined,
        columnNumber: undefined,
        stack: error.stack,
        config: { url: '/foo', serializeErrorResponse: true },
        code: 'ERR_BAD_RESPONSE',
        status: 502,
        response: {
          status: 502,
          statusText: 'Bad Gateway',
          headers: { 'content-type': 'application/json' },
          data: { error: 'upstream' },
        },
      });
    });

    it('applies redact keys inside the response snapshot', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        {
          serializeErrorResponse: true,
          redact: ['token'],
        },
        { path: '/' },
        { status: 401, data: { token: 'abc', message: 'nope' } }
      );

      expect(error.toJSON().response).toEqual({
        status: 401,
        data: { token: '[REDACTED ****]', message: 'nope' },
      });
    });

    it('redacts secrets returned from a custom response toJSON()', () => {
      class Body {
        constructor(token) {
          this.token = token;
        }

        toJSON() {
          return { token: this.token, kind: 'body' };
        }
      }

      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['token'] },
        { path: '/' },
        { status: 401, data: new Body('leaked') }
      );

      expect(error.toJSON().response.data).toEqual({
        token: '[REDACTED ****]',
        kind: 'body',
      });
    });

    it('drops cyclic response.data references', () => {
      const data = { value: 'ok' };
      data.self = data;

      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 500, data }
      );

      expect(error.toJSON().response.data).toEqual({ value: 'ok' });
    });

    it('drops cyclic response.data while redacting other keys', () => {
      const data = { token: 'secret', value: 'ok' };
      data.self = data;

      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['token'] },
        { path: '/' },
        { status: 500, data }
      );

      expect(error.toJSON().response.data).toEqual({
        token: '[REDACTED ****]',
        value: 'ok',
      });
    });

    it('redacts the whole response data field when data is listed', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['data'] },
        { path: '/' },
        { status: 400, data: { secret: 'leak' } }
      );

      expect(error.toJSON().response).toEqual({
        status: 400,
        data: '[REDACTED ****]',
      });
    });

    it('redacts response statusText when statusText is listed', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['statusText'] },
        { path: '/' },
        { status: 400, statusText: 'Bad Request' }
      );

      expect(error.toJSON().response.statusText).toBe('[REDACTED ****]');
      expect(error.toJSON().response.status).toBe(400);
    });

    it('redacts the whole response headers field when headers is listed', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['headers'] },
        { path: '/' },
        { status: 400, headers: { Authorization: 'Bearer x' } }
      );

      expect(error.toJSON().response.headers).toBe('[REDACTED ****]');
    });

    it('serializes Set values in response.data as arrays', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 200, data: new Set(['a', 'b']) }
      );

      expect(error.toJSON().response.data).toEqual(['a', 'b']);
    });

    it('filters unsafe keys from response.data objects', () => {
      const data = { safe: 'ok' };
      Object.defineProperty(data, '__proto__', {
        value: { polluted: true },
        enumerable: true,
      });
      data.constructor = { name: 'leak' };
      data.prototype = { leak: true };

      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 400, data }
      );

      expect(error.toJSON().response.data).toEqual({ safe: 'ok' });
    });

    it('does not walk live stream response bodies', () => {
      const stream = {
        pipe: () => stream,
        req: { _header: 'Authorization: Bearer secret-token\r\n' },
      };

      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['Authorization'] },
        { path: '/' },
        { status: 500, data: stream }
      );

      const json = error.toJSON();
      expect(json.response.status).toBe(500);
      expect(Object.prototype.hasOwnProperty.call(json.response, 'data')).toBe(false);
      expect(JSON.stringify(json)).not.toContain('secret-token');
    });

    it('omits axios errors embedded in response.data', () => {
      const inner = new AxiosError('Inner', 'ERR_INNER', { url: '/inner' });
      const outer = new AxiosError(
        'Outer',
        'ERR_OUTER',
        { serializeErrorResponse: true, url: '/outer' },
        { path: '/' },
        { status: 502, data: inner }
      );

      const json = outer.toJSON();
      expect(json.response.status).toBe(502);
      expect(Object.prototype.hasOwnProperty.call(json.response, 'data')).toBe(false);
      expect(() => JSON.stringify(json)).not.toThrow();
    });

    const snapshotOf = (data, config = {}) =>
      new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, ...config },
        { path: '/' },
        { status: 500, data }
      ).toJSON().response;

    const nest = (depth, open, close, leaf = '') =>
      JSON.parse(open.repeat(depth) + leaf + close.repeat(depth));

    it('cuts deeply nested response.data off at the depth limit', () => {
      // Containers at depths 0 to 100 are kept; the value below them is dropped.
      for (const [open, close, leaf, cutOff] of [
        ['[', ']', '', '[null]'],
        ['{"a":', '}', '1', '{}'],
      ]) {
        const response = snapshotOf(nest(10000, open, close, leaf));
        expect(Object.keys(response)).toEqual(['status', 'data']);
        expect(JSON.stringify(response.data)).toBe(open.repeat(100) + cutOff + close.repeat(100));
      }
    });

    it('keeps moderately nested response.data intact', () => {
      const data = nest(50, '{"a":', '}', '1');

      expect(snapshotOf(data)).toEqual({ status: 500, data });
    });

    it('omits response.data nested past the depth limit', () => {
      let depth = 0;
      let node = snapshotOf(nest(1000, '[', ']')).data;
      while (Array.isArray(node)) {
        node = node[0];
        depth++;
      }

      // Arrays at depths 0 to 100 are kept; the element past the limit is null.
      expect(depth).toBe(101);
      expect(node).toBe(null);
    });

    it('expands a custom toJSON result only once, like JSON.stringify', () => {
      class Recursive {
        toJSON() {
          return new Recursive();
        }
      }

      const response = snapshotOf({ value: new Recursive() });
      expect(response.data).toEqual(JSON.parse(JSON.stringify({ value: new Recursive() })));
    });

    it('still expands toJSON on values nested inside a toJSON result', () => {
      class Inner {
        toJSON() {
          return { token: 'leak', kind: 'inner' };
        }
      }

      class Outer {
        toJSON() {
          return { inner: new Inner() };
        }
      }

      expect(snapshotOf(new Outer(), { redact: ['token'] }).data).toEqual({
        inner: { token: '[REDACTED ****]', kind: 'inner' },
      });
    });

    it('expands toJSON hooks on plain objects before redacting', () => {
      const data = {
        visible: 'not serialized',
        toJSON() {
          return { token: 'hook-secret', kind: 'hook' };
        },
      };
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['token'] },
        { path: '/' },
        { status: 500, data }
      );

      const json = error.toJSON();
      expect(json.response.data).toEqual({ token: '[REDACTED ****]', kind: 'hook' });
      expect(JSON.stringify(error)).not.toContain('hook-secret');
    });

    it('drops function values, including toJSON hooks on toJSON results', () => {
      class Body {
        toJSON() {
          return {
            token: 'nested-secret',
            toJSON() {
              return { token: 'hook-secret' };
            },
            callback() {},
          };
        }
      }

      const response = snapshotOf(new Body(), { redact: ['token'] });
      expect(response.data).toEqual({ token: '[REDACTED ****]' });
      expect(JSON.stringify(response)).not.toContain('secret');
    });

    it('reads a toJSON getter once and calls the hook it returned', () => {
      let reads = 0;
      const data = { kind: 'raw' };
      Object.defineProperty(data, 'toJSON', {
        enumerable: false,
        get() {
          reads++;
          return reads === 1 ? () => ({ kind: 'hook' }) : undefined;
        },
      });

      expect(snapshotOf(data).data).toEqual({ kind: 'hook' });
      expect(reads).toBe(1);
    });

    it('omits only the value whose toJSON getter throws', () => {
      const broken = {};
      Object.defineProperty(broken, 'toJSON', {
        get() {
          throw new Error('getter failed');
        },
      });

      expect(snapshotOf({ ok: true, broken }).data).toEqual({ ok: true });
    });

    it('serializes bigint values in response.data as strings', () => {
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 500, data: { id: 12345678901234567890n, ids: [1n] } }
      );

      expect(error.toJSON().response.data).toEqual({ id: '12345678901234567890', ids: ['1'] });
      expect(() => JSON.stringify(error)).not.toThrow();
    });

    it('serializes the fields of a toJSON hook that returns its own object', () => {
      class Body {
        constructor() {
          this.message = 'upstream failed';
          this.token = 'self-secret';
        }

        toJSON() {
          return this;
        }
      }

      expect(snapshotOf(new Body(), { redact: ['token'] }).data).toEqual({
        message: 'upstream failed',
        token: '[REDACTED ****]',
      });
    });

    it('treats a toJSON result that points back at its source as a cycle', () => {
      class Body {
        toJSON() {
          return { ok: true, self: this };
        }
      }

      let response;
      expect(() => {
        response = snapshotOf(new Body());
      }).not.toThrow();
      expect(response.data).toEqual({ ok: true });
    });

    it('omits response.data when reading it throws', () => {
      const data = { safe: 'ok' };
      Object.defineProperty(data, 'broken', {
        enumerable: true,
        get() {
          throw new Error('getter failed');
        },
      });

      let response;
      expect(() => {
        response = snapshotOf(data);
      }).not.toThrow();
      expect(Object.keys(response)).toEqual(['status']);
    });

    it('omits the response snapshot when reading the response throws', () => {
      const response = { data: { ok: true } };
      Object.defineProperty(response, 'statusText', {
        enumerable: true,
        get() {
          throw new Error('getter failed');
        },
      });
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        response
      );

      let json;
      expect(() => {
        json = error.toJSON();
      }).not.toThrow();
      expect(Object.prototype.hasOwnProperty.call(json, 'response')).toBe(false);
    });

    it('omits binary response bodies', () => {
      const bodies = [
        Buffer.from('binary'),
        new ArrayBuffer(8),
        new Uint8Array(8),
        new DataView(new ArrayBuffer(8)),
        new Blob(['binary']),
      ];

      for (const body of bodies) {
        expect(Object.keys(snapshotOf(body))).toEqual(['status']);
        expect(Object.keys(snapshotOf({ nested: body }).data)).toEqual([]);
        expect(snapshotOf([body, 1]).data).toEqual([null, 1]);
      }
    });

    it('omits WHATWG ReadableStream response bodies', () => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue('secret-token');
          controller.close();
        },
      });

      expect(Object.keys(snapshotOf(body))).toEqual(['status']);
    });

    it('snapshots AxiosHeaders response headers and redacts listed headers', () => {
      const headers = AxiosHeaders.from({
        'Content-Type': 'application/json',
        'Set-Cookie': ['sid=secret'],
      });
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true, redact: ['set-cookie'] },
        { path: '/' },
        { status: 401, headers }
      );

      expect(error.toJSON().response).toEqual({
        status: 401,
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie': '[REDACTED ****]',
        },
      });
    });

    it('only serializes the response when the flag is exactly true', () => {
      for (const serializeErrorResponse of ['true', 'false', 1, {}, false, null]) {
        const error = new AxiosError(
          'Boom!',
          'ERR_BAD_RESPONSE',
          { serializeErrorResponse },
          { path: '/' },
          { status: 500, data: { ok: false } }
        );

        expect(error.toJSON().response).toBeUndefined();
      }
    });

    it('ignores an inherited serializeErrorResponse flag', () => {
      const config = Object.create({ serializeErrorResponse: true });
      const error = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        config,
        { path: '/' },
        { status: 500, data: { ok: false } }
      );

      expect(Object.prototype.hasOwnProperty.call(error.toJSON(), 'response')).toBe(false);
    });

    it('returns null-prototype objects with exactly the response fields', () => {
      const response = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        {
          status: 500,
          statusText: 'Internal Server Error',
          headers: { 'content-type': 'application/json' },
          data: { nested: { ok: false }, list: [{ id: 1 }] },
          config: { url: '/' },
          request: { path: '/' },
          extra: 'not copied',
        }
      ).toJSON().response;

      expect(Object.keys(response)).toEqual(['status', 'statusText', 'headers', 'data']);
      expect(Object.getPrototypeOf(response)).toBe(null);
      expect(Object.getPrototypeOf(response.headers)).toBe(null);
      expect(Object.getPrototypeOf(response.data)).toBe(null);
      expect(Object.getPrototypeOf(response.data.nested)).toBe(null);
      expect(Object.getPrototypeOf(response.data.list[0])).toBe(null);
      expect(Array.isArray(response.data.list)).toBe(true);
    });

    it('does not call a polluted Object.prototype.toJSON', () => {
      let calls = 0;
      Object.prototype.toJSON = function () {
        calls++;
        return { polluted: true };
      };

      try {
        const response = snapshotOf(
          { token: 'secret', nested: { value: 1 } },
          { redact: ['token'] }
        );
        expect(calls).toBe(0);
        expect(JSON.parse(JSON.stringify(response.data))).toEqual({
          token: '[REDACTED ****]',
          nested: { value: 1 },
        });
        expect(calls).toBe(0);
      } finally {
        delete Object.prototype.toJSON;
      }
    });

    it('keeps values shared by several properties', () => {
      const shared = { value: 1 };

      expect(snapshotOf({ a: shared, b: shared, list: [shared, shared] }).data).toEqual({
        a: { value: 1 },
        b: { value: 1 },
        list: [{ value: 1 }, { value: 1 }],
      });
    });

    it('matches redact keys case-insensitively in both directions', () => {
      expect(
        snapshotOf({ token: 'a', Token: 'b', TOKEN: 'c', other: 'd' }, { redact: ['ToKeN'] }).data
      ).toEqual({
        token: '[REDACTED ****]',
        Token: '[REDACTED ****]',
        TOKEN: '[REDACTED ****]',
        other: 'd',
      });
    });

    it('omits only the value whose toJSON hook throws', () => {
      const broken = {
        toJSON() {
          throw new Error('hook failed');
        },
      };

      const data = snapshotOf({ ok: true, broken, list: [broken, 1] }).data;
      expect(Object.keys(data)).toEqual(['ok', 'list']);
      expect(data.list).toEqual([null, 1]);
    });

    it('never redacts response status, which the error already exposes', () => {
      const error = new AxiosError(
        'Request failed with status code 401',
        'ERR_BAD_REQUEST',
        { serializeErrorResponse: true, redact: ['status'] },
        { path: '/' },
        { status: 401, statusText: 'Unauthorized' }
      );

      const json = error.toJSON();
      expect(json.status).toBe(401);
      expect(json.response.status).toBe(401);
      expect(json.response.statusText).toBe('Unauthorized');
    });

    it('keeps a response body that only looks like an axios error', () => {
      const data = { isAxiosError: true, message: 'from the server' };

      expect(snapshotOf(data).data).toEqual(data);
    });

    it('omits errors from another axios copy embedded in response.data', () => {
      const foreign = Object.assign(new Error('foreign'), {
        isAxiosError: true,
        config: { url: '/foreign' },
      });

      const data = snapshotOf({ ok: true, foreign, list: [foreign] }).data;
      expect(Object.keys(data)).toEqual(['ok', 'list']);
      expect(data.list).toEqual([null]);
    });

    it('omits axios errors from another realm embedded in response.data', () => {
      const foreign = vm.runInNewContext(`
        const error = new Error('foreign');
        error.isAxiosError = true;
        error.config = { headers: { Authorization: 'Bearer realm-secret' } };
        error.toJSON = function () {
          return { config: this.config };
        };
        error;
      `);
      expect(foreign instanceof Error).toBe(false);

      const data = snapshotOf({ ok: true, foreign, list: [foreign] }).data;
      expect(Object.keys(data)).toEqual(['ok', 'list']);
      expect(data.list).toEqual([null]);
      expect(JSON.stringify(data)).not.toContain('realm-secret');

      const lookalike = vm.runInNewContext(`({ isAxiosError: true, message: 'from the server' })`);
      expect(snapshotOf({ lookalike }).data).toEqual({
        lookalike: { isAxiosError: true, message: 'from the server' },
      });
    });

    it('walks array indices without calling an overridden forEach', () => {
      const silent = [1, 2, 3];
      silent.forEach = () => {};
      const throwing = [4, , 6];
      throwing.forEach = () => {
        throw new Error('forEach failed');
      };

      const data = snapshotOf({ silent, throwing }).data;
      expect(data.silent).toEqual([1, 2, 3]);
      expect(data.throwing).toHaveLength(3);
      expect(data.throwing[1]).toBe(null);
      expect(JSON.stringify(data)).toBe('{"silent":[1,2,3],"throwing":[4,null,6]}');
    });

    it('does not call a polluted Array.prototype.toJSON on response or snapshot arrays', () => {
      let calls = 0;
      Array.prototype.toJSON = function () {
        calls++;
        return 'polluted';
      };

      try {
        const response = snapshotOf(
          { list: [1, { token: 'secret' }], set: new Set([2]) },
          {
            redact: ['token'],
          }
        );
        expect(calls).toBe(0);
        expect(Array.isArray(response.data.list)).toBe(true);
        expect(Object.keys(response.data.list)).toEqual(['0', '1']);
        expect(JSON.stringify(response.data)).toBe(
          '{"list":[1,{"token":"[REDACTED ****]"}],"set":[2]}'
        );
        expect(calls).toBe(0);
      } finally {
        delete Array.prototype.toJSON;
      }
    });

    it('turns dropped array elements into null like JSON.stringify', () => {
      const cyclic = [];
      const fn = () => {};
      const sym = Symbol('s');
      cyclic.push(1, cyclic, 2);

      const data = [1, undefined, fn, sym, 2];
      expect(snapshotOf(data).data).toEqual([1, null, null, null, 2]);
      expect(JSON.stringify(snapshotOf(data).data)).toBe(JSON.stringify(data));
      expect(snapshotOf([1, undefined]).data).toEqual([1, null]);
      expect(snapshotOf(cyclic).data).toEqual([1, null, 2]);
      expect(snapshotOf(new Set([1, fn, 2])).data).toEqual([1, null, 2]);
    });

    it('turns array holes into null like JSON.stringify', () => {
      const data = [1, , 3];
      const snapshot = snapshotOf(data).data;

      expect(snapshot).toHaveLength(3);
      expect(Object.prototype.hasOwnProperty.call(snapshot, 1)).toBe(true);
      expect(snapshot[1]).toBe(null);
      expect(JSON.stringify(snapshot)).toBe('[1,null,3]');
    });

    it('ignores values and setters a polluted Array.prototype adds at an index', () => {
      Object.defineProperty(Array.prototype, 1, {
        configurable: true,
        get() {
          return 'polluted';
        },
        set() {},
      });

      try {
        const child = {};
        child.grandchild = { back: child };

        const data = snapshotOf({ holes: [1, , 3], set: new Set(['a', 'b']), child }).data;
        expect(JSON.stringify(data)).toBe(
          '{"holes":[1,null,3],"set":["a","b"],"child":{"grandchild":{}}}'
        );
      } finally {
        delete Array.prototype[1];
      }
    });

    it('redacts array and Set entries whose index is listed in redact', () => {
      const data = snapshotOf(
        { list: ['secret', 'public'], set: new Set(['secret', 'public']), obj: { 0: 'secret' } },
        { redact: ['0'] }
      ).data;

      expect(data).toEqual({
        list: ['[REDACTED ****]', 'public'],
        set: ['[REDACTED ****]', 'public'],
        obj: { 0: '[REDACTED ****]' },
      });
    });

    it('leaves out a response that cannot be read instead of throwing', () => {
      const error = new AxiosError('Boom!', 'ERR_BAD_RESPONSE', { serializeErrorResponse: true });
      Object.defineProperty(error, 'response', {
        get() {
          throw new Error('response getter failed');
        },
      });

      let json;
      expect(() => {
        json = error.toJSON();
      }).not.toThrow();
      expect(json.message).toBe('Boom!');
      expect(Object.prototype.hasOwnProperty.call(json, 'response')).toBe(false);
    });

    it('drops symbol values and symbol keys', () => {
      const data = { ok: true, sym: Symbol('value'), [Symbol('key')]: 'hidden' };

      const snapshot = snapshotOf(data).data;
      expect(Object.keys(snapshot)).toEqual(['ok']);
      expect(Object.getOwnPropertySymbols(snapshot)).toEqual([]);
    });

    it('passes the property key to toJSON hooks like JSON.stringify', () => {
      const keys = [];
      const hook = {
        toJSON(key) {
          keys.push(key);
          return key;
        },
      };

      const response = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 500, headers: hook, data: { field: hook, list: [hook] } }
      ).toJSON().response;

      expect(keys).toEqual(['headers', 'field', '0']);
      expect(response.headers).toBe('headers');
      expect(response.data).toEqual({ field: 'field', list: ['0'] });

      keys.length = 0;
      snapshotOf(hook);
      expect(keys).toEqual(['data']);
    });

    it('serializes AxiosHeaders like JSON.stringify does', () => {
      const headers = AxiosHeaders.from({
        'Content-Type': 'application/json',
        'Set-Cookie': ['a=1', 'b=2'],
      });
      const response = new AxiosError(
        'Boom!',
        'ERR_BAD_RESPONSE',
        { serializeErrorResponse: true },
        { path: '/' },
        { status: 401, headers }
      ).toJSON().response;

      expect(JSON.parse(JSON.stringify(response.headers))).toEqual(
        JSON.parse(JSON.stringify({ headers }).slice('{"headers":'.length, -1))
      );
      expect(response.headers['Set-Cookie']).toBe('a=1, b=2');
    });

    it('unwraps boxed primitives like JSON.stringify', () => {
      const data = {
        number: new Number(1),
        string: new String('text'),
        boolean: new Boolean(false),
        bigint: Object(5n),
      };

      expect(snapshotOf(data).data).toEqual({
        number: 1,
        string: 'text',
        boolean: false,
        bigint: '5',
      });

      const spoofed = { [Symbol.toStringTag]: 'Number', value: 1 };
      expect(snapshotOf(spoofed).data).toEqual({ value: 1 });
    });

    it('iterates Set subclasses with the built-in Set iterator', () => {
      class EndlessSet extends Set {
        *[Symbol.iterator]() {
          for (;;) yield 'forever';
        }

        values() {
          return this[Symbol.iterator]();
        }
      }

      expect(snapshotOf(new EndlessSet(['a', 'b'])).data).toEqual(['a', 'b']);
    });
  });

  describe('serializeErrorResponse with a real request', () => {
    it('serializes an http error response inherited from instance defaults', async () => {
      const server = await startHTTPServer((req, res) => {
        res.writeHead(401, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'sid=session-secret; HttpOnly',
          Connection: 'close',
        });
        res.end(JSON.stringify({ error: 'nope', token: 'body-secret' }));
      });
      let streamError;

      try {
        const instance = axios.create({
          baseURL: `http://localhost:${server.address().port}`,
          serializeErrorResponse: true,
          redact: ['token', 'set-cookie', 'Authorization'],
          headers: { Authorization: 'Bearer request-secret' },
        });

        const error = await instance.get('/').catch((err) => err);
        expect(error).toBeInstanceOf(AxiosError);
        expect(error.code).toBe(AxiosError.ERR_BAD_REQUEST);
        expect(error.response).toBeDefined();

        const json = error.toJSON();
        expect(json.response.status).toBe(401);
        expect(json.response.headers['set-cookie']).toBe('[REDACTED ****]');
        expect(json.response.data).toEqual({ error: 'nope', token: '[REDACTED ****]' });
        expect(json.response.config).toBeUndefined();
        expect(json.response.request).toBeUndefined();

        const text = JSON.stringify(error);
        expect(text).not.toContain('session-secret');
        expect(text).not.toContain('body-secret');
        expect(text).not.toContain('request-secret');

        streamError = await instance.get('/', { responseType: 'stream' }).catch((err) => err);
        expect(streamError.code).toBe(AxiosError.ERR_BAD_REQUEST);
        expect(streamError.response).toBeDefined();

        const streamJSON = streamError.toJSON();
        expect(streamJSON.response.status).toBe(401);
        expect(Object.prototype.hasOwnProperty.call(streamJSON.response, 'data')).toBe(false);
        expect(JSON.stringify(streamError)).not.toContain('request-secret');
      } finally {
        const body = streamError && streamError.response && streamError.response.data;
        body && typeof body.destroy === 'function' && body.destroy();
        await stopHTTPServer(server);
      }
    });

    it('rejects a non-boolean serializeErrorResponse option', async () => {
      const adapter = () => Promise.reject(new Error('adapter should not run'));

      for (const serializeErrorResponse of ['yes', null, 1]) {
        const error = await axios.get('/', { adapter, serializeErrorResponse }).catch((err) => err);

        expect(error).toBeInstanceOf(AxiosError);
        expect(error.code).toBe(AxiosError.ERR_BAD_OPTION_VALUE);
        expect(error.message).toBe('option serializeErrorResponse must be a boolean');
      }
    });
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
      const loggerWalk = () => JSON.stringify(Object.fromEntries(Object.entries(axiosError)));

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
    expect(Object.entries(error).find(([key]) => key === 'message')?.[1]).toBe(
      'Test error message'
    );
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
});

import { describe, it, expect } from 'vitest';
import { inspect } from 'node:util';
import { isNativeError } from 'node:util/types';
import vm from 'node:vm';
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

    it('serializes Sets from another realm as arrays of their values', () => {
      const foreign = vm.runInNewContext(`new Set(['a', { token: 'secret' }, 'c'])`);
      expect(foreign instanceof Set).toBe(false);

      expect(snapshotOf({ foreign }).data).toEqual({ foreign: ['a', { token: 'secret' }, 'c'] });
      expect(snapshotOf({ foreign }, { redact: ['token', '2'] }).data).toEqual({
        foreign: ['a', { token: '[REDACTED ****]' }, '[REDACTED ****]'],
      });
    });

    it('serializes objects that only claim to be a Set by their fields', () => {
      const spoofed = { [Symbol.toStringTag]: 'Set', size: 2 };
      expect(snapshotOf({ spoofed }).data).toEqual({ spoofed: { size: 2 } });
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

  describe('util.inspect redaction via config.redact (issue #11702)', () => {
    const CUSTOM_INSPECT = Symbol.for('nodejs.util.inspect.custom');

    it('prints identically to default Error inspection when redact is unset or empty', () => {
      const customChild = {
        [CUSTOM_INSPECT]() {
          return '<custom-child>';
        },
      };

      for (const extra of [{}, { redact: [] }, { redact: false }, { redact: null }]) {
        const config = {
          url: '/api',
          headers: { Authorization: 'Bearer visible-token' },
          customChild,
          ...extra,
        };
        const request = { _currentRequest: { _header: 'Authorization: Bearer visible-token\r\n' } };
        const error = new AxiosError('Boom', 'ERR_TEST', config, request);

        const output = inspect(error);

        expect(output).toContain('AxiosError: Boom');
        expect(output).toContain('Bearer visible-token');
        expect(output).toContain('request:');
        expect(output).toContain('<custom-child>');
      }
    });

    it('ignores an inherited redact property when inspecting', () => {
      const proto = {};
      Object.defineProperty(proto, 'redact', {
        get() {
          throw new Error('inherited redact getter should not run');
        },
      });
      const config = Object.create(proto);
      config.headers = { Authorization: 'Bearer visible-token' };
      const error = new AxiosError('Boom', 'ERR_TEST', config, { path: '/raw' });

      const output = inspect(error);

      expect(output).toContain('Bearer visible-token');
      expect(output).toContain('request:');
    });

    it('masks matching config keys and omits request when redact is set', () => {
      const headers = new AxiosHeaders();
      headers.set('Authorization', 'Bearer secret-token');
      headers.set('X-Trace', 'trace-123');

      const config = {
        url: 'https://example.com/api',
        headers,
        auth: { username: 'alice', password: 'secret-password' },
        proxy: { host: 'proxy.local', port: 8080, auth: { username: 'pu', password: 'proxy-secret' } },
        httpAgent: new http.Agent(),
        redact: ['authorization', 'password'],
      };
      const request = {
        _currentRequest: {
          _header: 'GET /api HTTP/1.1\r\nAuthorization: Bearer secret-token\r\n\r\n',
        },
      };
      const error = new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, request);

      const output = inspect(error, { depth: 10 });

      expect(output).toContain('AxiosError: Request failed');
      expect(output).toContain("code: 'ERR_BAD_REQUEST'");
      expect(output).toContain("Authorization: '[REDACTED ****]'");
      expect(output).toContain("'X-Trace': 'trace-123'");
      expect(output).toContain("password: '[REDACTED ****]'");
      expect(output).toContain("httpAgent: '[Agent]'");
      expect(output).not.toContain('secret-token');
      expect(output).not.toContain('secret-password');
      expect(output).not.toContain('proxy-secret');
      expect(output).not.toContain('_currentRequest');
      expect(output).not.toContain('request:');

      // Does not mutate original error, config, headers, or request in place
      expect(error.config).toBe(config);
      expect(error.request).toBe(request);
      expect(headers.get('Authorization')).toBe('Bearer secret-token');
      expect(config.auth.password).toBe('secret-password');
    });

    it('hides secrets from both config and raw Node request on a real HTTP connection error', async () => {
      const server = await startHTTPServer((req, res) => {
        res.end('ok');
      });
      const { port } = server.address();
      await stopHTTPServer(server);

      const error = await axios
        .post(
          `http://127.0.0.1:${port}/`,
          {},
          {
            headers: { Authorization: 'Bearer real-connrefused-token' },
            redact: ['authorization'],
          }
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(AxiosError);
      expect(error.request).toBeDefined();

      const inspected = inspect(error, { depth: 10 });

      expect(inspected).toContain('[REDACTED ****]');
      expect(inspected).not.toContain('real-connrefused-token');
      expect(inspected).not.toContain('_currentRequest');
      // Original error keeps live request & config untouched
      expect(error.config.headers.get('Authorization')).toBe('Bearer real-connrefused-token');
    });

    it('redacts response headers/data and omits response.config/response.request on HTTP 401 errors', async () => {
      const server = await startHTTPServer((req, res) => {
        res.statusCode = 401;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Set-Cookie', 'sid=cookie-secret-value');
        res.end(JSON.stringify({ token: 'body-secret-value', detail: 'unauthorized' }));
      });

      try {
        const { port } = server.address();
        const error = await axios
          .get(`http://127.0.0.1:${port}/protected`, {
            headers: { Authorization: 'Bearer http-401-secret' },
            redact: ['authorization', 'set-cookie', 'token'],
          })
          .catch((err) => err);

        expect(error).toBeInstanceOf(AxiosError);
        expect(error.status).toBe(401);
        expect(error.response).toBeDefined();
        expect(error.response.request).toBeDefined();
        expect(error.response.config).toBeDefined();

        const inspected = inspect(error, { depth: 10 });

        expect(inspected).toContain('AxiosError: Request failed with status code 401');
        expect(inspected).toContain('status: 401');
        expect(inspected).toContain("detail: 'unauthorized'");
        expect(inspected).toContain('[REDACTED ****]');
        expect(inspected).not.toContain('http-401-secret');
        expect(inspected).not.toContain('cookie-secret-value');
        expect(inspected).not.toContain('body-secret-value');
        expect(inspected).not.toContain('_currentRequest');

        // Original response & config are not mutated
        expect(error.config.headers.get('Authorization')).toBe('Bearer http-401-secret');
        expect(error.response.data.token).toBe('body-secret-value');
      } finally {
        await stopHTTPServer(server);
      }
    });

    it('preserves cause, stack, name, and customProps for AxiosError.from()', () => {
      const cause = new TypeError('socket hang up');
      const error = AxiosError.from(
        cause,
        'ECONNRESET',
        { headers: { Authorization: 'Bearer from-secret' }, redact: ['authorization'] },
        { _header: 'Authorization: Bearer from-secret' },
        undefined,
        { extraTag: 'keep-me', authorization: 'top-level-secret' }
      );

      const inspected = inspect(error);

      expect(error.name).toBe('TypeError');
      expect(inspected).toContain('AxiosError [TypeError]: socket hang up');
      expect(inspected).toContain('at AxiosError.from');
      expect(inspected).toContain('Caused by: TypeError: socket hang up');
      expect(error[CUSTOM_INSPECT]().stack).toBe(error.stack);
      expect(inspected).toContain('[cause]: TypeError: socket hang up');
      expect(inspected).toContain("code: 'ECONNRESET'");
      expect(inspected).toContain("extraTag: 'keep-me'");
      expect(inspected).toContain("authorization: '[REDACTED ****]'");
      expect(inspected).not.toContain('from-secret');
      expect(inspected).not.toContain('top-level-secret');
      expect(inspected).not.toContain('_header');
    });

    it('handles depth < 0 and nested inspection cleanly without leaking secrets', () => {
      const error = new AxiosError(
        'Boom',
        'ERR_TEST',
        { headers: { Authorization: 'Bearer depth-secret' }, redact: ['authorization'] },
        { _header: 'Authorization: Bearer depth-secret' }
      );

      const shallow = inspect(error, { depth: -1 });
      const nested = inspect({ a: { b: error } }, { depth: 1 });

      expect(shallow).toBe('[AxiosError]');
      expect(nested).toContain('[AxiosError]');
      expect(shallow).not.toContain('depth-secret');
      expect(nested).not.toContain('depth-secret');
    });

    it('handles null/undefined config, throwing getters, and circular references safely', () => {
      // null/undefined config
      expect(inspect(new AxiosError('No config', 'ERR_TEST', null))).toContain(
        'AxiosError: No config'
      );
      expect(inspect(new AxiosError('Undef config', 'ERR_TEST', undefined))).toContain(
        'AxiosError: Undef config'
      );

      // Throwing config getter on error
      const throwingConfigErr = new AxiosError('Throwing config', 'ERR_TEST');
      Object.defineProperty(throwingConfigErr, 'config', {
        enumerable: true,
        get() {
          throw new Error('config getter exploded');
        },
      });
      expect(() => inspect(throwingConfigErr)).not.toThrow();

      // Throwing getter on a redacted key inside config must not be invoked
      const redactedGetterConfig = { redact: ['secret'] };
      Object.defineProperty(redactedGetterConfig, 'secret', {
        enumerable: true,
        get() {
          throw new Error('redacted getter must not run');
        },
      });
      const redactedGetterErr = new AxiosError('Redacted getter', 'ERR_TEST', redactedGetterConfig);
      expect(inspect(redactedGetterErr)).toContain("secret: '[REDACTED ****]'");

      // Throwing getter on a non-redacted key inside config must NOT leak unredacted secrets
      const brokenConfig = {
        headers: { Authorization: 'Bearer must-not-leak' },
        redact: ['authorization'],
      };
      Object.defineProperty(brokenConfig, 'broken', {
        enumerable: true,
        get() {
          throw new Error('non-redacted getter failed');
        },
      });
      const brokenErr = new AxiosError('Broken config', 'ERR_TEST', brokenConfig, {
        _header: 'Authorization: Bearer must-not-leak',
      });
      const brokenOut = inspect(brokenErr);
      expect(brokenOut).toContain('AxiosError: Broken config');
      expect(brokenOut).not.toContain('must-not-leak');

      // Circular references: error.self, indirect owner cycle, circular config, circular cause
      const cyclicConfig = {
        headers: { Authorization: 'Bearer cycle-secret' },
        redact: ['authorization'],
      };
      cyclicConfig.self = cyclicConfig;
      const cyclicErr = new AxiosError('Cyclic', 'ERR_TEST', cyclicConfig, {
        _header: 'Authorization: Bearer cycle-secret',
      });
      cyclicErr.self = cyclicErr;
      const owner = { err: cyclicErr };
      cyclicErr.owner = owner;
      Object.defineProperty(cyclicErr, 'cause', {
        value: cyclicErr,
        enumerable: false,
        configurable: true,
      });

      const cyclicOut = inspect(cyclicErr);
      expect(cyclicOut).toContain('[Circular');
      expect(cyclicOut).toContain('[REDACTED ****]');
      expect(cyclicOut).not.toContain('cycle-secret');
      expect(inspect(owner)).not.toContain('cycle-secret');
    });

    it('supports direct invocation of the custom inspect method without arguments', () => {
      const error = new AxiosError(
        'Direct call',
        'ERR_TEST',
        { headers: { Authorization: 'Bearer direct-secret' }, redact: ['authorization'] },
        { _header: 'Authorization: Bearer direct-secret' }
      );

      const result = error[CUSTOM_INSPECT]();
      expect(result).toBeInstanceOf(AxiosError);
      expect(result.request).toBeUndefined();
      expect(result.config.headers.Authorization).toBe('[REDACTED ****]');
      expect(inspect(result)).not.toContain('direct-secret');
    });

    it('redacts response as a whole when response is listed in redact without invoking its getter', () => {
      const error = new AxiosError('Boom', 'ERR_BAD_REQUEST', { redact: ['response'] });
      Object.defineProperty(error, 'response', {
        enumerable: true,
        get() {
          throw new Error('response getter must not run');
        },
      });

      const output = inspect(error);
      expect(output).toContain("response: '[REDACTED ****]'");
    });

    it('redacts config as a whole when config is listed in redact', () => {
      const config = {
        url: 'https://example.com/secret',
        headers: { Authorization: 'Bearer config-whole-secret' },
        auth: { username: 'alice', password: 'config-whole-password' },
        redact: ['config'],
      };
      const error = new AxiosError('Boom', 'ERR_BAD_REQUEST', config, {
        _header: 'Authorization: Bearer config-whole-secret',
      });

      const output = inspect(error, { depth: 10 });

      expect(output).toContain("config: '[REDACTED ****]'");
      expect(output).not.toContain('config-whole-secret');
      expect(output).not.toContain('config-whole-password');
      expect(output).not.toContain('_header');
      expect(error.config).toBe(config);
    });

    it('sanitizes error.cause chains, nested AxiosError causes, and supports redact: ["cause"]', () => {
      // Nested cause chain with headers, secret fields, request, and inner AxiosError without redact
      const innerAxios = new AxiosError(
        'Inner axios failure',
        'ERR_BAD_REQUEST',
        { headers: { Authorization: 'Bearer inner-axios-secret' } },
        { _currentRequest: { _header: 'Authorization: Bearer inner-axios-secret' } }
      );
      const cause = new Error('upstream failure');
      cause.authorization = 'Bearer cause-direct-secret';
      cause.headers = { Authorization: 'Bearer cause-header-secret', 'X-Safe': 'ok' };
      cause.request = {
        _currentRequest: { _header: 'Authorization: Bearer cause-req-secret' },
      };
      Object.defineProperty(cause, 'cause', {
        value: innerAxios,
        enumerable: false,
        configurable: true,
      });

      const error = AxiosError.from(
        cause,
        'ERR_NETWORK',
        { headers: { Authorization: 'Bearer outer-secret' }, redact: ['authorization'] },
        { _currentRequest: { _header: 'Authorization: Bearer outer-secret' } }
      );

      const output = inspect(error, { depth: 10 });

      expect(output).toContain('upstream failure');
      expect(output).toContain('Inner axios failure');
      expect(output).toContain("'X-Safe': 'ok'");
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).toContain("Authorization: '[REDACTED ****]'");
      expect(output).not.toContain('cause-direct-secret');
      expect(output).not.toContain('cause-header-secret');
      expect(output).not.toContain('cause-req-secret');
      expect(output).not.toContain('inner-axios-secret');
      expect(output).not.toContain('outer-secret');
      expect(output).not.toContain('_currentRequest');

      // Live cause is never mutated
      expect(cause.authorization).toBe('Bearer cause-direct-secret');
      expect(cause.headers.Authorization).toBe('Bearer cause-header-secret');
      expect(cause.request).toBeDefined();

      // redact: ['cause'] masks cause without invoking its getter
      const maskedCauseErr = new AxiosError('Masked cause', 'ERR_TEST', { redact: ['cause'] });
      Object.defineProperty(maskedCauseErr, 'cause', {
        enumerable: false,
        get() {
          throw new Error('cause getter must not run');
        },
      });
      expect(inspect(maskedCauseErr)).toContain("[cause]: '[REDACTED ****]'");
    });

    it('recursively sanitizes nested request refs, redacted keys, and cycles in custom properties', () => {
      const request = {
        _currentRequest: { _header: 'Authorization: Bearer nested-req-secret' },
      };
      const responseRequest = {
        _currentRequest: { _header: 'Authorization: Bearer nested-res-req-secret' },
      };
      const config = {
        headers: { Authorization: 'Bearer nested-cfg-secret' },
        redact: ['authorization'],
      };
      const response = {
        status: 401,
        request: responseRequest,
        config,
      };

      const error = new AxiosError('Custom props', 'ERR_BAD_REQUEST', config, request, response);
      const context = {
        request,
        resReq: responseRequest,
        authorization: 'Bearer context-secret',
        nested: [request, responseRequest, 'keep-me'],
        safe: 'visible',
      };
      context.self = context;
      context.err = error;
      error.context = context;

      const output = inspect(error, { depth: 10 });

      expect(output).toContain("safe: 'visible'");
      expect(output).toContain("'keep-me'");
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).toContain('[Circular');
      expect(output).not.toContain('nested-req-secret');
      expect(output).not.toContain('nested-res-req-secret');
      expect(output).not.toContain('nested-cfg-secret');
      expect(output).not.toContain('context-secret');
      expect(output).not.toContain('_currentRequest');

      // Live custom property is not mutated
      expect(error.context.request).toBe(request);
      expect(error.context.authorization).toBe('Bearer context-secret');
      expect(error.context.nested).toEqual([request, responseRequest, 'keep-me']);
    });

    it('combines inner and outer redact keys for nested AxiosErrors without affecting outer siblings', () => {
      const inner = new AxiosError(
        'Inner failure',
        'ERR_BAD_REQUEST',
        {
          headers: { Authorization: 'Bearer inner-auth-secret' },
          auth: { username: 'bob', password: 'inner-password-secret' },
          redact: ['password'],
        },
        { _currentRequest: { _header: 'Authorization: Bearer inner-auth-secret' } }
      );
      const outer = AxiosError.from(
        inner,
        'ERR_NETWORK',
        {
          headers: { Authorization: 'Bearer outer-auth-secret' },
          redact: ['authorization'],
        },
        { _currentRequest: { _header: 'Authorization: Bearer outer-auth-secret' } },
        undefined,
        { sibling: { password: 'outer-sibling-visible' } }
      );

      const output = inspect(outer, { depth: 10 });

      expect(output).toContain("password: '[REDACTED ****]'");
      expect(output).toContain("Authorization: '[REDACTED ****]'");
      expect(output).toContain("password: 'outer-sibling-visible'");
      expect(output).not.toContain('inner-auth-secret');
      expect(output).not.toContain('inner-password-secret');
      expect(output).not.toContain('outer-auth-secret');
      expect(output).not.toContain('_currentRequest');
    });

    it('sanitizes URLSearchParams entries without mutating the original', () => {
      const params = new URLSearchParams([
        ['token', 'secret-val'],
        ['page', '1'],
      ]);
      const error = new AxiosError('Params error', 'ERR_TEST', { redact: ['token'] });
      error.query = params;

      const output = inspect(error, { depth: 10 });

      expect(output).toContain('URLSearchParams');
      expect(output).toContain("'token' => '[REDACTED ****]'");
      expect(output).toContain("'page' => '1'");
      expect(output).not.toContain('secret-val');
      expect(params.get('token')).toBe('secret-val');
    });

    it('preserves and sanitizes Map and Set values without mutating originals', () => {
      const request = { _currentRequest: { _header: 'Authorization: Bearer coll-req-secret' } };
      const map = new Map([
        ['safeKey', 'safeValue'],
        ['authorization', 'Bearer map-secret'],
        ['reqRef', request],
      ]);
      const set = new Set(['keep-item', { authorization: 'Bearer set-secret', ok: true }, request]);

      const error = new AxiosError(
        'Collection error',
        'ERR_TEST',
        { redact: ['authorization'] },
        request
      );
      error.metaMap = map;
      error.metaSet = set;

      const output = inspect(error, { depth: 10 });

      expect(output).toContain('Map(');
      expect(output).toContain("'safeKey' => 'safeValue'");
      expect(output).toContain("'authorization' => '[REDACTED ****]'");
      expect(output).toContain('Set(');
      expect(output).toContain("'keep-item'");
      expect(output).toContain('ok: true');
      expect(output).not.toContain('map-secret');
      expect(output).not.toContain('set-secret');
      expect(output).not.toContain('coll-req-secret');
      expect(output).not.toContain('_currentRequest');

      // Originals are untouched
      expect(map.get('authorization')).toBe('Bearer map-secret');
      expect(map.get('reqRef')).toBe(request);
      expect(set.has(request)).toBe(true);
    });

    it('bounds large dense and huge sparse arrays quickly without leaking secrets', () => {
      const dense = new Array(50000).fill('item');
      dense[0] = { authorization: 'Bearer dense-secret', ok: 1 };

      const sparse = [];
      sparse[0] = { authorization: 'Bearer sparse-head-secret' };
      sparse[10000000] = 'tail';

      const error = new AxiosError('Array bounds', 'ERR_TEST', { redact: ['authorization'] });
      error.dense = dense;
      error.sparse = sparse;

      const start = Date.now();
      const output = inspect(error, { depth: 10, maxArrayLength: 5 });
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(2000);
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).not.toContain('dense-secret');
      expect(output).not.toContain('sparse-head-secret');
      expect(output).not.toContain('tail');
    });

    it('handles a throwing Proxy on error.response without crashing util.inspect', () => {
      const hostileResponse = new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new Error('hostile response descriptor trap');
          },
          get() {
            throw new Error('hostile response get trap');
          },
        }
      );
      const error = new AxiosError(
        'Proxy response',
        'ERR_BAD_RESPONSE',
        { headers: { Authorization: 'Bearer proxy-res-secret' }, redact: ['authorization'] },
        { _header: 'Authorization: Bearer proxy-res-secret' },
        { status: 500 }
      );
      error.response = hostileResponse;

      let output;
      expect(() => {
        output = inspect(error, { depth: 10 });
      }).not.toThrow();
      expect(output).toContain('AxiosError: Proxy response');
      expect(output).toContain("Authorization: '[REDACTED ****]'");
      expect(output).not.toContain('proxy-res-secret');
    });

    it('sanitizes custom enumerable properties attached to Date, URL, and Buffer leaves', () => {
      const date = new Date('2026-01-01T00:00:00.000Z');
      date.authorization = 'Bearer date-leaf-secret';
      date.note = 'date-ok';

      const urlObj = new URL('https://example.com/path');
      urlObj.authorization = 'Bearer url-leaf-secret';
      urlObj.note = 'url-ok';

      const buf = Buffer.from('hello');
      buf.authorization = 'Bearer buf-leaf-secret';
      buf.note = 'buf-ok';

      const error = new AxiosError('Leaf props', 'ERR_TEST', { redact: ['authorization'] });
      error.date = date;
      error.urlObj = urlObj;
      error.buf = buf;

      const output = inspect(error, { depth: 10 });
      const view = error[CUSTOM_INSPECT]();

      expect(output).toContain('2026-01-01T00:00:00.000Z');
      expect(output).toContain("note: 'date-ok'");
      expect(output).toContain('https://example.com/path');
      expect(view.urlObj.authorization).toBe('[REDACTED ****]');
      expect(view.urlObj.note).toBe('url-ok');
      expect(output).toContain("note: 'buf-ok'");
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).not.toContain('date-leaf-secret');
      expect(output).not.toContain('url-leaf-secret');
      expect(output).not.toContain('buf-leaf-secret');

      // Originals are not mutated
      expect(date.authorization).toBe('Bearer date-leaf-secret');
      expect(urlObj.authorization).toBe('Bearer url-leaf-secret');
      expect(buf.authorization).toBe('Bearer buf-leaf-secret');
    });

    it('does not over-read a partial cross-realm DataView and redacts its custom properties', () => {
      const view = vm.runInNewContext(`
        const backing = new ArrayBuffer(12);
        const bytes = new Uint8Array(backing);
        bytes.set([0xde, 0xad, 0xbe, 0xef, 0x11, 0x22, 0x33, 0x44, 0xca, 0xfe, 0xba, 0xbe]);
        const dv = new DataView(backing, 4, 4);
        dv.authorization = 'Bearer cross-realm-dv-secret';
        dv.note = 'dv-ok';
        dv;
      `);

      const error = new AxiosError('Cross-realm DataView', 'ERR_TEST', {
        redact: ['authorization'],
      });
      error.slice = view;

      const inspectedView = error[CUSTOM_INSPECT]();
      const output = inspect(error, { depth: 10 });

      expect(inspectedView.slice).toBeInstanceOf(DataView);
      expect(inspectedView.slice.byteOffset).toBe(4);
      expect(inspectedView.slice.byteLength).toBe(4);
      expect(inspectedView.slice.buffer).toBe(view.buffer);
      expect(inspectedView.slice.getUint32(0)).toBe(0x11223344);
      expect(() => inspectedView.slice.getUint8(4)).toThrow(RangeError);
      expect(inspectedView.slice.authorization).toBe('[REDACTED ****]');
      expect(inspectedView.slice.note).toBe('dv-ok');

      expect(output).toContain('[byteLength]: 4');
      expect(output).toContain('[byteOffset]: 4');
      expect(output).not.toContain('[byteLength]: 8');
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).toContain("note: 'dv-ok'");
      expect(output).not.toContain('cross-realm-dv-secret');

      // Live DataView is not mutated
      expect(view.authorization).toBe('Bearer cross-realm-dv-secret');
      expect(view.byteOffset).toBe(4);
      expect(view.byteLength).toBe(4);
    });

    it('bounds ArrayBuffer cloning when inspecting large ArrayBuffers with custom properties', () => {
      const largeBuf = new ArrayBuffer(4 * 1024 * 1024);
      new Uint8Array(largeBuf, 0, 4).set([0xaa, 0xbb, 0xcc, 0xdd]);
      largeBuf.authorization = 'Bearer large-ab-secret';
      largeBuf.note = 'ab-ok';

      const error = new AxiosError('Large ArrayBuffer', 'ERR_TEST', {
        redact: ['authorization'],
      });
      error.payload = largeBuf;

      const start = Date.now();
      const inspectedView = error[CUSTOM_INSPECT](10, { maxArrayLength: Infinity });
      const output = inspect(error, { depth: 10, maxArrayLength: Infinity });
      const elapsed = Date.now() - start;

      expect(elapsed).toBeLessThan(2000);
      expect(inspectedView.payload).toBeInstanceOf(ArrayBuffer);
      expect(inspectedView.payload.byteLength).toBeLessThanOrEqual(256);
      expect(inspectedView.payload.byteLength).toBeGreaterThan(0);
      expect(new Uint8Array(inspectedView.payload, 0, 4)).toEqual(
        new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd])
      );
      expect(inspectedView.payload.authorization).toBe('[REDACTED ****]');
      expect(inspectedView.payload.note).toBe('ab-ok');

      expect(output).toContain('ArrayBuffer');
      expect(output).toContain("authorization: '[REDACTED ****]'");
      expect(output).toContain("note: 'ab-ok'");
      expect(output).not.toContain('large-ab-secret');

      // Live ArrayBuffer is not mutated
      expect(largeBuf.byteLength).toBe(4 * 1024 * 1024);
      expect(largeBuf.authorization).toBe('Bearer large-ab-secret');
    });
  });
});

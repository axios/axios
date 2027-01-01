import { describe, it } from 'vitest';
import assert from 'assert';
import axios from '../../index.js';
import Axios from '../../lib/core/Axios.js';
import AxiosHeaders from '../../lib/core/AxiosHeaders.js';
import methodList from '../../lib/core/methodList.js';
import defaults from '../../lib/defaults/index.js';
import { echoHeaders } from '../setup/adapters.js';

const expectedMethodList = [
  'get',
  'delete',
  'head',
  'options',
  'post',
  'put',
  'patch',
  'purge',
  'link',
  'unlink',
  'query',
];

describe('Axios', () => {
  describe('ArrayBuffer view request bodies', () => {
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const sharedBuffer = new SharedArrayBuffer(4);
    new Uint8Array(sharedBuffer).set([1, 2, 3, 4]);

    for (const [name, view, expected] of [
      ['Uint8Array subarray', new Uint8Array(buffer).subarray(1, 3), [2, 3]],
      ['Uint16Array view', new Uint16Array(buffer, 2, 1), [3, 4]],
      ['DataView', new DataView(buffer, 1, 2), [2, 3]],
      ['empty view', new Uint8Array(buffer, 2, 0), []],
      ['shared subarray', new Uint8Array(sharedBuffer, 1, 2), [2, 3]],
      ['full shared view', new Uint8Array(sharedBuffer), [1, 2, 3, 4]],
      ['empty shared view', new Uint8Array(sharedBuffer, 2, 0), []],
    ]) {
      it(`should serialize only the bytes in a ${name}`, async () => {
        const { config } = await axios.post('/binary', view, { adapter: echoHeaders });
        assert.ok(config.data instanceof ArrayBuffer);
        assert.deepStrictEqual(Array.from(new Uint8Array(config.data)), expected);
      });
    }

    it('should reuse the buffer of a full-length view', async () => {
      const { config } = await axios.post('/binary', new Uint8Array(buffer), {
        adapter: echoHeaders,
      });
      assert.strictEqual(config.data, buffer);
    });

    for (const View of [Uint8Array, DataView]) {
      it(`should pass on the empty buffer of a detached ${View.name}`, async () => {
        const detached = new ArrayBuffer(4);
        const view = new View(detached, 1, 2);
        structuredClone(detached, { transfer: [detached] });

        const { config } = await axios.post('/binary', view, { adapter: echoHeaders });
        assert.strictEqual(config.data, detached);
        assert.strictEqual(config.data.byteLength, 0);
      });
    }
  });

  describe('handle un-writable error stack', () => {
    const testUnwritableErrorStack = async (stackAttributes) => {
      const axios = new Axios({});
      // Mock axios._request to return an Error with an un-writable stack property.
      axios._request = () => {
        const mockError = new Error('test-error');
        Object.defineProperty(mockError, 'stack', stackAttributes);
        throw mockError;
      };

      try {
        await axios.request('test-url', {});
      } catch (e) {
        assert.strictEqual(e.message, 'test-error');
      }
    };

    it('should support errors with a defined but un-writable stack', async () => {
      await testUnwritableErrorStack({ value: {}, writable: false });
    });

    it('should support errors with an undefined and un-writable stack', async () => {
      await testUnwritableErrorStack({ value: undefined, writable: false });
    });

    it('should support errors with a custom getter/setter for the stack property', async () => {
      await testUnwritableErrorStack({
        get: () => ({}),
        set: () => {
          throw new Error('read-only');
        },
      });
    });

    it('should support errors with a custom getter/setter for the stack property (null case)', async () => {
      await testUnwritableErrorStack({
        get: () => null,
        set: () => {
          throw new Error('read-only');
        },
      });
    });
  });

  it('should not throw if the config argument is omitted', () => {
    const client = new Axios();

    assert.deepStrictEqual(client.defaults, {});
  });

  describe('axios(url, config) shorthand', () => {
    const adapter = async (config) => ({
      data: config.url,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      request: {},
    });

    it('should not write the url into the caller config object', async () => {
      const config = { adapter, headers: { 'X-Test': '1' } };

      const response = await axios('/first', config);

      assert.strictEqual(response.data, '/first');
      assert.deepStrictEqual(Object.keys(config), ['adapter', 'headers']);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(config, 'url'), false);
    });

    it('should not write the url into the config passed to request() or an instance', async () => {
      const instance = axios.create();
      const requestConfig = { adapter };
      const instanceConfig = { adapter };

      assert.strictEqual((await axios.request('/request', requestConfig)).data, '/request');
      assert.strictEqual((await instance('/instance', instanceConfig)).data, '/instance');

      assert.strictEqual(Object.prototype.hasOwnProperty.call(requestConfig, 'url'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(instanceConfig, 'url'), false);
    });

    it('should accept a frozen config object', async () => {
      const config = Object.freeze({ adapter });

      const response = await axios('/frozen', config);

      assert.strictEqual(response.data, '/frozen');
    });

    it('should keep the url argument ahead of a url in the config', async () => {
      const config = { adapter, url: '/from-config' };

      const response = await axios('/from-argument', config);

      assert.strictEqual(response.data, '/from-argument');
      assert.strictEqual(config.url, '/from-config');
    });

    it('should not read a url getter on the config, since the url argument replaces it', async () => {
      let reads = 0;
      const config = {
        adapter,
        get url() {
          reads++;
          throw new Error('url getter should not run');
        },
      };

      const response = await axios('/from-argument', config);

      assert.strictEqual(response.data, '/from-argument');
      assert.strictEqual(reads, 0);
    });

    it('should not ask a Proxy config for its url', async () => {
      const keysRead = [];
      const config = new Proxy(
        { adapter, url: '/from-config' },
        {
          get(target, key, receiver) {
            keysRead.push(key);
            return Reflect.get(target, key, receiver);
          },
        }
      );

      const response = await axios('/from-argument', config);

      assert.strictEqual(response.data, '/from-argument');
      assert.strictEqual(keysRead.includes('url'), false);
      assert.strictEqual(keysRead.includes('adapter'), true);
    });

    // Only keys the defaults also define are merged from a non-enumerable
    // option; the shorthand keeps that existing mergeConfig behavior.
    it('should keep a non-enumerable option that the defaults also define', async () => {
      const seen = [];
      const config = Object.defineProperty(
        {
          adapter: async (c) => {
            seen.push(c.timeout);
            return adapter(c);
          },
        },
        'timeout',
        { value: 1234 }
      );

      await axios('/non-enumerable', config);

      assert.deepStrictEqual(seen, [1234]);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(config, 'url'), false);
    });

    it('should read own getters on the caller config, not on a copy', async () => {
      const timeouts = new WeakMap();
      const seen = [];
      const config = {
        adapter: async (c) => {
          seen.push(c.timeout);
          return adapter(c);
        },
        get timeout() {
          return timeouts.get(this);
        },
      };
      timeouts.set(config, 4321);

      await axios('/getter', config);

      assert.deepStrictEqual(seen, [4321]);
    });

    it('should keep own options of a function used as the config', async () => {
      const config = function config() {};
      config.adapter = adapter;

      const response = await axios('/function-config', config);

      assert.strictEqual(response.data, '/function-config');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(config, 'url'), false);
    });

    it('should keep method and data from the config', async () => {
      const seen = [];
      const config = {
        adapter: async (c) => {
          seen.push([c.method, c.data]);
          return adapter(c);
        },
        method: 'post',
        data: 'payload',
      };

      await axios('/method-and-data', config);

      assert.deepStrictEqual(seen, [['post', 'payload']]);
    });

    // Reactive stores such as Vue's reactive() return a Proxy whose get trap
    // unwraps stored refs, so options must be read through the trap.
    it('should read a Proxy config through its get trap', async () => {
      const seen = [];
      const ref = (value) => ({ isRef: true, value });
      const config = new Proxy(
        {
          adapter: async (c) => {
            seen.push([c.timeout, c.method]);
            return adapter(c);
          },
          timeout: ref(1234),
          method: ref('put'),
        },
        {
          get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            return value && value.isRef === true ? value.value : value;
          },
        }
      );

      const response = await axios('/proxy', config);

      assert.strictEqual(response.data, '/proxy');
      assert.deepStrictEqual(seen, [[1234, 'put']]);
    });

    it('should still work without a config argument', async () => {
      const instance = axios.create({ adapter });

      assert.strictEqual((await instance('/no-config')).data, '/no-config');
    });
  });

  it('should define default headers for every supported method', () => {
    assert.deepStrictEqual(methodList, expectedMethodList);
    assert.strictEqual(Object.isFrozen(methodList), true);

    expectedMethodList.forEach((method) => {
      assert.deepStrictEqual(defaults.headers[method], {});
    });
  });

  it('should apply only the matching method header defaults', async () => {
    const client = axios.create();

    expectedMethodList.forEach((method) => {
      client.defaults.headers[method][`X-Method-${method}`] = method;
    });

    for (const requestMethod of expectedMethodList) {
      await client.request({
        method: requestMethod,
        url: '/method-headers',
        adapter: async (config) => {
          assert.strictEqual(config.headers.get(`X-Method-${requestMethod}`), requestMethod);

          expectedMethodList.forEach((method) => {
            assert.strictEqual(config.headers.has(method), false);

            if (method !== requestMethod) {
              assert.strictEqual(config.headers.has(`X-Method-${method}`), false);
            }
          });

          return {
            data: null,
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
            request: {},
          };
        },
      });
    }
  });

  it('should send a literal header that shares its name with a method', async () => {
    const client = axios.create();
    const link = '<http://www.w3.org/ns/ldp#Resource>; rel="type"';

    for (const headerName of ['link', 'Link']) {
      const response = await client.post(
        '/literal-method-header',
        {},
        {
          headers: { [headerName]: link },
          adapter: echoHeaders,
        }
      );

      assert.strictEqual(response.config.headers.get('Link'), link);
    }

    const response = await client.post(
      '/literal-method-header',
      {},
      {
        headers: { options: 'a', purge: 'b', unlink: 'c', query: 'd' },
        adapter: echoHeaders,
      }
    );

    assert.strictEqual(response.config.headers.get('options'), 'a');
    assert.strictEqual(response.config.headers.get('purge'), 'b');
    assert.strictEqual(response.config.headers.get('unlink'), 'c');
    assert.strictEqual(response.config.headers.get('query'), 'd');
  });

  it('should treat an AxiosHeaders instance under a method name as defaults', async () => {
    const client = axios.create();

    const response = await client.post(
      '/axios-headers-bucket',
      {},
      {
        headers: {
          common: new AxiosHeaders({ 'X-Common': 'from-common' }),
          post: new AxiosHeaders({ 'X-Post': 'from-post' }),
        },
        adapter: echoHeaders,
      }
    );

    assert.strictEqual(response.config.headers.get('X-Common'), 'from-common');
    assert.strictEqual(response.config.headers.get('X-Post'), 'from-post');
    assert.strictEqual(response.config.headers.has('common'), false);
    assert.strictEqual(response.config.headers.has('post'), false);
  });

  describe('method-named request headers', () => {
    class HeaderValue {
      constructor(value) {
        this.value = value;
      }

      toString() {
        return this.value;
      }
    }

    class TaggedHeaderValue extends HeaderValue {
      get [Symbol.toStringTag]() {
        return 'AxiosHeaders';
      }

      toJSON() {
        throw new Error('A literal header value must not be serialized as a defaults bucket');
      }
    }

    for (const [shape, value] of Object.entries({
      Date: new Date(0),
      Buffer: Buffer.from('literal'),
      Uint8Array: new Uint8Array([65, 66]),
      'application class': new HeaderValue('<https://example.com/resource>; rel="type"'),
      'tagged application class': new TaggedHeaderValue('literal'),
      'tagged object': {
        [Symbol.toStringTag]: 'AxiosHeaders',
        value: 'literal',
        toString() {
          return this.value;
        },
        toJSON() {
          throw new Error('A literal header value must not be serialized as a defaults bucket');
        },
      },
    })) {
      it(`should normalize ${shape} values as literal method-named headers`, async () => {
        for (const name of [...expectedMethodList, 'common']) {
          for (const headerName of [name, name.toUpperCase()]) {
            for (const method of ['get', name === 'common' ? 'post' : name]) {
              const { config } = await axios.request({
                url: '/non-plain-literal-header',
                method,
                headers: { [headerName]: value, 'X-Reference': value },
                adapter: echoHeaders,
              });

              assert.strictEqual(config.headers.get(name), String(value));
              assert.strictEqual(config.headers.get(name), config.headers.get('X-Reference'));
              assert.strictEqual(config.headers.has('0'), false);
              assert.strictEqual(config.headers.has('1'), false);
              assert.strictEqual(config.headers.has('value'), false);
            }
          }
        }
      });
    }

    for (const property of [Symbol.toStringTag, 'toJSON', 'set']) {
      for (const location of ['instance', 'prototype']) {
        it(`should preserve literal headers with a throwing ${String(property)} getter on the ${location}`, async () => {
          class ThrowingHeaderValue extends TaggedHeaderValue {}

          const value = new ThrowingHeaderValue('<https://example.com/resource>; rel="type"');
          let probes = 0;

          Object.defineProperty(
            location === 'instance' ? value : ThrowingHeaderValue.prototype,
            property,
            {
              get() {
                probes++;
                throw new Error('Header bucket probe failed');
              },
            }
          );

          for (const headerName of ['link', 'Link', 'common']) {
            for (const method of ['get', 'link']) {
              const { config } = await axios.request({
                url: '/throwing-header-bucket-probe',
                method,
                headers: { [headerName]: value, 'X-Reference': value },
                adapter: echoHeaders,
              });

              assert.strictEqual(config.headers.get(headerName), String(value));
              assert.strictEqual(config.headers.get(headerName), config.headers.get('X-Reference'));
              assert.strictEqual(config.headers.has('value'), false);
            }
          }

          assert.ok(probes > 0);
        });
      }
    }

    it('should still reject when a literal header cannot be serialized after a failed probe', async () => {
      const serializationError = new Error('Header serialization failed');
      const value = new (class {
        get [Symbol.toStringTag]() {
          throw new Error('Header bucket probe failed');
        }

        toString() {
          throw serializationError;
        }
      })();

      await assert.rejects(
        axios.request({
          url: '/invalid-literal-header',
          method: 'link',
          headers: { link: value },
          adapter: echoHeaders,
        }),
        (error) => error === serializationError
      );
    });

    for (const name of [...expectedMethodList, 'common']) {
      it(`should preserve literal ${name} headers without merging them as defaults`, async () => {
        const client = axios.create({ adapter: echoHeaders });

        for (const headerName of [name, name.toUpperCase()]) {
          for (const value of [
            '<https://example.com/resource>; rel="type"',
            '',
            0,
            true,
            ['a', 'b'],
          ]) {
            const response = await client.request({
              url: '/literal-method-header',
              method: name === 'common' ? 'post' : name,
              headers: { [headerName]: value },
            });

            assert.deepStrictEqual(
              response.config.headers.get(name),
              Array.isArray(value) ? value : String(value)
            );
            assert.strictEqual(response.config.headers.has('0'), false);
            assert.strictEqual(response.config.headers.has('1'), false);
          }
        }
      });
    }

    it('should omit disabled and nullish method-named headers', async () => {
      for (const value of [false, null, undefined]) {
        const response = await axios.request({
          url: '/disabled-method-header',
          method: 'link',
          headers: { link: value, common: value },
          adapter: echoHeaders,
        });

        assert.strictEqual(Object.hasOwn(response.config.headers.toJSON(), 'link'), false);
        assert.strictEqual(Object.hasOwn(response.config.headers.toJSON(), 'common'), false);
        assert.strictEqual(response.config.headers.has('0'), false);
      }
    });

    const bucketFactories = {
      'plain objects': (headers) => ({ ...headers }),
      'null-prototype objects': (headers) => Object.assign(Object.create(null), headers),
      AxiosHeaders: (headers) => new axios.AxiosHeaders(headers),
      'AxiosHeaders subclasses': (headers) => {
        class HeaderDefaults extends AxiosHeaders {}

        return new HeaderDefaults(headers);
      },
    };

    for (const [shape, createBucket] of Object.entries(bucketFactories)) {
      it(`should preserve common and method defaults supplied as ${shape}`, async () => {
        const client = axios.create({
          adapter: echoHeaders,
          headers: {
            common: createBucket({ 'X-Common': 'common', 'X-Precedence': 'common' }),
            post: createBucket({ Authorization: 'Bearer TEST_ONLY', 'X-Precedence': 'post' }),
          },
        });

        for (const method of ['get', 'post']) {
          const response = await client.request({ url: '/header-defaults', method });
          const headers = response.config.headers;

          assert.strictEqual(headers.get('X-Common'), 'common');
          assert.strictEqual(headers.get('X-Precedence'), method === 'post' ? 'post' : 'common');
          assert.strictEqual(
            headers.get('Authorization'),
            method === 'post' ? 'Bearer TEST_ONLY' : undefined
          );
          assert.strictEqual(headers.has('common'), false);
          assert.strictEqual(headers.has('post'), false);
        }

        const response = await client.post('/header-override', null, {
          headers: { 'X-Precedence': 'request' },
        });
        assert.strictEqual(response.config.headers.get('X-Precedence'), 'request');
      });
    }

    it('should not recognize a shared-prototype brand as a header bucket', async () => {
      let accessed = false;
      const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, Symbol.toStringTag);

      Object.defineProperty(Object.prototype, Symbol.toStringTag, {
        configurable: true,
        get() {
          accessed = true;
          return 'AxiosHeaders';
        },
      });

      try {
        const value = new HeaderValue('literal');
        value.toJSON = () => ({ Authorization: 'Bearer TEST_ONLY' });
        const { config } = await axios.request({
          url: '/shared-prototype-brand',
          method: 'link',
          headers: { link: value },
          adapter: echoHeaders,
        });

        assert.strictEqual(config.headers.get('Link'), 'literal');
        assert.strictEqual(config.headers.has('value'), false);
        assert.strictEqual(config.headers.has('Authorization'), false);
        assert.strictEqual(accessed, false);
      } finally {
        if (descriptor) {
          Object.defineProperty(Object.prototype, Symbol.toStringTag, descriptor);
        } else {
          delete Object.prototype[Symbol.toStringTag];
        }
      }
    });

    it('should preserve application-prototype buckets without reading shared-prototype buckets', async () => {
      const headers = Object.create({ common: { 'X-Template': 'kept' } });
      let accessed = false;

      Object.defineProperty(Object.prototype, 'propfind', {
        configurable: true,
        get() {
          accessed = true;
          throw new Error('Shared prototype bucket was read');
        },
      });

      try {
        const response = await axios.request({
          url: '/inherited-buckets',
          method: 'propfind',
          headers,
          adapter: echoHeaders,
        });

        assert.strictEqual(response.config.headers.get('X-Template'), 'kept');
        assert.strictEqual(accessed, false);
      } finally {
        delete Object.prototype.propfind;
      }
    });
  });
});

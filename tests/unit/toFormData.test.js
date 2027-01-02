import { describe, it } from 'vitest';
import assert from 'assert';
import FormData from 'form-data';
import axios from '../../index.js';
import toFormData from '../../lib/helpers/toFormData.js';
import AxiosError from '../../lib/core/AxiosError.js';
import AxiosURLSearchParams from '../../lib/helpers/AxiosURLSearchParams.js';
import { startHTTPServer, stopHTTPServer } from '../setup/server.js';

describe('helpers::toFormData', () => {
  const createRNFormDataSpy = () => {
    const calls = [];
    return {
      calls,
      append: (key, value) => {
        calls.push([key, value]);
      },
      getParts: () => {
        return [];
      },
    };
  };

  it('should ignore a visitor inherited only from Object.prototype', () => {
    let called = false;
    Object.prototype.visitor = () => {
      called = true;
      return false;
    };

    try {
      const formData = createRNFormDataSpy();
      toFormData({ field: 'value' }, formData);

      assert.strictEqual(called, false);
      assert.deepStrictEqual(formData.calls, [['field', 'value']]);
    } finally {
      delete Object.prototype.visitor;
    }
  });

  it('should ignore maxDepth inherited only from Object.prototype', () => {
    Object.prototype.maxDepth = 0;

    try {
      const formData = createRNFormDataSpy();
      assert.doesNotThrow(() => toFormData({ nested: { field: 'value' } }, formData));
      assert.deepStrictEqual(formData.calls, [['nested[field]', 'value']]);
    } finally {
      delete Object.prototype.maxDepth;
    }
  });

  it('should convert a flat object to FormData', () => {
    const data = {
      foo: 'bar',
      baz: 123,
    };

    const formData = toFormData(data, new FormData());

    assert.ok(formData instanceof FormData);
    assert.ok(formData._streams.length > 0);
  });

  it('should convert a nested object to FormData', () => {
    const data = {
      foo: {
        bar: 'baz',
      },
    };

    const formData = toFormData(data, new FormData());

    assert.ok(formData instanceof FormData);
  });

  it('should throw Error on circular reference', () => {
    const data = {
      foo: 'bar',
    };
    data.self = data;

    try {
      toFormData(data, new FormData());
      assert.fail('Should have thrown an error');
    } catch (err) {
      assert.strictEqual(err.message, 'Circular reference detected in self');
    }
  });

  it('should trim surrounding whitespace from every key segment, nested ones included', () => {
    // The same key must produce the same field name whether it names the leaf
    // field or an intermediate path segment.
    const leafFormData = createRNFormDataSpy();
    const nestedFormData = createRNFormDataSpy();

    toFormData({ a: { ' b ': 1 } }, leafFormData);
    toFormData({ a: { ' b ': { c: 1 } } }, nestedFormData);

    assert.deepStrictEqual(leafFormData.calls, [['a[b]', 1]]);
    assert.deepStrictEqual(nestedFormData.calls, [['a[b][c]', 1]]);
  });

  it('should trim surrounding whitespace from nested path segments with dots enabled', () => {
    const formData = createRNFormDataSpy();

    toFormData({ a: { ' b ': { c: 1 } } }, formData, { dots: true });

    assert.deepStrictEqual(formData.calls, [['a.b.c', 1]]);
  });

  it('should keep the source keys in the path handed to a custom visitor', () => {
    // A custom visitor may use `path` to look values up in the original object,
    // so the path has to keep the keys as they appear in the source, whitespace
    // and all, even though the rendered field name is trimmed.
    const source = { ' LineItems ': [{ amount: 1, currency: 'EUR' }] };
    const formData = createRNFormDataSpy();
    const seen = [];

    toFormData(source, formData, {
      visitor(value, key, path, helpers) {
        if (key === 'amount') {
          seen.push(path);
          assert.strictEqual(path.reduce((acc, k) => acc[k], source).currency, 'EUR');
        }

        return helpers.isVisitable(value);
      },
    });

    assert.deepStrictEqual(seen, [[' LineItems ', 0]]);
  });

  it('should handle arrays', () => {
    const data = {
      arr: [1, 2, 3],
    };

    const formData = toFormData(data, new FormData());
    assert.ok(formData instanceof FormData);
  });

  it('should use custom Blob constructor for typed array values', () => {
    class CustomBlob {
      constructor(parts) {
        this.parts = parts;
      }
    }

    const formData = {
      calls: [],
      append(key, value) {
        this.calls.push([key, value]);
      },
      get [Symbol.toStringTag]() {
        return 'FormData';
      },
      *[Symbol.iterator]() {},
    };

    const value = new Uint8Array([1, 2, 3]);
    toFormData({ file: value }, formData, { Blob: CustomBlob });

    assert.strictEqual(formData.calls.length, 1);
    assert.strictEqual(formData.calls[0][0], 'file');
    assert.ok(formData.calls[0][1] instanceof CustomBlob);
    assert.deepStrictEqual(formData.calls[0][1].parts, [value]);
  });

  it('should convert typed array values to Buffer for non-spec Node FormData', () => {
    const formData = createRNFormDataSpy();

    toFormData({ file: new Uint8Array([1, 2, 3]) }, formData);

    assert.strictEqual(formData.calls.length, 1);
    assert.strictEqual(formData.calls[0][0], 'file');
    assert.ok(Buffer.isBuffer(formData.calls[0][1]));
    assert.deepStrictEqual([...formData.calls[0][1]], [1, 2, 3]);
  });

  it('should throw AxiosError when typed array values require Buffer and Buffer is unavailable', () => {
    const originalBuffer = globalThis.Buffer;
    const formData = createRNFormDataSpy();

    try {
      globalThis.Buffer = undefined;

      assert.throws(
        () => toFormData({ file: new Uint8Array([1]) }, formData),
        (err) => {
          assert.ok(err instanceof AxiosError);
          assert.strictEqual(err.code, AxiosError.ERR_NOT_SUPPORT);
          return true;
        }
      );
    } finally {
      globalThis.Buffer = originalBuffer;
    }
  });

  for (const ArrayType of [Uint16Array, Float32Array, BigInt64Array]) {
    it(`should preserve ${ArrayType.name} bytes and view boundaries in Node FormData`, async () => {
      const values = ArrayType === BigInt64Array ? [99n, 258n, 513n, 99n] : [99, 258, 513, 99];
      const view = new ArrayType(values).subarray(1, 3);
      const formData = createRNFormDataSpy();

      toFormData({ file: view }, formData);

      const expected = Buffer.from(await new Blob([view]).arrayBuffer());
      assert.ok(Buffer.isBuffer(formData.calls[0][1]));
      assert.deepStrictEqual(formData.calls[0][1], expected);
    });
  }

  it('should preserve DataView bytes and view boundaries in Node FormData', () => {
    const formData = createRNFormDataSpy();
    const view = new DataView(new Uint8Array([99, 1, 2, 3, 99]).buffer, 1, 3);

    toFormData({ file: view }, formData);

    assert.ok(Buffer.isBuffer(formData.calls[0][1]));
    assert.deepStrictEqual([...formData.calls[0][1]], [1, 2, 3]);
  });

  it('should copy the bytes of a view without changing the input', () => {
    const formData = createRNFormDataSpy();
    const view = new Uint16Array([258, 513]);

    toFormData({ file: view }, formData);
    formData.calls[0][1].fill(0);

    assert.deepStrictEqual([...view], [258, 513]);
  });

  describe('binary views sent over HTTP', () => {
    const views = [
      ['Uint8Array', () => new Uint8Array([99, 1, 2, 99]).subarray(1, 3)],
      ['Uint16Array', () => new Uint16Array([99, 258, 513, 99]).subarray(1, 3)],
      ['Float32Array', () => new Float32Array([99, 1.5, 99]).subarray(1, 2)],
      ['BigInt64Array', () => new BigInt64Array([99n, 258n, 99n]).subarray(1, 2)],
      ['DataView', () => new DataView(new Uint8Array([99, 1, 2, 3, 99]).buffer, 1, 3)],
    ];

    const post = async (data, config) => {
      const server = await startHTTPServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => res.end(Buffer.concat(chunks)));
      });

      try {
        const response = await axios.post(`http://localhost:${server.address().port}/`, data, {
          responseType: 'arraybuffer',
          ...config,
        });
        return Buffer.from(response.data);
      } finally {
        await stopHTTPServer(server);
      }
    };

    const readPart = (body) => {
      const start = body.indexOf('\r\n\r\n') + 4;
      return body.subarray(start, body.indexOf('\r\n--', start));
    };

    const forms = [
      ['form-data', FormData],
      ['native FormData', globalThis.FormData],
    ];

    for (const adapter of ['http', 'fetch']) {
      for (const [formName, FormDataClass] of forms) {
        it.each(views)(
          `should send the raw bytes of a %s with the ${adapter} adapter and ${formName}`,
          async (_, createView) => {
            const view = createView();
            const body = await post(
              { file: view },
              {
                adapter,
                env: { FormData: FormDataClass },
                headers: { 'Content-Type': 'multipart/form-data' },
              }
            );

            assert.deepStrictEqual(
              readPart(body),
              Buffer.from(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
            );
          }
        );
      }
    }

    it('should keep the existing serialization in URL-encoded bodies', async () => {
      const config = { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } };
      const body = await post(
        {
          u8: new Uint8Array([65, 66]),
          u16: new Uint16Array([65, 66]),
          f64: new Float64Array([65, 66]),
          buf: Buffer.from('AB'),
          view: new DataView(new ArrayBuffer(2)),
          'ids[]': new Uint32Array([65, 66]),
        },
        config
      );

      assert.strictEqual(
        body.toString(),
        'u8=AB&u16=AB&f64=AB&buf=QUI%3D&view=%5Bobject+DataView%5D&ids%5B%5D=65&ids%5B%5D=66'
      );
      await assert.rejects(post({ ids: new BigInt64Array([65n]) }, config), TypeError);
    });
  });

  describe('binary views in params', () => {
    it.each([
      ['Uint8Array', new Uint8Array([65, 66]), 'AB'],
      ['Uint16Array', new Uint16Array([65, 66]), 'AB'],
      ['Uint32Array', new Uint32Array([65, 66]), 'AB'],
      ['Float64Array', new Float64Array([65, 66]), 'AB'],
      ['offset Uint16Array', new Uint16Array([67, 65, 66, 67]).subarray(1, 3), 'AB'],
      ['Buffer', Buffer.from('AB'), 'AB'],
      ['DataView', new DataView(new ArrayBuffer(2)), '%5Bobject+DataView%5D'],
    ])('should keep the existing serialization of a %s', (_, value, expected) => {
      assert.strictEqual(axios.getUri({ url: '/x', params: { v: value } }), `/x?v=${expected}`);
      assert.strictEqual(
        axios.getUri({ url: '/x', params: { a: { v: value } } }),
        `/x?a%5Bv%5D=${expected}`
      );
    });

    it('should keep unwrapping typed arrays under a key ending in []', () => {
      assert.strictEqual(
        axios.getUri({ url: '/x', params: { 'ids[]': new Uint32Array([7, 300]) } }),
        '/x?ids%5B%5D=7&ids%5B%5D=300'
      );
    });

    it('should keep rejecting BigInt typed arrays', () => {
      assert.throws(
        () => axios.getUri({ url: '/x', params: { ids: new BigInt64Array([65n]) } }),
        TypeError
      );
    });
  });

  it('should append root-level React Native blob without recursion', () => {
    const formData = createRNFormDataSpy();

    const blob = {
      uri: 'file://test.png',
      type: 'image/png',
      name: 'test.png',
    };

    toFormData({ file: blob }, formData);

    assert.strictEqual(formData.calls.length, 1);
    assert.strictEqual(formData.calls[0][0], 'file');
    assert.strictEqual(formData.calls[0][1], blob);
  });

  it('should append nested React Native blob without recursion', () => {
    const formData = createRNFormDataSpy();

    const blob = {
      uri: 'file://nested.png',
      type: 'image/png',
      name: 'nested.png',
    };

    toFormData({ nested: { file: blob } }, formData);

    assert.strictEqual(formData.calls.length, 1);
    assert.strictEqual(formData.calls[0][0], 'nested[file]');
    assert.strictEqual(formData.calls[0][1], blob);
  });

  it('should append deeply nested React Native blob without recursion', () => {
    const formData = createRNFormDataSpy();

    const blob = {
      uri: 'file://deep.png',
      name: 'deep.png',
    };

    toFormData({ a: { b: { c: blob } } }, formData);

    assert.strictEqual(formData.calls.length, 1);
    assert.strictEqual(formData.calls[0][0], 'a[b][c]');
    assert.strictEqual(formData.calls[0][1], blob);
  });

  // --- Depth limit tests ---

  function nest(depth) {
    let o = { leaf: 1 };
    for (let i = 0; i < depth; i++) o = { a: o };
    return o;
  }

  describe('maxDepth option', () => {
    it('should throw AxiosError when payload exceeds default depth limit (100)', () => {
      try {
        toFormData(nest(101), new FormData());
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError, 'error must be AxiosError, not RangeError');
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
        assert.ok(!(err instanceof RangeError));
      }
    });

    it('should succeed when payload is exactly at the default depth limit (100)', () => {
      const formData = toFormData(nest(100), new FormData());
      assert.ok(formData instanceof FormData);
    });

    it('should succeed for a shallow payload (no regression)', () => {
      const formData = toFormData(nest(5), new FormData());
      assert.ok(formData instanceof FormData);
    });

    it('should allow deeper payloads when maxDepth is raised', () => {
      const formData = toFormData(nest(150), new FormData(), { maxDepth: 200 });
      assert.ok(formData instanceof FormData);
    });

    it('should reject shallower payloads when maxDepth is lowered', () => {
      try {
        toFormData(nest(10), new FormData(), { maxDepth: 5 });
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError);
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      }
    });

    it('should not throw for depth guard when maxDepth is Infinity (guard disabled)', () => {
      // Use 500 levels — deep enough to prove the guard is off, shallow enough not to overflow V8
      const formData = toFormData(nest(500), new FormData(), { maxDepth: Infinity });
      assert.ok(formData instanceof FormData);
    });

    it('should still detect circular references when depth guard is active', () => {
      const data = { foo: 'bar' };
      data.self = data;
      try {
        toFormData(data, new FormData());
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(
          err.message.includes('Circular reference detected'),
          'must be circular-ref error'
        );
        assert.ok(!(err instanceof AxiosError) || err.code !== 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      }
    });

    it('depth limit error is catchable as AxiosError with correct code', () => {
      let caught;
      try {
        toFormData(nest(101), new FormData());
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof AxiosError);
      assert.strictEqual(caught.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      assert.ok(!(caught instanceof RangeError));
    });

    it('should reject deeply nested {} metatoken values before JSON.stringify overflows', () => {
      try {
        toFormData({ 'evil{}': nest(10000) }, new FormData());
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError, 'error must be AxiosError, not RangeError');
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
        assert.ok(!(err instanceof RangeError));
      }
    });

    it('should allow {} metatoken values at the same boundary as normal top-level properties', () => {
      const formData = toFormData({ 'safe{}': nest(99) }, new FormData());
      assert.ok(formData instanceof FormData);
    });

    it('should reject {} metatoken values beyond the normal top-level property boundary', () => {
      try {
        toFormData({ 'evil{}': nest(100) }, new FormData());
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError);
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      }
    });
  });

  describe('maxDepth — params serialization via AxiosURLSearchParams', () => {
    it('should throw AxiosError for deeply nested params object (default limit)', () => {
      try {
        new AxiosURLSearchParams(nest(101));
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError);
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      }
    });

    it('should build query string for deep params when maxDepth is raised', () => {
      const params = new AxiosURLSearchParams(nest(150), { maxDepth: 200 });
      const qs = params.toString();
      assert.ok(typeof qs === 'string' && qs.length > 0);
    });

    it('should reject deeply nested {} metatoken params before JSON.stringify overflows', () => {
      try {
        new AxiosURLSearchParams({ 'evil{}': nest(10000) });
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError, 'error must be AxiosError, not RangeError');
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
        assert.ok(!(err instanceof RangeError));
      }
    });

    it('should reject {} metatoken params beyond the normal property boundary', () => {
      try {
        new AxiosURLSearchParams({ 'evil{}': nest(100) });
        assert.fail('Should have thrown');
      } catch (err) {
        assert.ok(err instanceof AxiosError);
        assert.strictEqual(err.code, 'ERR_FORM_DATA_DEPTH_EXCEEDED');
      }
    });
  });

  it('should NOT recurse into React Native blob properties', () => {
    const formData = createRNFormDataSpy();

    const blob = {
      uri: 'file://nope.png',
      type: 'image/png',
      name: 'nope.png',
    };

    toFormData({ file: blob }, formData);

    const keys = formData.calls.map((call) => call[0]);

    assert.deepStrictEqual(keys, ['file']);
    assert.ok(!keys.some((key) => key.includes('uri')));
    assert.ok(!keys.some((key) => key.includes('type')));
    assert.ok(!keys.some((key) => key.includes('name')));
  });
});

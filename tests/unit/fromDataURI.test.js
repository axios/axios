import { describe, it } from 'vitest';
import assert from 'assert';
import fromDataURI from '../../lib/helpers/fromDataURI.js';

describe('helpers::fromDataURI', () => {
  it('should return buffer from data uri', () => {
    const buffer = Buffer.from('123');

    const dataURI = 'data:application/octet-stream;base64,' + buffer.toString('base64');

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should not call decodeURIComponent for base64 data', () => {
    const buffer = Buffer.from('123');
    const originalDecodeURIComponent = globalThis.decodeURIComponent;
    globalThis.decodeURIComponent = () => {
      throw new Error('base64 body should not be URL decoded');
    };

    try {
      const dataURI = 'data:application/octet-stream;base64,' + buffer.toString('base64');

      assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
    } finally {
      globalThis.decodeURIComponent = originalDecodeURIComponent;
    }
  });

  it.each([
    ['padding', 'TQ%3D%3D', Buffer.from('M')],
    ['alphabet', '%2B%2F8%3D', Buffer.from([0xfb, 0xff])],
    ['fully encoded', '%54%51%3D%3D', Buffer.from('M')],
    ['whitespace', 'T%0AQ%3D%3D', Buffer.from('M')],
  ])('should decode URL-encoded base64 %s', (_name, body, expected) => {
    assert.deepStrictEqual(
      fromDataURI('data:application/octet-stream;base64,' + body, false),
      expected
    );
  });

  it('should preserve Blob contents and media type for URL-encoded base64', async () => {
    const blob = fromDataURI('data:text/plain;charset=utf-8;base64,TQ%3D%3D', true, { Blob });
    assert.strictEqual(blob.type, 'text/plain;charset=utf-8');
    assert.deepStrictEqual(Buffer.from(await blob.arrayBuffer()), Buffer.from('M'));
  });

  it('should retain forgiving base64 handling for an incomplete URL escape', () => {
    assert.deepStrictEqual(fromDataURI('data:text/plain;base64,TQ==%', false), Buffer.from('M'));
  });

  it('should parse data URI with no mediatype and base64', () => {
    const buffer = Buffer.from('123');
    const dataURI = 'data:;base64,' + buffer.toString('base64');

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should parse data URI with mediatype and no base64', () => {
    const buffer = Buffer.from('123');
    const dataURI = 'data:application/octet-stream,123';

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should parse full form data URI with text/plain and base64', () => {
    const buffer = Buffer.from('hello');
    const dataURI = 'data:text/plain;base64,' + buffer.toString('base64');

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should parse minimal valid data URI', () => {
    const buffer = Buffer.from('');
    const dataURI = 'data:,';

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should parse data URI with spaces in data', () => {
    const buffer = Buffer.from('hello world');
    const dataURI = 'data:text/plain,hello world';

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should parse canonical RFC example with charset parameter', () => {
    const buffer = Buffer.from('123');
    const dataURI = 'data:text/plain;charset=US-ASCII,123';

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should decode URL-encoded body', () => {
    const buffer = Buffer.from('hello world');
    const dataURI = 'data:text/plain,hello%20world';

    assert.deepStrictEqual(fromDataURI(dataURI, false), buffer);
  });

  it('should preserve full content type with parameters in Blob', () => {
    const dataURI =
      'data:text/plain;charset=utf-8;base64,' + Buffer.from('hello').toString('base64');
    const blob = fromDataURI(dataURI, true, { Blob });

    assert.strictEqual(blob.type, 'text/plain;charset=utf-8');
  });

  it('should normalize omitted mediatype to text/plain per RFC 2397', () => {
    const dataURI = 'data:;charset=UTF-8,hello';
    const blob = fromDataURI(dataURI, true, { Blob });

    assert.strictEqual(blob.type, 'text/plain;charset=utf-8');
  });

  it('should treat the base64 token case-insensitively', () => {
    const buffer = Buffer.from('hello');
    const body = buffer.toString('base64');

    for (const token of [';base64', ';BASE64', ';Base64', ';bAsE64']) {
      assert.deepStrictEqual(fromDataURI('data:text/plain' + token + ',' + body, false), buffer);
      assert.deepStrictEqual(fromDataURI('data:' + token + ',' + body, false), buffer);
    }
  });

  it('should preserve Blob contents and media type for a case-variant base64 token', async () => {
    const dataURI =
      'data:text/plain;charset=utf-8;BASE64,' + Buffer.from('hello').toString('base64');
    const blob = fromDataURI(dataURI, true, { Blob });

    assert.strictEqual(blob.type, 'text/plain;charset=utf-8');
    assert.strictEqual(await blob.text(), 'hello');
  });

  it.each(['BASE64=x', 'name=BASE64'])(
    'should treat %s as a media type parameter rather than a base64 marker',
    (parameter) => {
      assert.strictEqual(
        fromDataURI('data:text/plain;' + parameter + ',SGVsbG8=', false).toString(),
        'SGVsbG8='
      );
    }
  );

  it.each([
    ['data:image/svg+xml;utf8,<svg/>', 'image/svg+xml', '<svg/>'],
    ['data:image/svg+xml;charset=utf-8;utf8,<svg/>', 'image/svg+xml;charset=utf-8', '<svg/>'],
    ['data:image/svg+xml;utf8;charset=utf-8,<svg/>', 'image/svg+xml;charset=utf-8', '<svg/>'],
    ['data:text/plain;utf8;base64,aGk=', 'text/plain', 'hi'],
    ['data:text/plain;base64x,aGk=', 'text/plain', 'aGk='],
    ['data:;utf8,hi', 'text/plain', 'hi'],
    ['data:;utf8;base64,aGk=', 'text/plain', 'hi'],
    ['data:;utf8;charset=utf-8,hi', 'text/plain;charset=utf-8', 'hi'],
  ])('should ignore a media type parameter without a value in %s', async (uri, type, body) => {
    assert.strictEqual(fromDataURI(uri, false).toString(), body);

    const blob = fromDataURI(uri, true, { Blob });
    assert.strictEqual(blob.type, type);
    assert.strictEqual(await blob.text(), body);
  });

  it.each(['data:text/plain;,x', 'data:text/plain;;utf8,x', 'data:text/plain;=utf8,x'])(
    'should reject the empty media type parameter in %s',
    (uri) => {
      assert.throws(() => fromDataURI(uri, false), { code: 'ERR_INVALID_URL' });
    }
  );

  it('should reject a base64 marker followed by a media type parameter', () => {
    assert.throws(() => fromDataURI('data:text/plain;BASE64;charset=utf-8,SGVsbG8=', false), {
      code: 'ERR_INVALID_URL',
    });
  });

  it('should reject data URI with unsupported protocol prefix', () => {
    assert.throws(
      () => {
        fromDataURI('datax:,hi', false);
      },
      (err) => err.code === 'ERR_NOT_SUPPORT' && err.message.includes('Unsupported protocol')
    );
  });

  it('should reject data URI without comma separator', () => {
    assert.throws(
      () => {
        fromDataURI('data:hi', false);
      },
      (err) => err.code === 'ERR_INVALID_URL'
    );
  });

  it('should reject a media type containing more than one slash', () => {
    assert.throws(
      () => {
        fromDataURI('data:text/plain/extra,hello', false);
      },
      (err) => err.code === 'ERR_INVALID_URL'
    );
  });

  it('should reject a long malformed media type within the test timeout', () => {
    assert.throws(
      () => {
        fromDataURI(`data:${'a/'.repeat(50000)}invalid`, false);
      },
      (err) => err.code === 'ERR_INVALID_URL'
    );
  }, 1000);

  it.each([';a', ';a=b', ';base64', ';'])(
    'should reject a long run of %s parameters within the test timeout',
    (parameter) => {
      assert.throws(() => fromDataURI(`data:text/plain${parameter.repeat(50000)}`, false), {
        code: 'ERR_INVALID_URL',
      });
    },
    1000
  );
});

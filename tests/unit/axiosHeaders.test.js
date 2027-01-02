import { describe, it, vi } from 'vitest';
import assert from 'assert';
import AxiosHeaders from '../../lib/core/AxiosHeaders.js';
import transformData from '../../lib/core/transformData.js';
import defaults from '../../lib/defaults/index.js';
import utils from '../../lib/utils.js';

const [nodeMajorVersion] = process.versions.node.split('.').map((v) => parseInt(v, 10));

describe('AxiosHeaders', () => {
  it('should support headers argument', () => {
    const headers = new AxiosHeaders({
      x: 1,
      y: 2,
    });

    assert.strictEqual(headers.get('x'), '1');
    assert.strictEqual(headers.get('y'), '2');
  });

  describe('set', () => {
    it('should support adding a single header', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'bar');

      assert.strictEqual(headers.get('foo'), 'bar');
    });

    it('should support adding multiple headers', () => {
      const headers = new AxiosHeaders();

      headers.set({
        foo: 'value1',
        bar: 'value2',
      });

      assert.strictEqual(headers.get('foo'), 'value1');
      assert.strictEqual(headers.get('bar'), 'value2');
    });

    it('should support adding multiple headers from raw headers string', () => {
      const headers = new AxiosHeaders();

      headers.set(`foo:value1\nbar:value2`);

      assert.strictEqual(headers.get('foo'), 'value1');
      assert.strictEqual(headers.get('bar'), 'value2');
    });

    it('should not rewrite header the header if the value is false', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'value1');

      headers.set('foo', 'value2', false);

      assert.strictEqual(headers.get('foo'), 'value1');

      headers.set('foo', 'value2');

      assert.strictEqual(headers.get('foo'), 'value2');

      headers.set('foo', 'value3', true);

      assert.strictEqual(headers.get('foo'), 'value3');
    });

    it('should not rewrite the header if its value is false, unless rewrite options is set to true', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', false);
      headers.set('foo', 'value2');

      assert.strictEqual(headers.get('foo'), false);

      headers.set('foo', 'value2', true);

      assert.strictEqual(headers.get('foo'), 'value2');
    });

    it('should support iterables as a key-value source object', () => {
      const headers = new AxiosHeaders();

      headers.set(new Map([['x', '123']]));

      assert.strictEqual(headers.get('x'), '123');
    });

    it('should not merge Object.prototype values into iterable headers', () => {
      const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'Authorization');
      Object.prototype.Authorization = 'polluted';

      try {
        const headers = new AxiosHeaders(new Map([['Authorization', 'real']]));

        assert.strictEqual(headers.get('authorization'), 'real');
      } finally {
        descriptor
          ? Object.defineProperty(Object.prototype, 'Authorization', descriptor)
          : delete Object.prototype.Authorization;
      }
    });

    it('should support objects with an own iterator as a key-value source object', () => {
      const headers = new AxiosHeaders();

      headers.set({
        *[Symbol.iterator]() {
          yield ['x', '123'];
        },
      });

      assert.strictEqual(headers.get('x'), '123');
    });

    it('should not use inherited Symbol.iterator as a key-value source object', () => {
      try {
        Object.prototype[Symbol.iterator] = function* () {
          yield ['x-app', 'changed'];
          yield ['x-injected', 'yes'];
        };

        const headers = new AxiosHeaders({
          'x-app': 'safe',
        });

        assert.strictEqual(headers.get('x-app'), 'safe');
        assert.strictEqual(headers.get('x-injected'), undefined);
      } finally {
        delete Object.prototype[Symbol.iterator];
      }
    });

    it('should not read polluted Object.prototype Symbol.iterator accessors', () => {
      let accessed = false;

      try {
        Object.defineProperty(Object.prototype, Symbol.iterator, {
          configurable: true,
          get() {
            accessed = true;
            throw new Error('polluted iterator accessor');
          }
        });

        const headers = new AxiosHeaders({
          'x-app': 'safe',
        });

        assert.strictEqual(headers.get('x-app'), 'safe');
        assert.strictEqual(accessed, false);
      } finally {
        delete Object.prototype[Symbol.iterator];
      }
    });

    it('should not consume an inherited Symbol.iterator for non-plain header sources', () => {
      try {
        Object.prototype[Symbol.iterator] = function* () {
          yield ['x-injected', 'yes'];
          yield ['authorization', 'Bearer CHANGED'];
        };

        // A class instance and an Object.create(...) object both have a direct
        // prototype other than Object.prototype, yet their only iterator comes
        // from the polluted Object.prototype — they must not be iterated.
        class HeaderBag {
          constructor() {
            this['authorization'] = 'Bearer VALID';
          }
        }

        const fromClass = new AxiosHeaders(new HeaderBag());
        assert.strictEqual(fromClass.get('x-injected'), undefined);
        assert.notStrictEqual(fromClass.get('authorization'), 'Bearer CHANGED');

        const created = Object.create({ 'x-app': 'safe' });
        created['authorization'] = 'Bearer VALID';
        const fromCreate = new AxiosHeaders(created);
        assert.strictEqual(fromCreate.get('x-injected'), undefined);
        assert.notStrictEqual(fromCreate.get('authorization'), 'Bearer CHANGED');
      } finally {
        delete Object.prototype[Symbol.iterator];
      }
    });

    const runIfNode18OrHigher = nodeMajorVersion >= 18 ? it : it.skip;
    runIfNode18OrHigher(
      'should support setting multiple header values from an iterable source',
      () => {
        const headers = new AxiosHeaders();
        const nativeHeaders = new Headers();

        nativeHeaders.append('set-cookie', 'foo');
        nativeHeaders.append('set-cookie', 'bar');
        nativeHeaders.append('set-cookie', 'baz');
        nativeHeaders.append('y', 'qux');

        headers.set(nativeHeaders);

        assert.deepStrictEqual(headers.get('set-cookie'), ['foo', 'bar', 'baz']);
        assert.strictEqual(headers.get('y'), 'qux');
      }
    );

    it('should sanitize invalid characters in header value', () => {
      const headers = new AxiosHeaders();

      headers.set('x-test', '\t safe\r\nInjected: true \u0000');

      assert.strictEqual(headers.get('x-test'), 'safeInjected: true');
    });

    it('should sanitize invalid characters in any array header value', () => {
      const headers = new AxiosHeaders();

      headers.set('set-cookie', ['safe=1', ' \tunsafe=1\nInjected: true\r\n ']);

      assert.deepStrictEqual(headers.get('set-cookie'), ['safe=1', 'unsafe=1Injected: true']);
    });

    // Regression: https://github.com/axios/axios/issues/10849
    // Non-control Unicode header values must round-trip through set/get so
    // request interceptors can encode them (e.g. encodeURIComponent) before
    // the adapter sanitizes to byte-safe values at send time.
    it('should preserve non-control Unicode characters in header values', () => {
      const headers = new AxiosHeaders();

      headers.set('x-name', '请求用户');

      assert.strictEqual(headers.get('x-name'), '请求用户');
    });

    it('should preserve non-control Unicode characters in array header values', () => {
      const headers = new AxiosHeaders();

      headers.set('x-names', ['请求用户', 'naïve', 'プロジェクト']);

      assert.deepStrictEqual(headers.get('x-names'), ['请求用户', 'naïve', 'プロジェクト']);
    });

    it('should still strip CR/LF from Unicode header values to prevent header injection', () => {
      const headers = new AxiosHeaders();

      headers.set('x-name', '请求\r\nInjected: true用户');

      assert.strictEqual(headers.get('x-name'), '请求Injected: true用户');
    });

    // Regression: https://github.com/axios/axios/issues/6959
    it('should silently skip empty header names', () => {
      const headers = new AxiosHeaders();

      assert.doesNotThrow(() => headers.set('', 'a'));
      assert.doesNotThrow(() => headers.set('   ', 'b'));
      assert.doesNotThrow(() => headers.set({ '': 'c', '   ': 'd', foo: 'bar' }));
      assert.doesNotThrow(() =>
        headers.set(
          new Map([
            ['', 'e'],
            ['   ', 'f'],
            ['x', 'y'],
          ])
        )
      );

      assert.strictEqual(headers.has(''), false);
      assert.strictEqual(headers.get('foo'), 'bar');
      assert.strictEqual(headers.get('x'), 'y');
      assert.strictEqual(Object.keys(headers).length, 2);
    });
  });

  it('should support uppercase name mapping for names overlapped by class methods', () => {
    const headers = new AxiosHeaders({
      set: 'foo',
    });

    headers.set('get', 'bar');

    assert.strictEqual(headers.get('Set'), 'foo');
    assert.strictEqual(headers.get('Get'), 'bar');
  });

  describe('__proto__ as a header name', () => {
    // `__proto__` is a valid field name, but it is the one name the uppercase
    // mapping above cannot cover: it is inherited from Object.prototype rather
    // than declared on AxiosHeaders.prototype, so a plain write reaches the
    // Object.prototype setter instead of creating a header. It is stored under
    // the same kind of case variant `set` and `constructor` already use.
    it('should store it like any other header name', () => {
      const headers = new AxiosHeaders(
        new Map([
          ['__proto__', 'foo'],
          ['x-other', 'bar'],
        ])
      );

      assert.strictEqual(headers.get('__proto__'), 'foo');
      assert.strictEqual(headers.get('__PROTO__'), 'foo');
      assert.strictEqual(headers.has('__proto__'), true);
      assert.strictEqual(headers.get('x-other'), 'bar');
      assert.deepStrictEqual(Object.keys(headers).sort(), ['__Proto__', 'x-other']);
    });

    it('should not create an own __proto__ slot for Object.assign to copy', () => {
      const headers = new AxiosHeaders([
        ['__proto__', 'a'],
        ['__proto__', 'b'],
        ['x-other', 'bar'],
      ]);

      const assigned = Object.assign({}, headers);
      const spread = { ...headers };

      assert.strictEqual(Object.getPrototypeOf(assigned), Object.prototype);
      assert.strictEqual(Object.getPrototypeOf(spread), Object.prototype);
      assert.deepStrictEqual(assigned.__Proto__, ['a', 'b']);
      assert.deepStrictEqual(spread.__Proto__, ['a', 'b']);
    });

    it('should preserve it when parsing raw headers', () => {
      const headers = new AxiosHeaders(
        ' __proto__ : first\r\n__PROTO__: second\r\nX-Other: other'
      );

      headers.normalize();
      headers.normalize(true);

      assert.strictEqual(Object.getPrototypeOf(headers), AxiosHeaders.prototype);
      assert.strictEqual(headers.get('__proto__'), 'first, second');
      assert.strictEqual(headers.get('__PROTO__'), 'first, second');
      assert.strictEqual(headers.get('x-other'), 'other');
      assert.strictEqual(headers.toJSON().__Proto__, 'first, second');
      assert.strictEqual(headers.delete('__proto__'), true);
      assert.strictEqual(headers.has('__proto__'), false);
    });

    it('should accept a rewrite on a sealed instance', () => {
      const headers = new AxiosHeaders({ 'x-other': 'bar' });

      headers.set('__proto__', 'foo');
      Object.seal(headers);

      headers.set('__proto__', 'baz', true);

      assert.strictEqual(headers.get('__proto__'), 'baz');
    });

    it('should keep the instance usable when the value is an array', () => {
      const headers = new AxiosHeaders([
        ['__proto__', 'a'],
        ['__proto__', 'b'],
        ['x-other', 'bar'],
      ]);

      assert.strictEqual(Object.getPrototypeOf(headers), AxiosHeaders.prototype);
      assert.deepStrictEqual(headers.get('__proto__'), ['a', 'b']);
      assert.strictEqual(headers.get('x-other'), 'bar');
    });

    it('should delete it', () => {
      const headers = new AxiosHeaders(new Map([['__proto__', 'foo']]));

      assert.strictEqual(headers.delete('__proto__'), true);
      assert.strictEqual(headers.has('__proto__'), false);
      assert.deepStrictEqual(Object.keys(headers.toJSON()), []);
    });

    it('should survive normalize()', () => {
      const headers = new AxiosHeaders(new Map([['__proto__', 'foo']]));

      headers.normalize();
      assert.strictEqual(headers.get('__proto__'), 'foo');

      headers.normalize(true);
      assert.strictEqual(headers.get('__proto__'), 'foo');
    });

    describe.each([
      ['plain object', (name, value) => ({ [name]: value })],
      ['Map', (name, value) => new Map([[name, value]])],
      [
        'array of pairs',
        (name, value) => (Array.isArray(value) ? value : [value]).map((entry) => [name, entry]),
      ],
    ])('normalizing a padded name from a %s', (_source, createHeaders) => {
      for (const name of [' __proto__ ', '\t__proto__\t']) {
        for (const value of ['foo', ['a', 'b']]) {
          for (const format of [false, true]) {
            it(`preserves ${JSON.stringify(name)} with value ${JSON.stringify(value)} and format=${format}`, () => {
              const headers = new AxiosHeaders(createHeaders(name, value));

              headers.normalize(format);
              headers.normalize(format);

              assert.strictEqual(Object.getPrototypeOf(headers), AxiosHeaders.prototype);
              assert.deepStrictEqual(headers.get('__PROTO__'), value);
              assert.deepStrictEqual(Object.keys(headers), ['__Proto__']);

              const assigned = Object.assign({}, headers.toJSON());
              assert.strictEqual(Object.getPrototypeOf(assigned), Object.prototype);
              assert.deepStrictEqual(assigned.__Proto__, value);
              assert.strictEqual(headers.delete('__proto__'), true);
              assert.strictEqual(headers.has('__proto__'), false);
            });
          }
        }
      }
    });

    it('should not leak into other instances', () => {
      new AxiosHeaders(new Map([['__proto__', 'foo']]));

      assert.strictEqual(new AxiosHeaders().get('__proto__'), undefined);
      assert.strictEqual({}.foo, undefined);
    });
  });

  describe('get', () => {
    describe('filter', () => {
      it('should support RegExp', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(headers.get('foo', /^bar=(\w+)/)[1], 'value1');
        assert.strictEqual(headers.get('foo', /^foo=/), null);
      });

      it('should support function', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(
          headers.get('foo', (value, header) => {
            assert.strictEqual(value, 'bar=value1');
            assert.strictEqual(header, 'foo');
            return value;
          }),
          'bar=value1'
        );
        assert.strictEqual(
          headers.get('foo', () => false),
          false
        );
      });
    });
    describe('parameter parsing', () => {
      it('should preserve the legacy true parser behavior', () => {
        const headers = new AxiosHeaders();

        headers.set(
          'content-type',
          'multipart/form-data; charset=utf-8   ; boundary="----=_Part_123"'
        );

        assert.deepStrictEqual({ ...headers.get('content-type', true) }, {
          'multipart/form-data': undefined,
          charset: 'utf-8   ',
          boundary: '"----=_Part_123"',
        });
      });

      it('should opt in to normalized parameter parsing', () => {
        const headers = new AxiosHeaders();

        headers.set(
          'content-type',
          'multipart/form-data; charset=\t utf-8 \t ; boundary="----=_Part_123"'
        );

        assert.deepStrictEqual(
          { ...headers.get('content-type', AxiosHeaders.parseParameters) },
          {
            charset: 'utf-8',
            boundary: '----=_Part_123',
          }
        );
      });

      it('should keep commas and semicolons inside quoted parameter values', () => {
        const headers = new AxiosHeaders();

        headers.set('content-type', 'multipart/form-data; boundary="a,b;c"; title="one; two, three"');

        assert.deepStrictEqual(
          { ...headers.get('content-type', AxiosHeaders.parseParameters) },
          {
            boundary: 'a,b;c',
            title: 'one; two, three',
          }
        );
      });

      it('should decode quoted-pair DQUOTE and backslash characters', () => {
        const headers = new AxiosHeaders();

        headers.set('content-disposition', String.raw`attachment; filename="a\"b\\c.txt"`);

        assert.deepStrictEqual(
          { ...headers.get('content-disposition', AxiosHeaders.parseParameters) },
          {
            filename: 'a"b\\c.txt',
          }
        );
      });

      it('should preserve whitespace inside quotes and support empty quoted values', () => {
        const parameters = AxiosHeaders.parseParameters('text/plain; empty=""; padded=" value "');

        assert.deepStrictEqual({ ...parameters }, {
          empty: '',
          padded: ' value ',
        });
      });

      it('should preserve malformed quoted values without creating spurious parameters', () => {
        const unterminated = AxiosHeaders.parseParameters(
          'text/plain; name="unterminated; charset=utf-8'
        );
        const trailingData = AxiosHeaders.parseParameters(
          'text/plain; name="quoted"junk; charset=utf-8'
        );

        assert.deepStrictEqual({ ...unterminated }, {
          name: '"unterminated; charset=utf-8',
        });
        assert.deepStrictEqual({ ...trailingData }, {
          name: '"quoted"junk',
          charset: 'utf-8',
        });
      });

      it('should normalize names and safely ignore valueless or invalid parameters', () => {
        const parameters = AxiosHeaders.parseParameters(
          'text/plain; flag; BAD NAME=ignored; BOUNDARY=first; boundary=second; ' +
            '__proto__=unsafe; Constructor=unsafe; PROTOTYPE=unsafe'
        );

        assert.strictEqual(Object.getPrototypeOf(parameters), null);
        assert.deepStrictEqual({ ...parameters }, {
          boundary: 'second',
        });
      });

      it('should trim only RFC optional whitespace from unquoted values', () => {
        const parameters = AxiosHeaders.parseParameters('text/plain; charset=utf-8\u00a0');

        assert.strictEqual(parameters.charset, 'utf-8\u00a0');
      });
    });
  });

  describe('has', () => {
    it('should return true if the header is defined, otherwise false', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'bar=value1');

      assert.strictEqual(headers.has('foo'), true);
      assert.strictEqual(headers.has('bar'), false);
    });

    describe('filter', () => {
      it('should support RegExp', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(headers.has('foo', /^bar=(\w+)/), true);
        assert.strictEqual(headers.has('foo', /^foo=/), false);
      });

      it('should support function', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(
          headers.has('foo', function (value, header) {
            assert.strictEqual(this, headers);
            assert.strictEqual(value, 'bar=value1');
            assert.strictEqual(header, 'foo');
            return true;
          }),
          true
        );
        assert.strictEqual(
          headers.has('foo', () => false),
          false
        );
      });

      it('should support string pattern', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(headers.has('foo', 'value1'), true);
        assert.strictEqual(headers.has('foo', 'value2'), false);
      });
    });
  });

  describe('delete', () => {
    it('should delete the header', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'bar=value1');

      assert.strictEqual(headers.has('foo'), true);

      headers.delete('foo');

      assert.strictEqual(headers.has('foo'), false);
    });

    it('should return true if the header has been deleted, otherwise false', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'bar=value1');

      assert.strictEqual(headers.delete('bar'), false);

      assert.strictEqual(headers.delete('foo'), true);
    });

    it('should support headers array', () => {
      const headers = new AxiosHeaders();

      headers.set('foo', 'x');
      headers.set('bar', 'y');
      headers.set('baz', 'z');

      assert.strictEqual(headers.delete(['foo', 'baz']), true);

      assert.strictEqual(headers.has('foo'), false);
      assert.strictEqual(headers.has('bar'), true);
      assert.strictEqual(headers.has('baa'), false);
    });

    describe('filter', () => {
      it('should support RegExp', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(headers.has('foo'), true);

        headers.delete('foo', /baz=/);

        assert.strictEqual(headers.has('foo'), true);

        headers.delete('foo', /bar=/);

        assert.strictEqual(headers.has('foo'), false);
      });

      it('should support function', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        headers.delete('foo', function (value, header) {
          assert.strictEqual(this, headers);
          assert.strictEqual(value, 'bar=value1');
          assert.strictEqual(header, 'foo');
          return false;
        });

        assert.strictEqual(headers.has('foo'), true);

        assert.strictEqual(
          headers.delete('foo', () => true),
          true
        );

        assert.strictEqual(headers.has('foo'), false);
      });

      it('should support string pattern', () => {
        const headers = new AxiosHeaders();

        headers.set('foo', 'bar=value1');

        assert.strictEqual(headers.has('foo'), true);

        headers.delete('foo', 'baz');

        assert.strictEqual(headers.has('foo'), true);

        headers.delete('foo', 'bar');

        assert.strictEqual(headers.has('foo'), false);
      });
    });
  });

  describe('clear', () => {
    it('should clear all headers', () => {
      const headers = new AxiosHeaders({ x: 1, y: 2 });

      headers.clear();

      assert.deepStrictEqual({ ...headers.toJSON() }, {});
    });

    it('should clear matching headers if a matcher was specified', () => {
      const headers = new AxiosHeaders({ foo: 1, 'x-foo': 2, bar: 3 });

      assert.deepStrictEqual({ ...headers.toJSON() }, { foo: '1', 'x-foo': '2', bar: '3' });

      headers.clear(/^x-/);

      assert.deepStrictEqual({ ...headers.toJSON() }, { foo: '1', bar: '3' });
    });

    it('should call a function matcher with the headers instance as this', () => {
      const headers = new AxiosHeaders({ foo: 1, 'x-foo': 2, bar: 3 });

      assert.strictEqual(
        headers.clear(function (value, header) {
          assert.strictEqual(this, headers);
          assert.strictEqual(value, this.get(header));
          return header.startsWith('x-');
        }),
        true
      );

      assert.deepStrictEqual({ ...headers.toJSON() }, { foo: '1', bar: '3' });
    });
  });

  describe('toJSON', () => {
    it('should return headers object with original headers case', () => {
      const headers = new AxiosHeaders({
        Foo: 'x',
        bAr: 'y',
      });

      assert.deepStrictEqual(
        { ...headers.toJSON() },
        {
          Foo: 'x',
          bAr: 'y',
        }
      );
    });
  });

  describe('accessors', () => {
    it('should support get accessor', () => {
      const headers = new AxiosHeaders({
        foo: 1,
      });

      headers.constructor.accessor('foo');

      assert.strictEqual(typeof headers.getFoo, 'function');
      assert.strictEqual(headers.getFoo(), '1');
    });

    it('should support set accessor', () => {
      const headers = new AxiosHeaders({
        foo: 1,
      });

      headers.constructor.accessor('foo');

      assert.strictEqual(typeof headers.setFoo, 'function');
      headers.setFoo(2);
      assert.strictEqual(headers.getFoo(), '2');
    });

    it('should support has accessor', () => {
      const headers = new AxiosHeaders({
        foo: 1,
      });

      headers.constructor.accessor('foo');

      assert.strictEqual(typeof headers.hasFoo, 'function');
      assert.strictEqual(headers.hasFoo(), true);
    });

    it('should not overwrite built-in accessor descriptors when re-registered', () => {
      const names = ['getContentType', 'setContentType', 'hasContentType'];
      const originalDescriptors = Object.fromEntries(
        names.map((name) => [name, Object.getOwnPropertyDescriptor(AxiosHeaders.prototype, name)])
      );

      try {
        AxiosHeaders.accessor('Content-Type');
        AxiosHeaders.accessor('content-type');

        names.forEach((name) => {
          assert.deepStrictEqual(
            Object.getOwnPropertyDescriptor(AxiosHeaders.prototype, name),
            originalDescriptors[name]
          );
        });

        const headers = new AxiosHeaders({ 'Content-Type': 'application/json' });
        headers.set('getContentType', 'literal-value');

        assert.strictEqual(headers.get('getContentType'), 'literal-value');
        assert.strictEqual(headers.getContentType(), 'application/json');
      } finally {
        names.forEach((name) => {
          Object.defineProperty(AxiosHeaders.prototype, name, originalDescriptors[name]);
        });
      }
    });

    it('should preserve existing custom accessors across repeated calls', () => {
      class CustomHeaders extends AxiosHeaders {}

      CustomHeaders.accessor('X-First');
      const firstGetter = CustomHeaders.prototype.getXFirst;

      CustomHeaders.accessor('X-Second');
      CustomHeaders.accessor('x-first');

      assert.strictEqual(CustomHeaders.prototype.getXFirst, firstGetter);

      const headers = new CustomHeaders({ 'X-First': '1', 'X-Second': '2' });
      assert.strictEqual(headers.getXFirst(), '1');
      assert.strictEqual(headers.getXSecond(), '2');
    });

    it('should isolate custom accessor registrations between parent and subclasses', () => {
      class ParentHeaders extends AxiosHeaders {}
      class ChildA extends ParentHeaders {}
      class ChildB extends ParentHeaders {}

      ChildA.accessor('X-Scoped');
      ChildA.accessor('Content-Type');

      assert.strictEqual(typeof ChildA.prototype.getXScoped, 'function');
      assert.strictEqual(ParentHeaders.prototype.getXScoped, undefined);
      assert.strictEqual(ChildB.prototype.getXScoped, undefined);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(ChildA.prototype, 'getContentType'), false);

      const childA = new ChildA({ 'Content-Type': 'text/plain', 'X-Scoped': 'a' });
      childA.set('getContentType', 'literal-value');
      assert.strictEqual(childA.getContentType(), 'text/plain');
      assert.strictEqual(childA.getXScoped(), 'a');

      ChildB.accessor('X-Scoped');
      assert.strictEqual(typeof ChildB.prototype.getXScoped, 'function');
      assert.strictEqual(new ChildB({ 'X-Scoped': 'b' }).getXScoped(), 'b');

      ParentHeaders.accessor('X-Scoped');
      assert.strictEqual(typeof ParentHeaders.prototype.getXScoped, 'function');
      assert.strictEqual(new ParentHeaders({ 'X-Scoped': 'parent' }).getXScoped(), 'parent');
    });

    it('should detect accessors added to a parent after a subclass initializes its registry', () => {
      class ParentHeaders extends AxiosHeaders {}
      class ChildHeaders extends ParentHeaders {}

      ChildHeaders.accessor('X-Seed');
      ParentHeaders.accessor('X-Later');
      ChildHeaders.accessor('X-Later');

      ['getXLater', 'setXLater', 'hasXLater'].forEach((method) => {
        assert.strictEqual(typeof ParentHeaders.prototype[method], 'function');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(ChildHeaders.prototype, method), false);
        assert.strictEqual(ChildHeaders.prototype[method], ParentHeaders.prototype[method]);
      });

      const child = new ChildHeaders({ 'X-Seed': 'seed', 'X-Later': 'v' });
      assert.strictEqual(child.getXSeed(), 'seed');
      assert.strictEqual(child.getXLater(), 'v');
      assert.strictEqual(child.hasXLater(), true);
      child.setXLater('updated');
      assert.strictEqual(child.getXLater(), 'updated');
    });

    it('should detect out-of-order ancestor accessors across multi-level subclasses', () => {
      class ParentHeaders extends AxiosHeaders {}
      class ChildHeaders extends ParentHeaders {}
      class GrandChildHeaders extends ChildHeaders {}

      GrandChildHeaders.accessor('X-Leaf');
      ParentHeaders.accessor('X-Root');
      ChildHeaders.accessor('X-Root');
      GrandChildHeaders.accessor('X-Root');

      ['getXRoot', 'setXRoot', 'hasXRoot'].forEach((method) => {
        assert.strictEqual(typeof ParentHeaders.prototype[method], 'function');
        assert.strictEqual(Object.prototype.hasOwnProperty.call(ChildHeaders.prototype, method), false);
        assert.strictEqual(
          Object.prototype.hasOwnProperty.call(GrandChildHeaders.prototype, method),
          false
        );
        assert.strictEqual(ChildHeaders.prototype[method], ParentHeaders.prototype[method]);
        assert.strictEqual(GrandChildHeaders.prototype[method], ParentHeaders.prototype[method]);
      });

      assert.strictEqual(new ParentHeaders({ 'X-Root': 'p' }).getXRoot(), 'p');
      assert.strictEqual(new ChildHeaders({ 'X-Root': 'c' }).getXRoot(), 'c');

      const grandChild = new GrandChildHeaders({ 'X-Leaf': 'leaf', 'X-Root': 'g' });
      assert.strictEqual(grandChild.getXLeaf(), 'leaf');
      assert.strictEqual(grandChild.getXRoot(), 'g');
      assert.strictEqual(grandChild.hasXRoot(), true);
      grandChild.setXRoot('g2');
      assert.strictEqual(grandChild.getXRoot(), 'g2');
    });

    it('should register accessors for header names present on Object.prototype', () => {
      class ProtoKeyHeaders extends AxiosHeaders {}

      ProtoKeyHeaders.accessor('constructor');

      assert.strictEqual(typeof ProtoKeyHeaders.prototype.getConstructor, 'function');
      const headers = new ProtoKeyHeaders({ constructor: 'custom-ctor' });
      assert.strictEqual(headers.getConstructor(), 'custom-ctor');

      Object.prototype['x-polluted-accessor'] = true;
      try {
        ProtoKeyHeaders.accessor('X-Polluted-Accessor');
        assert.strictEqual(typeof ProtoKeyHeaders.prototype.getXPollutedAccessor, 'function');
        const pollutedHeaders = new ProtoKeyHeaders({ 'X-Polluted-Accessor': 'ok' });
        assert.strictEqual(pollutedHeaders.getXPollutedAccessor(), 'ok');
      } finally {
        delete Object.prototype['x-polluted-accessor'];
      }
    });

    it('should ignore empty or nullish header names', () => {
      class EmptyNameHeaders extends AxiosHeaders {}
      const beforeKeys = Object.getOwnPropertyNames(EmptyNameHeaders.prototype);

      EmptyNameHeaders.accessor(['', '   ', null, undefined]);

      assert.deepStrictEqual(Object.getOwnPropertyNames(EmptyNameHeaders.prototype), beforeKeys);
    });
  });

  describe('encoding accessors', () => {
    it('should support the Content-Encoding shortcuts', () => {
      const headers = new AxiosHeaders({ 'Content-Encoding': 'gzip' });

      assert.strictEqual(headers.getContentEncoding(), 'gzip');
      assert.strictEqual(headers.hasContentEncoding(), true);
      assert.deepStrictEqual(Object.keys(headers.getContentEncoding(true)), ['gzip']);
      assert.strictEqual(headers.getContentEncoding(/gz/)[0], 'gz');

      assert.strictEqual(headers.setContentEncoding('br'), headers);
      assert.strictEqual(headers.get('content-encoding'), 'br');
      assert.strictEqual(headers.hasContentEncoding('br'), true);
    });

    it('should support the Accept-Encoding shortcuts', () => {
      const headers = new AxiosHeaders({ 'Accept-Encoding': 'gzip, br' });

      assert.strictEqual(headers.getAcceptEncoding(), 'gzip, br');
      assert.strictEqual(headers.hasAcceptEncoding(), true);
      assert.deepStrictEqual(Object.keys(headers.getAcceptEncoding(true)), ['gzip', 'br']);
      assert.strictEqual(headers.getAcceptEncoding(/br/)[0], 'br');

      assert.strictEqual(headers.setAcceptEncoding('deflate'), headers);
      assert.strictEqual(headers.get('accept-encoding'), 'deflate');
      assert.strictEqual(headers.hasAcceptEncoding('deflate'), true);
    });
  });

  it('should be caseless', () => {
    const headers = new AxiosHeaders({
      fOo: 1,
    });

    assert.strictEqual(headers.get('Foo'), '1');
    assert.strictEqual(headers.get('foo'), '1');

    headers.set('foo', 2);

    assert.strictEqual(headers.get('foO'), '2');
    assert.strictEqual(headers.get('fOo'), '2');

    assert.strictEqual(headers.has('fOo'), true);

    headers.delete('FOO');

    assert.strictEqual(headers.has('fOo'), false);
  });

  describe('normalize()', () => {
    it('should support auto-formatting', () => {
      const headers = new AxiosHeaders({
        fOo: 1,
        'x-foo': 2,
        'y-bar-bAz': 3,
      });

      assert.deepStrictEqual(
        { ...headers.normalize(true).toJSON() },
        {
          Foo: '1',
          'X-Foo': '2',
          'Y-Bar-Baz': '3',
        }
      );
    });

    it('should support external defined values', () => {
      const headers = new AxiosHeaders({
        foo: '1',
      });

      headers.Foo = 2;
      headers.bar = 3;

      assert.deepStrictEqual(
        { ...headers.normalize().toJSON() },
        {
          foo: '2',
          bar: '3',
        }
      );
    });

    it('should support array values', () => {
      const headers = new AxiosHeaders({
        foo: [1, 2, 3],
      });

      assert.deepStrictEqual(
        { ...headers.normalize().toJSON() },
        {
          foo: ['1', '2', '3'],
        }
      );
    });
  });

  describe('AxiosHeaders.concat', () => {
    it('should concatenate plain headers into an AxiosHeader instance', () => {
      const a = { a: 1 };
      const b = { b: 2 };
      const c = { c: 3 };
      const headers = AxiosHeaders.concat(a, b, c);

      assert.deepStrictEqual(
        { ...headers.toJSON() },
        {
          a: '1',
          b: '2',
          c: '3',
        }
      );
    });

    it('should concatenate raw headers into an AxiosHeader instance', () => {
      const a = 'a:1\nb:2';
      const b = 'c:3\nx:4';
      const headers = AxiosHeaders.concat(a, b);

      assert.deepStrictEqual(
        { ...headers.toJSON() },
        {
          a: '1',
          b: '2',
          c: '3',
          x: '4',
        }
      );
    });

    it('should concatenate Axios headers into a new AxiosHeader instance', () => {
      const a = new AxiosHeaders({ x: 1 });
      const b = new AxiosHeaders({ y: 2 });
      const headers = AxiosHeaders.concat(a, b);

      assert.deepStrictEqual(
        { ...headers.toJSON() },
        {
          x: '1',
          y: '2',
        }
      );
    });
  });

  describe('toString', () => {
    it('should serialize AxiosHeader instance to a raw headers string', () => {
      assert.deepStrictEqual(new AxiosHeaders({ x: 1, y: 2 }).toString(), 'x: 1\ny: 2');
    });
  });

  describe('getSetCookie', () => {
    it('should return set-cookie', () => {
      const headers = new AxiosHeaders('Set-Cookie: key=val;\n' + 'Set-Cookie: key2=val2;\n');

      assert.deepStrictEqual(headers.getSetCookie(), ['key=val;', 'key2=val2;']);
    });

    it('should return programmatic set-cookie as an array', () => {
      const headers = new AxiosHeaders();

      headers.set('set-cookie', 'key=val;');

      assert.deepStrictEqual(headers.getSetCookie(), ['key=val;']);
    });

    it('should return programmatic empty set-cookie as an array', () => {
      const headers = new AxiosHeaders();

      headers.set('set-cookie', '');

      assert.deepStrictEqual(headers.getSetCookie(), ['']);
    });

    it('should return empty set-cookie', () => {
      assert.deepStrictEqual(new AxiosHeaders().getSetCookie(), []);
    });
  });

  describe('large header sets', () => {
    const count = 2000;
    const raw = Object.fromEntries(Array.from({ length: count }, (_, i) => [`X-Header-${i}`, 'v']));

    it('builds and normalizes them without per-header key scans', () => {
      const toLowerCase = String.prototype.toLowerCase;
      let calls = 0;

      try {
        String.prototype.toLowerCase = function () {
          calls++;
          return toLowerCase.call(this);
        };

        const headers = new AxiosHeaders(raw);
        headers.normalize();
        headers.normalize(true);
        transformData.call({ ...defaults, headers: {} }, defaults.transformResponse, {
          headers,
          data: '',
        });
      } finally {
        String.prototype.toLowerCase = toLowerCase;
      }

      assert.ok(calls < 20 * count, `toLowerCase called ${calls} times`);
    });

    it('normalizes them without findKey lookups', () => {
      const headers = new AxiosHeaders(raw);
      const spy = vi.spyOn(utils, 'findKey');

      try {
        headers.normalize();
        assert.strictEqual(spy.mock.calls.length, 0);
      } finally {
        spy.mockRestore();
      }
    });

    it('uses one findKey lookup for a single header', () => {
      const headers = new AxiosHeaders(raw);
      const spy = vi.spyOn(utils, 'findKey');

      try {
        headers.set('x-header-0', 'changed');
        assert.strictEqual(spy.mock.calls.length, 1);
        assert.strictEqual(headers['X-Header-0'], 'changed');
      } finally {
        spy.mockRestore();
      }
    });

    it('keeps the first casing and merges case variants', () => {
      const headers = new AxiosHeaders({ 'X-Name': 'first' });

      headers.set({ 'x-name': 'second', 'X-NAME': 'third' });
      headers['X-name'] = 'direct';
      headers.normalize();

      assert.deepStrictEqual(Object.keys(headers), ['X-Name']);
      assert.strictEqual(headers.get('x-name'), 'direct');
    });

    it('keeps reserved and set-cookie names working in one call', () => {
      const headers = new AxiosHeaders();

      headers.set({ set: 'a', Set: 'b', 'set-cookie': ['c', 'd'], constructor: 'e' });

      assert.strictEqual(headers.get('set'), 'b');
      assert.deepStrictEqual(headers.get('set-cookie'), ['c', 'd']);
      assert.strictEqual(Object.getPrototypeOf(headers), AxiosHeaders.prototype);
    });
  });
});

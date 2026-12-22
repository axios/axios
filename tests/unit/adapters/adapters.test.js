import { beforeEach, describe, it } from 'vitest';
import assert from 'assert';
import adapters from '../../../lib/adapters/adapters.js';
import AxiosError from '../../../lib/core/AxiosError.js';

describe('adapters', () => {
  const store = { ...adapters.adapters };

  beforeEach(() => {
    Object.keys(adapters.adapters).forEach((name) => {
      delete adapters.adapters[name];
    });

    Object.assign(adapters.adapters, store);
  });

  it('should support loading by fn handle', () => {
    const adapter = () => {};
    assert.strictEqual(adapters.getAdapter(adapter), adapter);
  });

  it('should support loading by name', () => {
    const adapter = () => {};
    adapters.adapters.testadapter = adapter;
    assert.strictEqual(adapters.getAdapter('testAdapter'), adapter);
  });

  it('should detect adapter unavailable status', () => {
    adapters.adapters.testadapter = null;
    assert.throws(() => adapters.getAdapter('testAdapter'), /is not available in the build/);
  });

  it('should detect adapter unsupported status', () => {
    adapters.adapters.testadapter = false;
    assert.throws(
      () => adapters.getAdapter('testAdapter'),
      (err) => {
        assert.ok(err instanceof AxiosError);
        assert.strictEqual(err.code, AxiosError.ERR_NOT_SUPPORT);
        assert.match(err.message, /is not supported by the environment/);
        return true;
      }
    );
  });

  it('should pass the config to adapter getters', () => {
    const adapter = () => {};
    const config = { env: {} };
    let received;

    adapters.adapters.testadapter = {
      get: (c) => {
        received = c;
        return adapter;
      },
    };

    assert.strictEqual(adapters.getAdapter('testAdapter', config), adapter);
    assert.strictEqual(received, config);
  });

  it('should reject adapter names inherited from the prototype chain', () => {
    for (const name of ['constructor', 'Constructor', '__proto__']) {
      assert.throws(
        () => adapters.getAdapter(name),
        (err) => {
          assert.ok(err instanceof AxiosError);
          assert.strictEqual(err.message, `Unknown adapter '${name}'`);
          return true;
        }
      );
    }
  });

  it('should resolve an own adapter named constructor', () => {
    const adapter = () => {};
    adapters.adapters.constructor = adapter;
    assert.strictEqual(adapters.getAdapter('constructor'), adapter);
  });

  it('should pick suitable adapter from the list', () => {
    const adapter = () => {};

    Object.assign(adapters.adapters, {
      foo: false,
      bar: null,
      baz: adapter,
    });

    assert.strictEqual(adapters.getAdapter(['foo', 'bar', 'baz']), adapter);
  });
});

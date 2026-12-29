import { afterEach, describe, it, vi } from 'vitest';
import assert from 'assert';
import { startHTTPServer, stopHTTPServer } from '../setup/server.js';

// In Node.js these globals are lazy: the first read of any of them loads the bundled undici.
const LAZY_GLOBALS = ['Request', 'Response', 'FormData'];

const watchGlobals = () => {
  const reads = [];
  const originals = LAZY_GLOBALS.map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]);

  originals.forEach(([name, descriptor]) => {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        reads.push(name);
        return descriptor.value;
      },
    });
  });

  return {
    reads,
    restore: () =>
      originals.forEach(([name, descriptor]) =>
        Object.defineProperty(globalThis, name, descriptor)
      ),
  };
};

describe('lazy web globals', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('are not read by importing axios or by requests through the http adapter', async () => {
    const server = await startHTTPServer((req, res) => {
      req.resume();
      req.on('end', () => res.end('{"ok":true}'));
    });
    const url = `http://localhost:${server.address().port}/`;

    vi.resetModules();
    const watched = watchGlobals();

    try {
      const { default: axios } = await import('../../index.js');
      assert.deepStrictEqual(watched.reads, [], 'read on import');

      await axios.get(url);
      await axios.post(url, { a: 1 });
      await axios.post(url, 'a=1');
      await axios.post(url, Buffer.from('a'));
      await axios.post(url, new URLSearchParams({ a: '1' }));
      assert.deepStrictEqual(watched.reads, [], 'read by the http adapter');

      await axios.get(url, { adapter: 'fetch' });
      assert.ok(watched.reads.includes('Request'), 'the fetch adapter reads Request when used');
    } finally {
      watched.restore();
      await stopHTTPServer(server);
    }
  });

  it('still recognizes a global FormData without a toStringTag', async () => {
    class PolyfilledFormData {
      append() {}
    }

    vi.resetModules();
    vi.stubGlobal('FormData', PolyfilledFormData);

    try {
      const { default: utils } = await import('../../lib/utils.js');

      assert.strictEqual(utils.isFormData(new PolyfilledFormData()), true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not need a global FormData to reject other objects with an append method', async () => {
    class Appendable {
      append() {}
    }

    vi.resetModules();
    vi.stubGlobal('FormData', undefined);

    try {
      const { default: utils } = await import('../../lib/utils.js');

      assert.strictEqual(utils.isFormData(new Appendable()), false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('still exports no fetch adapter when the runtime has no fetch', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', undefined);

    try {
      const { default: adapter } = await import('../../lib/adapters/fetch.js');

      assert.strictEqual(adapter, false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

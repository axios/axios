import { afterEach, describe, expect, it, vi } from 'vitest';

describe('utils::setImmediate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('should use setTimeout instead of postMessage when running outside a Window', async () => {
    vi.stubGlobal('setImmediate', undefined);
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('postMessage', () => {
      throw new TypeError('DedicatedWorkerGlobalScope.postMessage expects a transfer list');
    });
    vi.resetModules();

    const { default: utils } = await import('../../../lib/utils.js');

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('setImmediate callback did not run')), 1000);
      utils.setImmediate(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
});

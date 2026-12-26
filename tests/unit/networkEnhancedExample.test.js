import { afterEach, describe, expect, it, vi } from 'vitest';
import enhanceNetworkError from '../../examples/network_enhanced.js';

describe('enhanced network error example', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('preserves HTTP error classification when navigator has no onLine property', () => {
    vi.stubGlobal('navigator', {});
    const error = Object.assign(new Error('Request failed'), { response: { status: 503 } });

    expect(enhanceNetworkError(error).code).toBe('ERR_SERVER');
  });

  it('reports offline when the browser explicitly signals it', () => {
    vi.stubGlobal('navigator', { onLine: false });

    expect(enhanceNetworkError(new Error('Network Error')).code).toBe('ERR_NO_INTERNET');
  });
});

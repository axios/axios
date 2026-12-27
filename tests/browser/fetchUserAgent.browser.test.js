import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

const URL_UNDER_TEST = 'https://api.example.com/data';

const captureFetchRequest = async (config = {}) => {
  let captured;

  await axios.get(URL_UNDER_TEST, {
    ...config,
    adapter: 'fetch',
    env: {
      fetch(input) {
        captured = input;
        return Promise.resolve(new Response('ok'));
      },
    },
  });

  return captured;
};

// What this browser keeps when a script sets User-Agent on a Request. Chromium drops
// a script-set User-Agent; Firefox and WebKit keep it.
const browserUserAgentFor = (value) =>
  new Request(URL_UNDER_TEST, { headers: { 'User-Agent': value } }).headers.get('user-agent');

const captureWorkerUserAgent = async (headers) => {
  const worker = new Worker(new URL('./fetchUserAgent.worker.js', import.meta.url), {
    type: 'module',
  });

  try {
    const result = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message || 'worker error'));
      worker.postMessage({ headers });
    });

    if (result.error) {
      throw new Error(result.error);
    }

    return result.userAgent;
  } finally {
    worker.terminate();
  }
};

// Only Firefox and WebKit can fail the default User-Agent tests, because Chromium strips
// the header either way. The Chromium-only `browser` project cannot catch this regression;
// it is covered by the `browser-headless` project (`npm run test:vitest:browser:headless`).
describe('fetch adapter User-Agent in browsers', () => {
  it('does not add a default User-Agent header, which would force a CORS preflight', async () => {
    const request = await captureFetchRequest();

    expect(request.headers.has('user-agent')).toBe(false);
  });

  it('still passes a caller-supplied User-Agent to fetch', async () => {
    const request = await captureFetchRequest({ headers: { 'User-Agent': 'my-app/1.0' } });

    expect(request.headers.get('user-agent')).toBe(browserUserAgentFor('my-app/1.0'));
  });

  describe('in a web worker', () => {
    it('does not add a default User-Agent header', async () => {
      expect(await captureWorkerUserAgent()).toBe(null);
    });

    it('still passes a caller-supplied User-Agent to fetch', async () => {
      expect(await captureWorkerUserAgent({ 'User-Agent': 'my-app/1.0' })).toBe(
        browserUserAgentFor('my-app/1.0')
      );
    });
  });
});

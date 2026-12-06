import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

const captureFetchRequest = async (config = {}) => {
  let captured;

  await axios.get('https://api.example.com/data', {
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

// Chromium drops a script-set User-Agent from a Request, while Firefox and WebKit keep it.
const canSetUserAgent = new Request('https://api.example.com/', {
  headers: { 'User-Agent': 'probe' },
}).headers.has('user-agent');

describe('fetch adapter User-Agent in browsers', () => {
  // Only Firefox and WebKit can fail this test, because Chromium strips the header
  // either way. Keep them in the browser matrix or this regression goes uncovered.
  it('does not add a default User-Agent header, which would force a CORS preflight', async () => {
    const request = await captureFetchRequest();

    expect(request.headers.has('user-agent')).toBe(false);
  });

  it.skipIf(!canSetUserAgent)('still passes a caller-supplied User-Agent to fetch', async () => {
    const request = await captureFetchRequest({ headers: { 'User-Agent': 'my-app/1.0' } });

    expect(request.headers.get('user-agent')).toBe('my-app/1.0');
  });
});

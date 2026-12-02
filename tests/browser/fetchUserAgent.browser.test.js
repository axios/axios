import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

const captureFetchRequest = async () => {
  let captured;

  await axios.get('https://api.example.com/data', {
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

describe('fetch adapter User-Agent in browsers', () => {
  it('does not add a default User-Agent header, which would force a CORS preflight', async () => {
    const request = await captureFetchRequest();

    expect(request.headers.has('user-agent')).toBe(false);
  });
});

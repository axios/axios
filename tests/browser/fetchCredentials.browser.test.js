import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

describe('fetch adapter credentials', () => {
  [
    [undefined, 'same-origin'],
    [false, 'same-origin'],
    [null, 'same-origin'],
    [true, 'include'],
  ].forEach(([withCredentials, expected]) => {
    it(`sends ${expected} credentials when withCredentials is ${withCredentials}`, async () => {
      let captured;
      const response = await axios.get('/credentials', {
        adapter: 'fetch',
        withCredentials,
        env: {
          fetch(input) {
            captured = input;
            return Promise.resolve(new Response('ok'));
          },
        },
      });

      expect(response.data).toBe('ok');
      expect(captured.credentials).toBe(expected);
    });
  });
});

import { describe, expect, it } from 'vitest';
import { AxiosError } from '../../index.js';
import platform from '../../lib/platform/index.js';

// Node agents are labeled during AxiosError#toJSON() by a replacer that only
// the Node platform provides, so browser builds leave that code out. The
// snapshot must still be built, and redaction applied, without it.
describe('AxiosError#toJSON in browsers', () => {
  class Agent {
    constructor() {
      this.options = { keepAlive: true };
    }
  }

  it('uses the browser platform, which has no agent replacer', () => {
    expect(platform.isBrowser).toBe(true);
    expect(platform.createAgentReplacer).toBeUndefined();
  });

  it('serializes the config without the agent replacer', () => {
    const error = new AxiosError('boom', 'ERR_TEST', {
      url: '/upload',
      httpAgent: new Agent(),
      list: [new Agent()],
    });

    expect(JSON.parse(JSON.stringify(error)).config).toEqual({
      url: '/upload',
      httpAgent: { options: { keepAlive: true } },
      list: [{ options: { keepAlive: true } }],
    });
  });

  it('redacts the config without the agent replacer', () => {
    const error = new AxiosError('boom', 'ERR_TEST', {
      url: '/upload',
      headers: { Authorization: 'secret', Accept: 'application/json' },
      httpAgent: new Agent(),
      list: [{ token: 'secret' }],
      redact: ['authorization', 'token'],
    });

    expect(JSON.parse(JSON.stringify(error)).config).toEqual({
      url: '/upload',
      headers: { Authorization: '[REDACTED ****]', Accept: 'application/json' },
      httpAgent: { options: { keepAlive: true } },
      list: [{ token: '[REDACTED ****]' }],
      redact: ['authorization', 'token'],
    });
  });
});

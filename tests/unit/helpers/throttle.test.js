import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import throttle from '../../../lib/helpers/throttle.js';

describe('helpers::throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should flush the last pending arguments', () => {
    const listener = vi.fn();
    const [throttled, flush] = throttle(listener, 1);

    throttled('first');
    throttled('pending');
    flush('ignored lifecycle argument');
    vi.runAllTimers();

    expect(listener.mock.calls).toEqual([['first'], ['pending']]);
  });

  it('should replace pending arguments only through the explicit force function', () => {
    const listener = vi.fn();
    const [throttled, flush, force] = throttle(listener, 1);

    throttled('first');
    throttled('pending');
    force('replacement');
    flush();
    vi.runAllTimers();

    expect(listener.mock.calls).toEqual([['first'], ['replacement']]);
  });

  // https://github.com/axios/axios/issues/11338
  it('should skip trailing timers whose ids were dropped by a wrapped setTimeout', () => {
    const listener = vi.fn();
    const [throttled, flush] = throttle(listener, 1);
    const originalSetTimeout = globalThis.setTimeout;
    // Third-party wrapper that schedules the callback but drops the timer id,
    // so clearTimeout inside invoke()/flush() cannot cancel the trailing timer
    // and every call inside the window queues another orphan timer.
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...rest) => {
      originalSetTimeout(fn, ms, ...rest);
      return undefined;
    });

    try {
      throttled('first');
      throttled('second');
      throttled('pending');
      flush();

      expect(spy).toHaveBeenCalledTimes(2);
      expect(() => vi.runAllTimers()).not.toThrow();
    } finally {
      spy.mockRestore();
    }

    expect(listener.mock.calls).toEqual([['first'], ['pending']]);
  });
});

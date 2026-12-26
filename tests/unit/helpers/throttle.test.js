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

  it('should deliver the latest pending arguments from the trailing timer', () => {
    const listener = vi.fn();
    const [throttled] = throttle(listener, 1);

    throttled('first');
    throttled('second');
    throttled('latest');

    expect(listener.mock.calls).toEqual([['first']]);

    vi.advanceTimersByTime(1000);

    expect(listener.mock.calls).toEqual([['first'], ['latest']]);
  });

  it('should cancel the trailing timer on flush and restart the window from the flush', () => {
    const listener = vi.fn();
    const [throttled, flush] = throttle(listener, 1);

    throttled('first');
    vi.advanceTimersByTime(100);
    throttled('second');
    throttled('pending');
    vi.advanceTimersByTime(100);
    flush();
    vi.advanceTimersByTime(100);
    throttled('next');
    vi.advanceTimersByTime(800);

    expect(listener.mock.calls).toEqual([['first'], ['pending']]);

    vi.advanceTimersByTime(100);

    expect(listener.mock.calls).toEqual([['first'], ['pending'], ['next']]);
  });

  it('should not swallow listener errors thrown from the trailing timer', () => {
    const [throttled] = throttle((value) => {
      if (value === 'boom') {
        throw new Error('boom');
      }
    }, 1);

    throttled('first');
    throttled('boom');

    expect(() => vi.advanceTimersByTime(1000)).toThrow('boom');
  });

  // https://github.com/axios/axios/issues/11338
  it('should skip trailing timers whose ids were dropped by a wrapped setTimeout', () => {
    const listener = vi.fn();
    const [throttled, flush] = throttle(listener, 1);
    // beforeEach installed Vitest's fake timers, so this is the fake setTimeout:
    // the wrapper below still schedules on the fake clock, and vi.runAllTimers()
    // fires the orphan timers synchronously inside this test.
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

      expect(spy).toHaveBeenCalled();
      expect(() => vi.runAllTimers()).not.toThrow();
    } finally {
      spy.mockRestore();
    }

    expect(listener.mock.calls).toEqual([['first'], ['pending']]);
  });
});

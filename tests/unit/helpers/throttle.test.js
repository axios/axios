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

  it('should wait at most one interval when the system clock moves backward', () => {
    const listener = vi.fn();
    const [throttled] = throttle(listener, 1);

    throttled('first');
    vi.setSystemTime(Date.now() - 60000);
    throttled('pending');
    vi.advanceTimersByTime(999);
    throttled('latest');
    expect(listener.mock.calls).toEqual([['first']]);

    vi.advanceTimersByTime(1);
    expect(listener.mock.calls).toEqual([['first'], ['latest']]);

    throttled('next');
    vi.advanceTimersByTime(1000);
    expect(listener.mock.calls).toEqual([['first'], ['latest'], ['next']]);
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

    expect(vi.getTimerCount()).toBe(0);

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

  it('should not redeliver pending arguments after the listener throws', () => {
    const listener = vi.fn((value) => {
      if (value === 'boom') {
        throw new Error('boom');
      }
    });
    const [throttled, flush] = throttle(listener, 1);

    throttled('first');
    throttled('boom');

    expect(() => flush()).toThrow('boom');

    flush();
    vi.runAllTimers();

    expect(listener.mock.calls).toEqual([['first'], ['boom']]);
  });

  // https://github.com/axios/axios/issues/11338
  describe.each([
    ['no timer id', undefined],
    ['a timer id that clearTimeout cannot cancel', 12345],
  ])('when a wrapped setTimeout returns %s', (_, returnedId) => {
    let spy;

    beforeEach(() => {
      // The outer beforeEach installed Vitest's fake timers, so this wraps the fake
      // setTimeout: orphan timers stay on the fake clock and only the id is lost.
      const originalSetTimeout = globalThis.setTimeout;
      spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...rest) => {
        originalSetTimeout(fn, ms, ...rest);
        return returnedId;
      });
    });

    afterEach(() => {
      spy.mockRestore();
    });

    it('should not throw when orphaned trailing timers fire after their arguments were delivered', () => {
      const listener = vi.fn();
      const [throttled, flush] = throttle(listener, 1);

      throttled('first');
      throttled('second');
      throttled('pending');

      expect(spy).toHaveBeenCalledTimes(1);

      flush();

      expect(vi.getTimerCount()).toBe(1);
      expect(() => vi.runAllTimers()).not.toThrow();
      expect(listener.mock.calls).toEqual([['first'], ['pending']]);
    });

    it('should not let an orphaned trailing timer deliver later arguments early', () => {
      const listener = vi.fn();
      const [throttled, flush] = throttle(listener, 1);

      throttled('first');
      vi.advanceTimersByTime(100);
      throttled('pending');
      vi.advanceTimersByTime(400);
      flush();
      vi.advanceTimersByTime(100);
      throttled('next');
      vi.advanceTimersByTime(899);

      expect(listener.mock.calls).toEqual([['first'], ['pending']]);

      vi.advanceTimersByTime(1);

      expect(listener.mock.calls).toEqual([['first'], ['pending'], ['next']]);
    });
  });
});

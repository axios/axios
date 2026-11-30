import { describe, it, expect, vi, afterEach } from 'vitest';
import composeSignals from '../../../lib/helpers/composeSignals.js';

describe('helpers::composeSignals', () => {
  it('registers abort listeners as once-only listeners', () => {
    const controller = new AbortController();
    const calls = [];
    const nativeAdd = controller.signal.addEventListener.bind(controller.signal);

    controller.signal.addEventListener = (type, fn, options) => {
      calls.push({ type, options });
      return nativeAdd(type, fn, options);
    };

    const signal = composeSignals([controller.signal]);

    try {
      expect(calls).toHaveLength(1);
      expect(calls[0]).toEqual({ type: 'abort', options: { once: true } });
    } finally {
      signal.unsubscribe();
    }
  });

  describe('timeout > 2^31-1 (#11505)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not abort immediately when the timeout exceeds the signed 32-bit timer range', () => {
      vi.useFakeTimers();

      const signal = composeSignals([null], 2 ** 31);

      try {
        vi.advanceTimersByTime(60000);

        expect(signal.aborted).toBe(false);
      } finally {
        signal.unsubscribe();
      }
    });

    it('still fires the timeout within the safe range', () => {
      vi.useFakeTimers();

      const signal = composeSignals([null], 5000);

      try {
        vi.advanceTimersByTime(4999);

        expect(signal.aborted).toBe(false);

        vi.advanceTimersByTime(1);

        expect(signal.aborted).toBe(true);
      } finally {
        signal.unsubscribe();
      }
    });

    it('reports the original timeout value when the capped timer eventually fires', () => {
      vi.useFakeTimers();

      const signal = composeSignals([null], 2 ** 31);

      return new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          try {
            expect(signal.reason.name).toBe('AxiosError');
            expect(signal.reason.code).toBe('ETIMEDOUT');
            expect(signal.reason.message).toBe(`timeout of ${2 ** 31}ms exceeded`);
          } finally {
            resolve();
          }
        });

        vi.advanceTimersByTime(0x7fffffff);
      }).finally(() => signal.unsubscribe());
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import speedometer from '../../../lib/helpers/speedometer.js';

describe('helpers::speedometer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1000));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should include the latest chunk in speed calculation', () => {
    const push = speedometer(10, 500);

    expect(push(0)).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);
  });

  it('should report positive speed when samplesCount is 1', () => {
    const push = speedometer(1, 500);

    expect(push(500)).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);
    vi.advanceTimersByTime(1000);
    expect(push(2500)).toBe(2500);
  });

  it('should exclude the oldest starting sample from the measured interval before buffer wrap', () => {
    const push = speedometer(10, 500);

    expect(push(1000)).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);
  });

  it('should align counted bytes with elapsed window across buffer wrap with nonzero oldest samples', () => {
    const push = speedometer(3, 500);

    // t=1000: initial sample (tail=0, head=0 -> 1)
    expect(push(500)).toBeUndefined();

    // t=2000: 1000 bytes in (1000, 2000] -> 1000 B/s
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);

    // t=3000: 1000 + 1000 = 2000 bytes in (1000, 3000] -> 1000 B/s (wraps head to 0, tail to 1)
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);

    // t=4000: overwrites slot 0; (ts[1]=2000, 4000] has bytes[2]=1000 + bytes[0]=1000 -> 1000 B/s
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);

    // t=5000: overwrites slot 1; (ts[2]=3000, 5000] has bytes[0]=1000 + bytes[1]=2000 -> 1500 B/s
    vi.advanceTimersByTime(1000);
    expect(push(2000)).toBe(1500);
  });

  it('should calculate rate accurately for samplesCount of 2 across wrap-around', () => {
    const push = speedometer(2, 500);

    expect(push(500)).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(push(1000)).toBe(1000);
    vi.advanceTimersByTime(1000);
    expect(push(2000)).toBe(2000);
  });
});

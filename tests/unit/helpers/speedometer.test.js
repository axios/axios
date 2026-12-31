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
  });
});

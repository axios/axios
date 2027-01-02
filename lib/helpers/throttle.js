/**
 * Throttle decorator
 * @param {Function} fn
 * @param {Number} freq
 * @return {Array<Function>}
 */
function throttle(fn, freq) {
  let timestamp = 0;
  let threshold = 1000 / freq;
  let lastArgs;
  // The scheduled trailing call. It is tracked by object identity, because code that
  // wraps setTimeout or clearTimeout can lose the timer id or fail to cancel it.
  let pending;

  const invoke = (args, now = Date.now()) => {
    timestamp = now;
    lastArgs = null;
    if (pending) {
      clearTimeout(pending.id);
      pending = null;
    }
    fn(...args);
  };

  const throttled = (...args) => {
    const now = Date.now();
    // A backward clock adjustment must not extend the trailing delay.
    const passed = Math.max(0, now - timestamp);
    if (passed >= threshold) {
      invoke(args, now);
    } else {
      lastArgs = args;
      if (!pending) {
        const scheduled = (pending = {});
        scheduled.id = setTimeout(() => {
          // A timer that could not be cancelled is stale and must do nothing.
          if (pending === scheduled) {
            invoke(lastArgs);
          }
        }, threshold - passed);
      }
    }
  };

  const flush = () => lastArgs && invoke(lastArgs);
  const flushWith = (...args) => invoke(args);

  return [throttled, flush, flushWith];
}

export default throttle;

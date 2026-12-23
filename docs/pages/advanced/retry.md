# Retry and error recovery

Network requests can fail for transient reasons — a server blip, a brief network drop, or a rate-limit response. Implementing a retry strategy in an interceptor lets you handle these failures transparently, without cluttering your application code.

## Basic retry with a response interceptor

The simplest approach is to catch specific error status codes and immediately re-send the original request a limited number of times:

```js
import axios from "axios";

const api = axios.create({ baseURL: "https://api.example.com" });

const MAX_RETRIES = 3;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    // Canceled requests have no response either, so check for them first
    if (axios.isCancel(error)) {
      return Promise.reject(error);
    }

    // Only retry on network errors or 5xx server errors
    const shouldRetry =
      !error.response || (error.response.status >= 500 && error.response.status < 600);

    if (!shouldRetry) {
      return Promise.reject(error);
    }

    config._retryCount = config._retryCount ?? 0;

    if (config._retryCount >= MAX_RETRIES) {
      return Promise.reject(error);
    }

    config._retryCount += 1;
    return api(config);
  }
);
```

## Exponential backoff

Retrying immediately after a failure can overload an already-struggling server. Exponential backoff waits progressively longer between each attempt. The `delay` helper also stops waiting when the request's `signal` is aborted:

```js
const delay = (ms, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };

    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
    if (signal?.aborted) done();
  });

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    if (axios.isCancel(error)) return Promise.reject(error);

    const shouldRetry =
      !error.response || (error.response.status >= 500 && error.response.status < 600);

    if (!shouldRetry) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;

    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    // Wait 200ms, 400ms, 800ms, ... before each retry
    const backoff = 100 * 2 ** config._retryCount;
    await delay(backoff, config.signal);

    // If the signal was aborted during the delay, this rejects without sending a request
    return api(config);
  }
);
```

## Retrying on 429 (rate limit) with Retry-After

When the server responds with `429 Too Many Requests`, it often includes a `Retry-After` header telling you how long to wait. The value is either a number of seconds or an [HTTP date](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After), so handle both. This example reuses the `delay` helper from [Exponential backoff](#exponential-backoff):

```js
const parseRetryAfter = (value) => {
  const seconds = Number(value);
  const ms = Number.isNaN(seconds) ? Date.parse(value) - Date.now() : seconds * 1000;

  // Default to 1 second if the header is missing or invalid
  return Number.isNaN(ms) ? 1000 : Math.max(0, ms);
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    if (error.response?.status !== 429) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;
    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    await delay(parseRetryAfter(error.response.headers["retry-after"]), config.signal);
    return api(config);
  }
);
```

## Opting out of retries per request

If some requests should never be retried (e.g. non-idempotent mutations you don't want to duplicate), add a flag to the request config:

```js
// Add this to your interceptor before the retry logic:
if (config._noRetry) return Promise.reject(error);

// Then opt out on specific calls:
await api.post("/payments/charge", body, { _noRetry: true });
```

## Combining retry with cancellation

The interceptors above never retry a canceled request, and `delay` ends early when the signal is aborted. This means that an `AbortController` cancels both a request in flight and a pending retry delay:

```js
const controller = new AbortController();

// Cancel the request (and any pending retry delay) from elsewhere:
cancelButton.addEventListener("click", () => controller.abort());

try {
  await api.get("/api/data", { signal: controller.signal });
} catch (error) {
  if (axios.isCancel(error)) {
    console.log("Request aborted by user");
  }
}
```

::: warning
A canceled request has no `error.response`, the same as a network error. Without the `axios.isCancel()` check, the interceptor treats the cancellation as a failure and goes through every backoff delay before your `catch` block runs.
:::

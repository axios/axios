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

Retrying immediately after a failure can overload an already-struggling server. Exponential backoff waits progressively longer between each attempt:

```js
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    const shouldRetry =
      !error.response || (error.response.status >= 500 && error.response.status < 600);

    if (!shouldRetry) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;

    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    // Wait 200ms, 400ms, 800ms, ... before each retry
    const backoff = 100 * 2 ** config._retryCount;
    await delay(backoff);

    return api(config);
  }
);
```

## Retrying on 429 (rate limit) with Retry-After

When the server responds with `429 Too Many Requests`, it often includes a `Retry-After` header telling you exactly how long to wait:

```js
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    if (error.response?.status !== 429) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;
    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    const retryAfterHeader = String(error.response.headers["retry-after"] ?? "").trim();
    let waitMs = 1000; // Used when the header is missing, invalid or in the past.

    if (/^\d+$/.test(retryAfterHeader)) {
      waitMs = Number(retryAfterHeader) * 1000;
    } else {
      const date = new Date(retryAfterHeader);
      // Accept only the standard HTTP date format, e.g. "Mon, 28 Dec 2026 12:00:00 GMT".
      if (date.toUTCString() === retryAfterHeader && date > Date.now()) {
        waitMs = date - Date.now();
      }
    }

    // setTimeout cannot wait this long, so do not retry too early.
    if (waitMs > 2147483647) return Promise.reject(error);

    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return api(config);
  }
);
```

`Retry-After` can contain whole seconds or an HTTP date. This example waits one second when the value is missing, invalid or a date in the past. A past date can simply mean that the client clock runs ahead of the server, so retrying immediately could use up every attempt while the limit still applies. `Retry-After: 0` retries without waiting. Only the standard date format (`Mon, 28 Dec 2026 12:00:00 GMT`) is accepted; the obsolete formats that servers must no longer send also wait one second. Delays above the `setTimeout` limit (2,147,483,647 ms, about 24.8 days) reject the original error instead of retrying too early; use an external scheduler for longer waits.

## Opting out of retries per request

If some requests should never be retried (e.g. non-idempotent mutations you don't want to duplicate), add a flag to the request config:

```js
// Add this to your interceptor before the retry logic:
if (config._noRetry) return Promise.reject(error);

// Then opt out on specific calls:
await api.post("/payments/charge", body, { _noRetry: true });
```

## Combining retry with cancellation

Use an `AbortController` to cancel a request that is waiting for a backoff delay:

```js
const controller = new AbortController();

try {
  await api.get("/api/data", { signal: controller.signal });
} catch (error) {
  if (axios.isCancel(error)) {
    console.log("Request aborted by user");
  }
}

// Cancel the request (and any pending retry delay) from elsewhere:
controller.abort();
```

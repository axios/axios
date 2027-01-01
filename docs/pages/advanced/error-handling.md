# Error handling

axios may throw many different types of errors. Some of these errors are caused by axios itself, while others are caused by the server or the client. The following table lists the general structure of the thrown error:

| Property | Definition                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| message  | A quick summary of the error message and the status it failed with.                                                                                                                                                             |
| name     | The error name: usually `AxiosError`, `CanceledError` for cancellations, or the original name of a wrapped error. Use `axios.isAxiosError(error)` to identify Axios errors and `axios.isCancel(error)` to detect cancellations. |
| stack    | Provides the stack trace of the error.                                                                                                                                                                                          |
| config   | An axios config object with specific instance configurations defined by the user from when the request was made.                                                                                                                |
| code     | Represents an axios identified error. The table below lists out specific definitions for internal axios error.                                                                                                                  |
| status   | HTTP response status code. See [here](https://en.wikipedia.org/wiki/List_of_HTTP_status_codes) for common HTTP response status code meanings.                                                                                   |

Below is a list of potential axios identified error

| Code                      | Definition                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| ERR_BAD_OPTION_VALUE      | Invalid or unsupported value provided in axios configuration.                                 |
| ERR_BAD_OPTION            | Invalid option provided in axios configuration.                                               |
| ECONNABORTED              | The `http` and `xhr` adapters use this code for timeouts by default. The `xhr` adapter can also use it when the browser aborts a request.           |
| ETIMEDOUT                 | For Axios timeout errors, the `fetch` adapter uses this code regardless of `transitional.clarifyTimeoutError`. The `http` and `xhr` adapters use it when that option is `true`. |
| ECONNREFUSED              | The server refused the connection. Set by the Node.js `http` adapter, with the original system error on `error.cause`; the `xhr` and `fetch` adapters report `ERR_NETWORK` instead. |
| ERR_NETWORK               | Network-related issue. In the browser, this error can also be caused by a [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) or [Mixed Content](https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content) policy violation. The browser does not allow the JS code to clarify the real reason for the error caused by security issues, so please check the console. |
| ERR_FR_TOO_MANY_REDIRECTS | Request is redirected too many times; exceeds max redirects specified in axios configuration. |
| ERR_DEPRECATED            | Deprecated feature or method used in axios.                                                   |
| ERR_BAD_RESPONSE          | Response cannot be parsed properly or is in an unexpected format. Usually related to a response with `5xx` status code. |
| ERR_BAD_REQUEST           | The request has an unexpected format or is missing required parameters. Usually related to a response with `4xx` status code. |
| ERR_CANCELED              | Feature or method is canceled explicitly by the user using an AbortSignal (or a CancelToken). |
| ERR_NOT_SUPPORT           | Feature or method not supported in the current axios environment.                             |
| ERR_INVALID_URL           | Invalid URL provided for axios request.                                                       |
| ERR_FORM_DATA_DEPTH_EXCEEDED | An object exceeds the configured `maxDepth` while serializing `params` or form data. Default limit is 100 levels. Parsing FormData into JSON, by `axios.formToJSON()` or when a spec-compliant `FormData` (one with an `entries()` method) or HTML form is sent with `Content-Type: application/json`, has a fixed limit of 100 levels that `maxDepth` does not change. See [`paramsSerializer`](/pages/advanced/request-config#paramsserializer) and [`formSerializer`](/pages/advanced/request-config#formserializer). |

## Handling errors

The default behaviour of axios is to reject the promise if the request fails. However, you can also catch the error and handle it as you see fit. Below is an example of how to catch an error:

```js
axios.get("/user/12345").catch(function (error) {
  if (error.response) {
    // The request was made and the server responded with a status code
    // that falls out of the range of 2xx
    console.log(error.response.data);
    console.log(error.response.status);
    console.log(error.response.headers);
  } else if (error.request) {
    // The request was made but no response was received
    // `error.request` is an instance of XMLHttpRequest in the browser and an instance of
    // http.ClientRequest in node.js
    console.log(error.request);
  } else {
    // Something happened in setting up the request that triggered an Error
    console.log("Error", error.message);
  }
  console.log(error.config);
});
```

## Malformed HTTP(S) URLs

axios rejects an `http:` or `https:` request `url` or `baseURL` that omits `//` after the protocol. For example, `https:example.com` and `https:/example.com` reject with an `AxiosError` whose code is `ERR_INVALID_URL`, instead of being silently normalized by the browser or Node.js URL parser. Use a well-formed URL such as `https://example.com`.

The message names the offending URL, for example:

```text
Invalid URL "https:example.com": missing "//" after protocol
```

This behavior prevents malformed URLs from bypassing `baseURL` or URL allowlists. The reported URL is control-character-normalized and redacts credentials, query parameter values, and fragment contents. It retains the scheme, host, path, and query parameter names so the request remains identifiable. Message-level redaction is unconditional because `AxiosError.message` is always included by `toJSON()`; the request config's `redact` option cannot clean an already-created message.

Use the `validateStatus` config option to override the default condition (`status >= 200 && status < 300`). For responses with an HTTP status code, return `true` to resolve the response promise, or `false` to reject it.

```js
axios.get("/user/12345", {
  validateStatus: function (status) {
    return status < 500; // Resolve only if the status code is less than 500
  },
});
```

In this example, a `404` response resolves, while a `500` response rejects.

Using the `toJSON` method, you can get an object with more information about the error.

```js
axios.get("/user/12345").catch(function (error) {
  console.log(error.toJSON());
});
```

To avoid logging secrets from `error.config`, pass a `redact` array in the request config. Matching config keys are masked case-insensitively at any depth when `AxiosError#toJSON()` is called. Objects other than plain objects and `AxiosHeaders` that have a `toJSON()` method, such as `URL` objects, are serialized as-is and not scanned, and credentials inside URL strings are not matched. List the parent key, such as `auth` or `proxy`, to mask the whole value.

```js
axios.get("/user/12345", {
  headers: { Authorization: "Bearer token" },
  redact: ["authorization"]
}).catch(function (error) {
  console.log(error.toJSON().config.headers.Authorization); // [REDACTED ****]
});
```

When it serializes the config, `toJSON()` masks a matching object key without reading its value, so a getter on that key does not run. The exceptions are:

- `redact` and `serializeErrorResponse`, which `toJSON()` must read to know what to do.
- Headers in an `AxiosHeaders` object, which is converted to a plain object before its keys are masked.
- Array elements. Array indexes in the config are not matched, so `redact: ['0']` does not mask the first element of an array.
- The contents of objects that are serialized as-is because they have a `toJSON()` method.

In a response snapshot, getters on masked keys nested in `headers` or `data` still run.

Node agents in the config appear as a label such as `[Agent]` or `[HttpsProxyAgent]` instead of their fields, because walking the socket pool of an agent in use could produce huge output or exhaust the heap. The label replaces:

- Class instances under an `httpAgent` or `httpsAgent` key, at any depth, except `RegExp`, `URLSearchParams`, and values with a `toJSON()` method.
- Any other reference to the agent set on `config.httpAgent` or `config.httpsAgent`.
- Class instances without a `toJSON()` method that have the shape of a Node agent (an `addRequest()` method and own `sockets`, `freeSockets`, and `requests` data properties), such as an agent reached through a response stream sent as `data`.

Under the agent keys, plain objects, arrays, `Date`, `RegExp`, and `URLSearchParams` values, and values with a `toJSON()` method, keep their usual serialization. If you need agent details in your logs, read them from the agent directly.

```js
import https from 'node:https';
import axios from 'axios';

try {
  await axios.get('https://example.com/user/12345', { httpsAgent: new https.Agent() });
} catch (error) {
  console.log(error.toJSON().config.httpsAgent); // '[Agent]'
}
```

## Error response snapshots

By default, `error.toJSON()` leaves out `response` to avoid circular JSON. Set `serializeErrorResponse: true` in the request config or instance defaults to include a `response` snapshot with `status`, `statusText`, `headers`, and `data`. The snapshot never includes `response.config` or `response.request`. Non-boolean values are rejected with `ERR_BAD_OPTION_VALUE`.

```js
try {
  await axios.get('/user/12345', {
    serializeErrorResponse: true,
    redact: ['authorization', 'set-cookie', 'token'],
  });
} catch (error) {
  console.log(error.toJSON().response);
  // { status: 422, statusText: '...', headers: { ... }, data: { ... } }
}
```

::: warning
The snapshot includes response headers such as `set-cookie` and the response body, apart from the [omitted values](#omitted-values). Before you send it to a log, add `set-cookie` and any sensitive body keys to `redact`.
:::

### Redacting the snapshot

- `redact` matches keys case-insensitively at any depth of `headers` and `data`. An array or `Set` index such as `'0'` counts as a key.
- Listing `data`, `headers`, or `statusText` replaces that whole field.
- One `redact` list covers both the config and the response, so listing `data` or `headers` to hide the request body or headers also hides those of the response.
- `status` is never redacted, because the error already exposes it as `error.status` and usually in its message.
- String bodies, such as text responses or JSON that failed to parse, are copied as is and never scanned, so `redact` cannot mask values inside them. List `data` to hide the whole body.

### How values are serialized

The snapshot follows the rules of `JSON.stringify`:

- `toJSON()` methods in response bodies, including on plain objects, are called with their key and expanded before `redact` runs.
- Boxed primitives are unwrapped. Functions and symbols are dropped, and a dropped array element or a hole becomes `null`.
- Arrays are read index by index, not through their own `forEach`.

It differs from `JSON.stringify` in these ways:

- Bigints become strings, and circular references are dropped instead of throwing.
- `NaN`, `Infinity`, `-Infinity`, and `-0` keep their value in the snapshot. They become `null` or `0` only when the snapshot is stringified.
- A `Set` becomes an array of its values.
- `__proto__`, `constructor`, and `prototype` keys are dropped.
- Objects in the snapshot, other than arrays, have a null prototype, so `console.log` prints them as `[Object: null prototype]`.
- `toJSON` hooks added to `Object.prototype` or `Array.prototype` are ignored. Arrays in the snapshot carry a non-enumerable own `toJSON` set to `undefined`, so such a hook does not run when a logger stringifies them either.

### Omitted values

The snapshot leaves out:

- Stream bodies and binary bodies (`Buffer`, `ArrayBuffer`, typed arrays, `DataView`, `Blob`, and `File`).
- Axios errors nested in `response.data`, including errors from another realm such as an iframe or a `vm` context.
- Values nested more than 100 levels deep.

If a body cannot be read, `data` or the whole `response` is left out and `toJSON()` does not throw.

### Limiting the size

The snapshot has no size limit of its own. Set [`maxContentLength`](/pages/advanced/request-config#maxcontentlength) to bound the response body, and note that enforcement depends on the adapter:

- The Node.js HTTP adapter enforces it.
- The fetch adapter enforces it when it can determine the size: from a declared `Content-Length`, by measuring the body as it reads it, from the estimated decoded size of a `data:` URL, or, in environments without response stream support, from the body after reading it.
- The XHR adapter does not enforce it, so the snapshot body has no size bound in browsers that use XHR.

A value reached through several properties is copied once per property, as `JSON.stringify` does. Data from a custom `transformResponse` that reuses objects heavily can therefore produce a large snapshot.

### Logging with pino

The default `err` serializer in pino-std-serializers 7.1.0 and earlier, which pino 10.4.0 uses, copies the enumerable properties of the error and never calls `toJSON()`. With those versions, `serializeErrorResponse` and `redact` have no effect and pino logs the raw `response`. Later releases may call `toJSON()`. A custom `err` serializer that calls it works with any version:

```js
import axios from 'axios';
import pino from 'pino';

const logger = pino({
  serializers: {
    err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)),
  },
});
```

## Response duration on errors

When an error carries a response, such as a non-2xx status rejected by `validateStatus`, `error.response.duration` holds the elapsed adapter time in milliseconds. Not every error has a response: network errors, timeouts, and cancellations have no `error.response` and therefore no duration. Check for a response before reading it:

```js
try {
  await axios.get('/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.response) {
    console.log(error.response.status, error.response.duration);
  }
}
```

Strict JSON parsing failures keep the duration on the response attached to the error. See [Response duration](/pages/advanced/response-schema#response-duration) for what the value measures.

## Wrapped error stacks

When axios wraps a lower-level error, such as a Node.js socket or DNS failure, the original error remains available as `error.cause`. The wrapper's `error.stack` also includes the wrapped error's stack after a `Caused by:` line, so error reporters that read only `stack` can see the underlying failure. The axios frames and reconstructed caller frames come first, followed by the wrapped stack verbatim:

```text
Error: getaddrinfo ENOTFOUND api.example.invalid
    at AxiosError.from (.../axios/lib/core/AxiosError.js)
    ...
    at Axios.request (.../axios/lib/core/Axios.js)
    at async loadUser (/app/users.js:4:5)
Caused by: Error: getaddrinfo ENOTFOUND api.example.invalid
    at GetAddrInfoReqWrap.onlookupall [as oncomplete] (node:dns:...)
```

Use `error.cause` for programmatic access; it is the same original error object:

```js
try {
  await axios.get('https://api.example.invalid/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.cause) {
    console.log(error.cause.code); // e.g. 'ENOTFOUND'
  }
}
```

Keep the following in mind:

- The combined string is also returned by `error.toJSON().stack`. It is verbatim diagnostic output: `redact` does not sanitize stack strings.
- Cause-aware tooling that already prints `error.cause` may show some stack content twice.
- Only errors wrapped through `AxiosError.from()` whose cause has a usable stack gain a section. Missing, empty, or unreadable stacks are skipped.
- Wrapping an already-wrapped error adds another nested section each time, so the string grows with every wrap.
- A `stack` passed in the `customProps` argument of `AxiosError.from()` still replaces the generated stack.
- The `Caused by:` marker is diagnostic text, not a stable format to parse.
- Wrapping cannot recover details the platform never provided. For example, a browser XHR `Network Error` generally has no underlying error stack, so hidden CORS, DNS, or TLS causes remain unavailable.

## Handling timeouts

For Axios timeout errors, the `http` and `xhr` adapters reject with `ECONNABORTED` by default. Set `transitional.clarifyTimeoutError: true` to get `ETIMEDOUT` from those adapters. The `fetch` adapter uses `ETIMEDOUT` regardless of this setting.

```js
async function fetchWithTimeout() {
  try {
    const response = await axios.get("https://example.com/data", {
      timeout: 5000, // 5 seconds
      transitional: {
        // Use ETIMEDOUT for timeouts in the http and xhr adapters.
        clarifyTimeoutError: true,
      },
    });

    console.log("Response:", response.data);
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        console.error("Request timed out. Please try again.");
        return;
      }

      console.error("Axios error:", error.message);
      return;
    }

    console.error("Unexpected error:", error);
  }
}
```

::: tip Always set a `timeout` in production
Without one, a stalled request can hang indefinitely. See [`timeout`](/pages/advanced/request-config#timeout) and [`transitional.clarifyTimeoutError`](/pages/advanced/request-config#transitional) for the matching config options.
:::

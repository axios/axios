# Pre-Release Documentation Notes

## Purpose

Track documentation updates that should be applied during release preparation.

Do not treat this file as final documentation. Each entry should give enough context for a maintainer or LLM to update README, docs pages, examples, migration guides, and translated docs when the release is prepared.

Do not store raw diffs or line-number-only instructions here; prefer stable section names, target files, required concepts, examples, and release-specific notes.

## Entry Format

- **Change:** Short feature/fix name.
- **Source:** PR, issue, or changelog reference.
- **Status:** Pending | Applied | Skipped.
- **Docs targets:** Files or docs sections likely needing updates.
- **Required content:** What the docs must explain.
- **Examples:** Any code snippets or examples that should be included.
- **Notes:** Constraints, release-only wording, translation follow-up, etc.

## Unreleased

### Proxy `CONNECT` errors

- **Change:** An `https:` request whose proxy `CONNECT` is not answered with `200` rejects with no `error.response`. `error.status` is set when the reply has a readable status line, and left unset for a malformed reply.
- **Source:** [PR #11646](https://github.com/axios/axios/pull/11646), `PRE_RELEASE_CHANGELOG.md`, "Node HTTP adapter - proxy `CONNECT` replies".
- **Status:** Pending.
- **Docs targets:** Proxy and error handling sections in `README.md` and `docs/pages`, with translations.
- **Required content:** Read the proxy's status from `error.status` (for example `407`); the code is `ERR_BAD_REQUEST` for `4xx` and `ERR_BAD_RESPONSE` otherwise.
- **Examples:** `if (error.status === 407) { /* check proxy credentials */ }`
- **Notes:** Behavior change to call out in release notes.

### Options the fetch adapter cannot apply

- **Change:** Outside browsers, the fetch adapter rejects with `ERR_NOT_SUPPORT` instead of ignoring Node.js connection and redirect options.
- **Source:** [PR #11646](https://github.com/axios/axios/pull/11646), `PRE_RELEASE_CHANGELOG.md`, "Fetch adapter - options it cannot apply".
- **Status:** Pending.
- **Docs targets:** `docs/pages/advanced/fetch-adapter.md`; the `proxy`, `lookup`, `family`, `socketPath`, `transport`, `httpAgent`, `httpsAgent`, `beforeRedirect`, `sensitiveHeaders` and `maxRedirects` entries in the request config pages and `README.md`; translations.
- **Required content:** List which options reject immediately and which only reject when a redirect arrives. Explain the per-request `null` override and `fetchOptions.dispatcher`. Say that positive `maxRedirects` values are not enforced.
- **Examples:** `instance.get(url, { adapter: 'fetch', httpsAgent: null })`
- **Notes:** Behavior change to call out in release notes.

### Second argument passed to a custom fetch

- **Change:** The fetch adapter always passes an init object to `fetch`, carrying the resolved request options.
- **Source:** [PR #11646](https://github.com/axios/axios/pull/11646), `PRE_RELEASE_CHANGELOG.md`, "Fetch adapter - options passed to `fetch`".
- **Status:** Pending.
- **Docs targets:** The custom fetch section of `docs/pages/advanced/fetch-adapter.md`, the upgrade guide, `README.md`, and translations.
- **Required content:** A custom `env.fetch` always receives an init object. The options axios adds are non-enumerable, so spreading it over defaults keeps them; `redirect` is enumerable when `fetchOptions` sets it or axios forces `'manual'`. Replace any text that says these fields are absent from the second argument.
- **Examples:** `env: { fetch: (input, init) => fetch(input, { cache: 'no-store', ...init }) }`
- **Notes:** None.

### HTTP/2 server push default

- **Change:** HTTP/2 sessions disable server push unless `http2Options.settings.enablePush` is `true`.
- **Source:** [PR #11646](https://github.com/axios/axios/pull/11646), `PRE_RELEASE_CHANGELOG.md`, "HTTP/2 sessions".
- **Status:** Pending.
- **Docs targets:** The HTTP/2 section in `README.md` and the matching docs pages and translations.
- **Required content:** State the default and how to opt in. axios does not expose pushed streams on the response. Say that `createConnection`, `lookup`, `path`, `servername` and `socket` apply to the session only when axios or `http2Options` sets them.
- **Examples:** `http2Options: { settings: { enablePush: true } }`
- **Notes:** None.

### Agents in `AxiosError#toJSON()` snapshots

- **Change:** `AxiosError#toJSON()` replaces Node agents in the config snapshot with a `[ClassName]` label instead of serializing them.
- **Source:** [PR #11362](https://github.com/axios/axios/pull/11362), [issue #11145](https://github.com/axios/axios/issues/11145).
- **Status:** Pending.
- **Docs targets:** The `toJSON` and `redact` paragraph in the README "Handling Errors" section; `docs/pages/advanced/error-handling.md` and its Spanish, French, and Chinese translations; the `httpAgent`/`httpsAgent` entries in the request config pages if they mention logging.
- **Required content:** Say that the config in `error.toJSON()` (and `JSON.stringify(error)`) shows an agent as a label such as `[Agent]` or `[HttpsProxyAgent]`, not its fields. This applies to class instances under `httpAgent` or `httpsAgent` keys at any depth, to other references to the agent set on `config.httpAgent` or `config.httpsAgent`, and to class instances (not plain objects) without a `toJSON()` method that have a Node agent's shape (an `addRequest()` method and own `sockets`, `freeSockets`, and `requests` data properties), such as the agent reached through a response stream sent as `data`. Values under the agent keys that are plain objects, arrays, `Date`, `RegExp`, `URLSearchParams`, or that have a `toJSON()` method keep their usual serialization. Applications that need agent details in logs should record them from the agent directly. Next to the existing `redact` text, note that a redacted key's value is no longer read, so a getter there is not invoked.
- **Examples:** `new AxiosError('Boom', 'ECODE', { httpAgent: new http.Agent() }).toJSON().config.httpAgent` is `'[Agent]'`.
- **Notes:** Reason for the change: snapshots that walked an in-use agent grew without bound and could exhaust the heap.

### `serializeErrorResponse` error JSON snapshot

- **Change:** Opt-in `serializeErrorResponse` on `AxiosRequestConfig` includes a cycle-safe `response` snapshot in `AxiosError#toJSON()`.
- **Source:** [Issue #4836](https://github.com/axios/axios/issues/4836), [PR #11445](https://github.com/axios/axios/pull/11445).
- **Status:** Pending.
- **Docs targets:** README error-handling section and the request config block (next to `redact`); `docs/pages/advanced/error-handling.md` (`toJSON` and `redact` sections); a new `serializeErrorResponse` entry in `docs/pages/advanced/request-config.md`; the `redact` row in the hardening table of `docs/pages/misc/security.md`; the Spanish, French, and Chinese translations of each of those pages.
- **Required content:**
  - **Default and opt-in:** Document that `response` is omitted by default to avoid circular JSON. When `serializeErrorResponse: true` (request config or instance defaults; any other non-boolean value is rejected), the snapshot includes `status`, `statusText`, `headers`, and `data` but not `response.config` or `response.request`.
  - **`redact` rules:**
    - `redact` matches keys case-insensitively at any depth of `headers` and `data` (an array or `Set` index such as `'0'` counts as a key), and listing `data`, `headers`, or `statusText` replaces that whole field.
    - `status` is never redacted, because the error's top-level `status` and usually its message already show it.
    - Because one `redact` list covers both config and response, a list containing `data` or `headers` (for example, to hide a request body) also hides the response body or headers.
    - String bodies (text responses, or JSON that failed to parse) are copied as is and never scanned, so `redact` cannot mask values inside them.
  - **`JSON.stringify` rules the snapshot follows:**
    - `toJSON` hooks in response bodies (including on plain objects) are called with their key and expanded before redaction.
    - Boxed primitives are unwrapped, functions and symbols are dropped (a dropped array element becomes `null`), and bigints become strings.
    - Cyclic response data drops back-edges.
    - Arrays are read index by index, not through their own `forEach`, and a hole becomes `null` in the snapshot, as `JSON.stringify` writes it.
  - **Deviations from `JSON.stringify`:**
    - A `Set` becomes an array of its values (`JSON.stringify` writes `{}`), and `__proto__`, `constructor`, and `prototype` keys are dropped.
    - Snapshot objects have a null prototype, so `console.log` prints them as `[Object: null prototype]`.
    - Snapshot arrays keep the normal array prototype but carry a non-enumerable own `toJSON` set to `undefined`, so a polluted `Array.prototype.toJSON` or `Object.prototype.toJSON` never runs when a logger stringifies them; `toJSON` hooks on those shared built-in prototypes are also ignored while the snapshot is built.
  - **Omitted values:**
    - Nested axios errors in `response.data` are omitted, including errors created in another realm such as an iframe or a `vm` context.
    - Values nested more than 100 levels deep, stream bodies, and binary bodies (`Buffer`, `ArrayBuffer`, typed arrays, `DataView`, `Blob`, `File`) are omitted.
    - A body that cannot be read leaves `data` (or the whole `response`) out instead of making `toJSON()` throw.
  - **Sensitive data and size limits:**
    - Warn that response headers such as `set-cookie` and the full response body are included, with no size limit of their own, so users shipping logs should add `set-cookie` and any sensitive body keys to `redact` and set `maxContentLength` to bound the body.
    - Qualify that advice by adapter: the Node HTTP adapter enforces `maxContentLength`, the fetch adapter enforces it only when it can read a declared `Content-Length` or measure the body as it reads it, and the XHR adapter does not enforce it, so in browsers using XHR the snapshot body has no size bound.
    - A value reached through several properties is copied once per property, as `JSON.stringify` does, so data built by a custom `transformResponse` that reuses objects heavily can produce a large snapshot.
  - **pino:** pino's default `err` serializer copies the error's enumerable properties and never calls `toJSON()`, so `serializeErrorResponse` and `redact` do not apply there and pino logs the raw `response`; pass a custom `err` serializer that calls `error.toJSON()` to use them.
- **Examples:** `catch (error) { console.log(error.toJSON()); }` with `serializeErrorResponse: true` and optional `redact: ['Authorization', 'set-cookie']`. For pino: `pino({ serializers: { err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)) } })`.
- **Notes:** The security page `redact` row currently describes config redaction only; extend it to cover the response snapshot and the string-body limitation.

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

### Fetch adapter and `form-data` package bodies in Node.js

- **Change:** With the fetch adapter in Node.js, Bun and Deno, a `form-data` package object (including the one `postForm()`, `putForm()` and `patchForm()` build) is read into memory and sent as multipart bytes instead of the string `[object FormData]`.
- **Source:** [PR #11509](https://github.com/axios/axios/pull/11509); the "Fetch adapter - `form-data` bodies in Node.js" entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** README "Fetch adapter" section; `docs/pages/advanced/fetch-adapter.md` (a note on multipart bodies) and `docs/pages/advanced/multipart-form-data-format.md`, plus the matching `docs/es`, `docs/fr` and `docs/zh` pages.
- **Required content:** With `adapter: 'fetch'`, a `form-data` package body, including stream values such as `fs.createReadStream()`, is read completely into memory before the request is sent, so very large uploads use as much memory as the form's size. The Node HTTP adapter streams the same form instead. `maxBodyLength` is checked against the form's declared length before reading and against the bytes as they are read. `onUploadProgress` reports the form's size on Node.js, and on runtimes without request streams (Bun, Deno) it reports no events, as for any body. Reading consumes the form, so a `form-data` object cannot be sent twice, as with the HTTP adapter. For large streamed uploads, use the HTTP adapter, or, with the fetch adapter, a spec-compliant `FormData` (the global `FormData`) whose file values are file-backed `Blob`s from `fs.openAsBlob()` (Node.js 19.8+).
- **Examples:** `await axios.postForm(url, { name: 'x' }, { adapter: 'fetch' })` sends the fields as `multipart/form-data`. A `form-data` object with `form.append('file', fs.createReadStream(path))` sent with `adapter: 'fetch'` uploads the file after reading it into memory.
- **Notes:** The HTTP adapter and spec-compliant `FormData` bodies are unchanged. A later change may stream `form-data` objects through the fetch adapter where the runtime supports request streams, instead of reading them into memory first.

### `formToJSON()` and FormData without `entries()`

- **Change:** `axios.formToJSON()` throws `AxiosError` with `ERR_NOT_SUPPORT` for a FormData without an `entries()` method, such as a `form-data` package object, instead of returning `null`; sending such an object with `Content-Type: application/json` rejects the same way instead of sending `null`.
- **Source:** [PR #11625](https://github.com/axios/axios/pull/11625); the "`formToJSON()` and JSON bodies with `form-data` objects" entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** README "Converting FormData to JSON" section and the `ERR_NOT_SUPPORT` row of the error code table; `docs/pages/advanced/multipart-form-data-format.md` ("Converting FormData back to JSON"), plus the matching `docs/es`, `docs/fr` and `docs/zh` pages.
- **Required content:** `formToJSON()` reads a FormData through its `entries()` method, so it works with spec-compliant `FormData` and HTML forms but not with `form-data` package objects, which have no way to list their fields. For those it throws `ERR_NOT_SUPPORT`; build the JSON object from the source data instead. Values that are not a FormData still return `null`.
- **Examples:** `axios.formToJSON(new FormData(document.querySelector('form')))` returns an object; `axios.formToJSON(new (require('form-data'))())` throws `ERR_NOT_SUPPORT`.
- **Notes:** None.

### Fetch adapter and legacy stream bodies

- **Change:** The fetch adapter sends legacy Node.js stream bodies (with `pipe()` and events but no async iterator) by wrapping them in a `ReadableStream`.
- **Source:** [PR #11625](https://github.com/axios/axios/pull/11625); the "Fetch adapter - legacy stream bodies" entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** `docs/pages/advanced/fetch-adapter.md` (request body types), plus the matching `docs/es`, `docs/fr` and `docs/zh` pages.
- **Required content:** With `adapter: 'fetch'`, request bodies can be strings, binary data, `Blob`s, `FormData`, `URLSearchParams`, web `ReadableStream`s, Node.js `Readable` streams, and legacy Node.js streams such as `stream.Stream` or `combined-stream` objects. Stream bodies follow the runtime's support for request streams: on runtimes without it (Bun and Deno, as detected by axios), `maxBodyLength` with a stream body rejects with `ERR_NOT_SUPPORT`.
- **Examples:** None needed.
- **Notes:** None.

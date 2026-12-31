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

### `AxiosError` inspection with `redact`

- **Change:** When `config.redact` is a non-empty own array (inherited `redact` values are ignored), printing an `AxiosError` with `console.error()` or `util.inspect()` in Node.js masks matching keys across structured inspected properties (`config`, `response`, `cause`, and custom enumerable properties), omits `request` and nested references to the raw request, and replaces `response` (when present) with the redacted response snapshot (without `config` or `request`).
- **Source:** [issue #11702](https://github.com/axios/axios/issues/11702); the "`AxiosError` console inspection with `redact`" entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** `README.md` (`redact` config option and Error Handling redaction section), `docs/pages/advanced/request-config.md`, `docs/pages/advanced/error-handling.md`, `docs/pages/misc/security.md`, and their Spanish, French, and Chinese translations.
- **Required content:** Note that an own non-empty `config.redact` array applies both to `AxiosError#toJSON()` (for example `JSON.stringify(error)`) and to Node.js `console.error(error)` / `util.inspect(error)`, while inherited `redact` properties and empty/non-array values are ignored and leave default `Error` inspection unchanged. Clarify the distinction for `response`: `AxiosError#toJSON()` includes the redacted `response` snapshot only when `serializeErrorResponse: true`, whereas Node.js `console.error(error)` / `util.inspect(error)` always replaces `response` (when present) with the redacted snapshot whenever an own non-empty `config.redact` array is set. Also clarify that omitting `request` and `response.request` removes raw Node HTTP request internals, `config` redaction matches `AxiosError#toJSON()` (leaving non-plain objects with a `toJSON()` method unchanged), `response.status` remains visible even when `redact` includes `status`, serializable `response.headers` and `response.data` remain visible unless their sensitive keys (such as `set-cookie` or `data`) are listed in `redact` (while `serializeErrorResponse` omits stream/binary bodies, nested `AxiosError`s, circular references, and values beyond 100 levels, converts `Set`s in `response` to arrays, and drops `__proto__`, `constructor`, and `prototype` keys), and `error.message` and `error.stack` strings are not sanitized by `redact`. The live error object is not mutated.
- **Examples:** `axios.post(url, {}, { headers: { Authorization: 'Bearer token' }, redact: ['authorization'] }).catch((error) => console.error(error))` prints `Authorization: '[REDACTED ****]'` and omits `request`.
- **Notes:** No public API or TypeScript declaration changes.

### Fetch adapter `withCredentials` mapping

- **Change:** With the fetch adapter, a falsy non-string `withCredentials` (`false`, `null`, `0`) now sends `credentials: 'same-origin'`, the same as leaving it unset.
- **Source:** [PR #11496](https://github.com/axios/axios/pull/11496), [issue #11493](https://github.com/axios/axios/issues/11493).
- **Status:** Pending.
- **Docs targets:** `docs/pages/advanced/fetch-adapter.md` and its Spanish, French, and Chinese translations.
- **Required content:** Say how `withCredentials` maps to the fetch `credentials` mode: unset or `false` sends `same-origin`, `true` sends `include`, and `fetchOptions.credentials` is ignored because axios manages this setting.
- **Notes:** The README and the request config pages already say `withCredentials` only affects cross-site requests, so they need no change.

### Fetch adapter and `form-data` package bodies in Node.js

- **Change:** With the fetch adapter in Node.js, Bun and Deno, a `form-data` package object (including the one `postForm()`, `putForm()` and `patchForm()` build) is read into memory and sent as multipart bytes instead of the string `[object FormData]`.
- **Source:** [PR #11509](https://github.com/axios/axios/pull/11509); the "Fetch adapter - `form-data` bodies in Node.js" entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** README "Fetch adapter" section; `docs/pages/advanced/fetch-adapter.md` (a note on multipart bodies) and `docs/pages/advanced/multipart-form-data-format.md`, plus the matching `docs/es`, `docs/fr` and `docs/zh` pages.
- **Required content:** With `adapter: 'fetch'`, a `form-data` package body, including stream values such as `fs.createReadStream()`, is read completely into memory before the request is sent, so very large uploads use as much memory as the form's size. The Node HTTP adapter streams the same form instead. `maxBodyLength` is checked against the form's declared length before reading and against the bytes as they are read. `onUploadProgress` reports the form's size on Node.js, and on runtimes without request streams it reports no events, as for any body. Reading consumes the form, so a `form-data` object cannot be sent twice, as with the HTTP adapter. When the request fails while the form is being read (`maxBodyLength`, abort, timeout or a failing stream value), its stream values are destroyed. GET and HEAD requests do not read the form. For large streamed uploads, use the HTTP adapter, or, with the fetch adapter, a spec-compliant `FormData` (the global `FormData`) whose file values are file-backed `Blob`s from `fs.openAsBlob()` (Node.js 19.8+).
- **Examples:** `await axios.postForm(url, { name: 'x' }, { adapter: 'fetch' })` sends the fields as `multipart/form-data`. A `form-data` object with `form.append('file', fs.createReadStream(path))` sent with `adapter: 'fetch'` uploads the file after reading it into memory.
- **Notes:** The HTTP adapter and spec-compliant `FormData` bodies are unchanged. A later change may stream `form-data` objects through the fetch adapter where the runtime supports request streams, instead of reading them into memory first.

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

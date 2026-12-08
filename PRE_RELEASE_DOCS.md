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

### `allowedSocketPaths` path normalization

- **Change:** When `allowedSocketPaths` is set, the Node HTTP adapter connects to the normalized `socketPath` it checked against the allowlist, and compares Windows named pipes and Linux abstract socket names exactly.
- **Source:** Port of the v0.x fix in [PR #11475](https://github.com/axios/axios/pull/11475); see the `allowedSocketPaths` entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** The `allowedSocketPaths` comment in the README request config block; the `allowedSocketPaths` entry in `docs/pages/advanced/request-config.md` and its Spanish, French, and Chinese translations.
- **Required content:** Say that paths are compared after resolving `.` and `..` segments (symlinks are not followed) and that the request connects to that normalized path, so `/run/link/../app.sock` connects to `/run/app.sock` even when `link` is a symlinked directory. An absolute `socketPath` connects to its normalized absolute path. A relative `socketPath` connects to its resolved absolute path, unless that exceeds 103 bytes, in which case a shorter path relative to the current working directory is used. Windows named pipes and Linux abstract socket names (leading `\0`) are compared exactly as given. Without `allowedSocketPaths`, `socketPath` is used as given.
- **Examples:** None needed.
- **Notes:** The v0.x README already carries this wording under `allowedSocketPaths`.

### `proxy-from-env` no longer a dependency

- **Change:** The proxy environment variable lookup now lives in `lib/helpers/proxyFromEnv.js`, and `proxy-from-env` is no longer a runtime dependency.
- **Source:** Port of the v0.x fix in [PR #11472](https://github.com/axios/axios/pull/11472); see the proxy environment variables entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** The disclosure timeline list in `docs/pages/misc/security.md` and its Spanish, French, and Chinese translations.
- **Required content:** Drop `proxy-from-env` from the list of upstream packages whose release can extend the disclosure timeline, leaving `follow-redirects` and `form-data`, to match `SECURITY.md`.
- **Examples:** None needed.
- **Notes:** `SECURITY.md` and `THREATMODEL.md` are updated in the same PR.

### `getUri` rejects a nullish url

- **Change:** `getUri` throws `AxiosError` with `ERR_INVALID_URL` for a `null` or `undefined` url without `baseURL` when the adapter is a built-in one, the same configs a request rejects.
- **Source:** [PR #11453](https://github.com/axios/axios/pull/11453).
- **Status:** Pending.
- **Docs targets:** The `getUri` section of `docs/pages/advanced/request-method-aliases.md` and its Spanish, French, and Chinese translations; the `getUri` mention in the README; the upgrade guide for the release that ships this.
- **Required content:** Say that `getUri` throws `ERR_INVALID_URL` when the url is `null` or `undefined` and no `baseURL` is set, unless a custom adapter or a `socketPath` on the Node HTTP adapter supplies the destination, and that an empty-string url is still accepted. The adapter is resolved first in that case, so an unknown adapter name or one unavailable in the current environment (such as `xhr` in Node) fails with the same adapter error a request gets, such as `ERR_NOT_SUPPORT`, instead of `ERR_INVALID_URL`. Replace the claim that `getUri` returns "the same string axios would put on the wire": it applies `baseURL`, `params`, `paramsSerializer`, and the url check, but does not run request interceptors, so a url, params, or `baseURL` set by an interceptor is not reflected and a url that only an interceptor supplies makes `getUri` throw. In the upgrade guide, note that `getUri({ params })` without a url previously returned a query-only string such as `?foo=bar` and `getUri()` with no url or `baseURL` returned `undefined`; callers that relied on either should pass `url: ''` or set `baseURL`.
- **Examples:** `axios.getUri({ params: { q: 1 } })` throws; `axios.getUri({ url: '', params: { q: 1 } })` returns `'?q=1'`.
- **Notes:** None.

### `serializeErrorResponse` error JSON snapshot

- **Change:** Opt-in `serializeErrorResponse` on `AxiosRequestConfig` includes a cycle-safe `response` snapshot in `AxiosError#toJSON()`.
- **Source:** [Issue #4836](https://github.com/axios/axios/issues/4836), [PR #11445](https://github.com/axios/axios/pull/11445).
- **Status:** Pending.
- **Docs targets:** README error-handling section and the request config block (next to `redact`); `docs/pages/advanced/error-handling.md` (`toJSON` and `redact` sections); a new `serializeErrorResponse` entry in `docs/pages/advanced/request-config.md`; the `redact` row in the hardening table of `docs/pages/misc/security.md`; the Spanish, French, and Chinese translations of each of those pages.
- **Required content:** Document that `response` is omitted by default to avoid circular JSON. When `serializeErrorResponse: true` (request config or instance defaults; any other non-boolean value is rejected), the snapshot includes `status`, `statusText`, `headers`, and `data` but not `response.config` or `response.request`. Explain `redact` inside the snapshot: it matches keys case-insensitively at any depth of `headers` and `data`, and listing `data`, `headers`, or `statusText` replaces that whole field. `status` is never redacted, because the error's top-level `status` and usually its message already show it. Because one `redact` list covers both config and response, a list containing `data` or `headers` (for example, to hide a request body) also hides the response body or headers. String bodies (text responses, or JSON that failed to parse) are copied as is and never scanned, so `redact` cannot mask values inside them. Describe the `JSON.stringify` rules the snapshot follows: `toJSON` hooks in response bodies (including on plain objects) are called with their key and expanded before redaction, boxed primitives are unwrapped, functions and symbols are dropped (a dropped array element becomes `null`), bigints become strings, cyclic response data drops back-edges, and nested axios errors in `response.data` are omitted. Snapshot objects have a null prototype, so `console.log` prints them as `[Object: null prototype]`. Warn that response headers such as `set-cookie` and the full response body are included, with no size limit of their own, so users shipping logs should add `set-cookie` and any sensitive body keys to `redact` and set `maxContentLength` to bound the body. Note that a value reached through several properties is copied once per property, as `JSON.stringify` does, so data built by a custom `transformResponse` that reuses objects heavily can produce a large snapshot. Note that values nested more than 100 levels deep, stream bodies, and binary bodies (`Buffer`, `ArrayBuffer`, typed arrays, `DataView`, `Blob`, `File`) are omitted, and that a body that cannot be read leaves `data` (or the whole `response`) out instead of making `toJSON()` throw. Add a note for pino users: pino's default `err` serializer copies the error's enumerable properties and never calls `toJSON()`, so `serializeErrorResponse` and `redact` do not apply there and pino logs the raw `response`; pass a custom `err` serializer that calls `error.toJSON()` to use them.
- **Examples:** `catch (error) { console.log(error.toJSON()); }` with `serializeErrorResponse: true` and optional `redact: ['Authorization', 'set-cookie']`. For pino: `pino({ serializers: { err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)) } })`.
- **Notes:** The security page `redact` row currently describes config redaction only; extend it to cover the response snapshot and the string-body limitation.

### Response duration clock

- **Change:** `response.duration` uses `performance.now()` instead of `Date.now()`.
- **Source:** [Issue #11407](https://github.com/axios/axios/issues/11407).
- **Status:** Pending.
- **Docs targets:** `docs/pages/advanced/response-schema.md` (Response duration) and the Spanish, French, and Chinese translations of that section; the README duration note tracked in the entry below.
- **Required content:** Replace the bullet saying the value is approximate wall-clock time measured with `Date.now()`. The value is now measured with the monotonic `performance.now()` and rounded to whole milliseconds, so system clock adjustments no longer affect it. Runtimes without `performance.now()` fall back to `Date.now()`, where backward clock adjustments are clamped to `0` and forward adjustments can inflate the value. Optionally note that this keeps axios compatible with Next.js Cache Components prerendering, which rejects `Date.now()`.
- **Notes:** The README entry below says "approximate wall-clock time"; use the new wording when applying it.

### `getAdapter` request config argument

- **Change:** The `getAdapter` typings accept an optional second `config` argument, which the runtime already forwards to adapter getters.
- **Source:** [Issue #11403](https://github.com/axios/axios/issues/11403), [PR #11404](https://github.com/axios/axios/pull/11404).
- **Status:** Pending.
- **Docs targets:** The `getAdapter` section of `docs/pages/advanced/api-reference.md` and its Spanish, French, and Chinese translations. Optionally cross-link from the custom `fetch` section of `docs/pages/advanced/fetch-adapter.md`.
- **Required content:** Update the signature to `getAdapter(adapters: AxiosAdapterConfig | AxiosAdapterConfig[] | undefined, config?: AxiosRequestConfig): AxiosAdapter`. The current docs signature (`string | string[]`) also omits `undefined` and adapter functions, which the typings have always accepted. Explain that `config` is passed to adapter getters: the built-in `fetch` adapter reads `env.fetch`, `env.Request`, and `env.Response` from it, and without `config` it uses the global implementations. For the built-in `fetch` adapter, other request fields are not used while resolving the adapter; they take effect when the returned adapter is called with a request config. Custom adapter getters may inspect any forwarded config field.
- **Examples:** `const fetchAdapter = getAdapter('fetch', { env: { fetch: customFetch } });`
- **Notes:** Passing a new `fetch` function on every call creates and caches a new adapter each time, so reuse the same `fetch` reference.

### Response duration (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** [PR #11214](https://github.com/axios/axios/pull/11214); shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Response schema and Handling errors sections.
- **Required content:** Add `duration` to the response schema and a short note on reading `error.response.duration` after checking `axios.isAxiosError(error)` and `error.response`. Use the docs-site wording in `docs/pages/advanced/response-schema.md` (Response duration) and `docs/pages/advanced/error-handling.md` (Response duration on errors): timing covers adapter execution only, streamed responses stop when the stream is available, the value is approximate wall-clock time, and errors without a response have no duration.

### Asynchronous XSRF cookie reads in the XHR adapter (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** PR #11166, issue #10826; shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Request config comments for `xsrfCookieName`, `xsrfHeaderName`, and `withXSRFToken`.
- **Required content:** Briefly note that the XHR adapter reads the XSRF cookie through `window.cookieStore` when available and falls back to `document.cookie`, with unchanged decoding, timeout, and cancellation behavior. Keep it scoped to XHR, as in `docs/pages/advanced/request-config.md` after the `withXSRFToken` warning.

### Opt-in UTF-8 Basic auth usernames (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** [PR #11159](https://github.com/axios/axios/pull/11159); shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Request config `auth` comment and `transitional` options.
- **Required content:** Add `encodeBasicAuthUsername: false` to the `transitional` block with a comment, and mention it under `auth`. Follow `docs/pages/advanced/authentication.md` (UTF-8 usernames): defaults are unchanged, it applies to XHR/Fetch only, a request-level `false` overrides an instance opt-in, and manual pre-encoding must be removed when opting in.

### Global TLS options for CONNECT-tunneled origins (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** PR #11178, related to #11176; shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Request config `proxy` comments.
- **Required content:** Note that HTTPS origins reached through a CONNECT proxy use `https.globalAgent` TLS options (such as a custom `ca`) when no `httpsAgent` is set, and that an explicit `httpsAgent` takes precedence. Follow the `proxy` section of `docs/pages/advanced/request-config.md`; do not recommend disabling certificate validation.

### Literal method-named request headers (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** [PR #11156](https://github.com/axios/axios/pull/11156); shipped in v1.21.0 as a breaking change for custom-class header defaults.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Config Defaults / Global axios defaults and AxiosHeaders guidance.
- **Required content:** Explain that `headers.common` and lower-case method keys are defaults buckets only for plain objects, null-prototype objects, and `AxiosHeaders`, so literal headers such as `Link` are preserved. Include the migration from `headers: { post: customDefaults }` to `headers: { post: { ...customDefaults } }`. Follow `docs/pages/advanced/headers.md` (Headers named after HTTP methods), `docs/pages/advanced/config-defaults.md` (Method-specific header defaults), and the v1.21.0 upgrade-guide note.

### Interceptor IDs and nullish handler recovery (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** PR #11139, #11114, and #11118; shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Interceptors section.
- **Required content:** State that the ID returned by `use()` is opaque and must be passed unchanged to `eject()`, recommend `eject()`/`clear()` over editing the handlers array, and note that unknown or stale IDs are no-ops. Follow the Removing Interceptors section of `docs/pages/advanced/interceptors.md`.

### RFC 9110 HTTP status code names (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** #11082, closes #11066; shipped in v1.20.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md`, wherever `HttpStatusCode` is introduced (currently not documented; add a short mention near Handling errors or the API overview).
- **Required content:** `HttpStatusCode.ContentTooLarge` (413) and `HttpStatusCode.UnprocessableContent` (422) are preferred; `PayloadTooLarge` and `UnprocessableEntity` remain deprecated aliases throughout v1.x, and numeric reverse lookups keep the legacy names. Follow the `HttpStatusCode` section of `docs/pages/advanced/api-reference.md`.

### Streaming reads from download progress events (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** #11121, closes #6796; shipped in v1.20.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Request config `onDownloadProgress` comment and Progress capturing section.
- **Required content:** Show reading new `responseText` through `progressEvent.event.target` (not `currentTarget`, which can be `null` for throttled deliveries), and note the final delivery on a successful XHR `loadend`. Follow the new final section of `docs/pages/advanced/progress-capturing.md`.

### Wrapped error stacks in `AxiosError` (README)

- **Change:** Bring `README.md` in line with the released docs site.
- **Source:** [PR #11142](https://github.com/axios/axios/pull/11142), related to [issue #6670](https://github.com/axios/axios/issues/6670); shipped in v1.21.0.
- **Status:** Pending (README only; the English, Spanish, French, and Chinese docs site was applied in [PR #11390](https://github.com/axios/axios/pull/11390)).
- **Docs targets:** `README.md` Handling errors section.
- **Required content:** Explain that wrapped errors append the original stack to `error.stack` after `Caused by:`, that `error.cause` remains the programmatic link, and that stacks are not redacted by `config.redact`. Do not present the marker as a parsing contract. Follow the Wrapped error stacks section of `docs/pages/advanced/error-handling.md`.

### `AxiosHeaders` encoding shortcut lists

- **Change:** The `Content-Encoding` shortcuts now exist at runtime, and the `Accept-Encoding` shortcuts are declared in both type files.
- **Source:** [Issue #11432](https://github.com/axios/axios/issues/11432).
- **Status:** Pending.
- **Docs targets:** `README.md` AxiosHeaders Shortcuts, `docs/pages/advanced/header-methods.md` Shortcuts, and the Spanish, French, and Chinese translations.
- **Required content:** Keep the `setContentEncoding`, `getContentEncoding`, `hasContentEncoding` entries, which now match the runtime. Add `setAcceptEncoding`, `getAcceptEncoding`, `hasAcceptEncoding`; add the existing `Authorization` shortcuts (`setAuthorization`, `getAuthorization`, `hasAuthorization`); and mention `getSetCookie()` in the methods list, since none of these appear in the shortcut lists today.
- **Notes:** Release-time documentation only; the runtime and type changes ship with the PR. Translations use their own section headings and may need localized wording.

### Fetch capability probe cleanup

- **Change:** The fetch adapter now cancels the throwaway body it reads while probing for response-stream support.
- **Source:** [PR #11241](https://github.com/axios/axios/pull/11241); `PRE_RELEASE_CHANGELOG.md` Bug Fixes, Fetch adapter - capability probe cleanup.
- **Status:** Pending.
- **Docs targets:** `docs/pages/advanced/fetch-adapter.md`, the custom `env.Response` paragraph about stream bodies.
- **Required content:** One sentence: when axios builds the adapter it reads `new Response('').body` from `env.Response` once to detect stream support and then calls `cancel()` on that body, so a custom `Response` should return a fresh body per instance; a missing or failing `cancel()` is ignored and does not change detected support.
- **Notes:** Internal behavior only; no API, option, or type change and no migration.

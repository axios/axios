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

### `serializeErrorResponse` error JSON snapshot

- **Change:** Opt-in `serializeErrorResponse` on `AxiosRequestConfig` includes a cycle-safe `response` snapshot in `AxiosError#toJSON()`.
- **Source:** [Issue #4836](https://github.com/axios/axios/issues/4836), [PR #11445](https://github.com/axios/axios/pull/11445).
- **Status:** Pending.
- **Docs targets:** README error-handling section and the request config block (next to `redact`); `docs/pages/advanced/error-handling.md` (`toJSON` and `redact` sections); a new `serializeErrorResponse` entry in `docs/pages/advanced/request-config.md`; the `redact` row in the hardening table of `docs/pages/misc/security.md`; the Spanish, French, and Chinese translations of each of those pages.
- **Required content:** Document that `response` is omitted by default to avoid circular JSON. When `serializeErrorResponse: true` (request config or instance defaults; any other non-boolean value is rejected), the snapshot includes `status`, `statusText`, `headers`, and `data` but not `response.config` or `response.request`. Explain `redact` inside the snapshot: it matches keys case-insensitively at any depth of `headers` and `data`, and listing `data`, `headers`, or `statusText` replaces that whole field. `status` is never redacted, because the error's top-level `status` and usually its message already show it. Because one `redact` list covers both config and response, a list containing `data` or `headers` (for example, to hide a request body) also hides the response body or headers. String bodies (text responses, or JSON that failed to parse) are copied as is and never scanned, so `redact` cannot mask values inside them. Describe the `JSON.stringify` rules the snapshot follows: `toJSON` hooks in response bodies (including on plain objects) are called with their key and expanded before redaction, boxed primitives are unwrapped, functions and symbols are dropped (a dropped array element becomes `null`), bigints become strings, cyclic response data drops back-edges, and nested axios errors in `response.data` are omitted. Snapshot objects have a null prototype, so `console.log` prints them as `[Object: null prototype]`. Warn that response headers such as `set-cookie` and the full response body are included, with no size limit of their own, so users shipping logs should add `set-cookie` and any sensitive body keys to `redact` and set `maxContentLength` to bound the body. Note that a value reached through several properties is copied once per property, as `JSON.stringify` does, so data built by a custom `transformResponse` that reuses objects heavily can produce a large snapshot. Note that values nested more than 100 levels deep, stream bodies, and binary bodies (`Buffer`, `ArrayBuffer`, typed arrays, `DataView`, `Blob`, `File`) are omitted, and that a body that cannot be read leaves `data` (or the whole `response`) out instead of making `toJSON()` throw. Add a note for pino users: pino's default `err` serializer copies the error's enumerable properties and never calls `toJSON()`, so `serializeErrorResponse` and `redact` do not apply there and pino logs the raw `response`; pass a custom `err` serializer that calls `error.toJSON()` to use them.
- **Examples:** `catch (error) { console.log(error.toJSON()); }` with `serializeErrorResponse: true` and optional `redact: ['Authorization', 'set-cookie']`. For pino: `pino({ serializers: { err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)) } })`.
- **Notes:** The security page `redact` row currently describes config redaction only; extend it to cover the response snapshot and the string-body limitation.

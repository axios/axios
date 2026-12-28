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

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

### Buffer arrays in URL-encoded forms

- **Change:** Node serializes flat arrays of Buffers with the same base64 encoding as scalar Buffer fields.
- **Source:** [#11578](https://github.com/axios/axios/pull/11578) and the Node URL-encoded forms with Buffer arrays entry in `PRE_RELEASE_CHANGELOG.md`.
- **Status:** Pending.
- **Docs targets:** README and website, URL-encoded bodies, automatic serialization.
- **Required content:** Explain that each Buffer is sent as base64. Use strings for plain text.
- **Examples:** With `Content-Type: application/x-www-form-urlencoded`, posting `{ files: [Buffer.from([0xfb, 0xff])] }` produces `files%5B%5D=%2B%2F8%3D` with the default array notation.
- **Notes:** This applies to Node URL-encoded forms. Multipart uploads keep their binary data.

### Agents in `AxiosError#toJSON()` snapshots

- **Change:** `AxiosError#toJSON()` replaces Node agents in the config snapshot with a `[ClassName]` label instead of serializing them.
- **Source:** [PR #11362](https://github.com/axios/axios/pull/11362), [issue #11145](https://github.com/axios/axios/issues/11145).
- **Status:** Pending.
- **Docs targets:** The `toJSON` and `redact` paragraph in the README "Handling Errors" section; `docs/pages/advanced/error-handling.md` and its Spanish, French, and Chinese translations; the `httpAgent`/`httpsAgent` entries in the request config pages if they mention logging.
- **Required content:** Say that the config in `error.toJSON()` (and `JSON.stringify(error)`) shows an agent as a label such as `[Agent]` or `[HttpsProxyAgent]`, not its fields. This applies to class instances under `httpAgent` or `httpsAgent` keys at any depth, to other references to the agent set on `config.httpAgent` or `config.httpsAgent`, and to class instances (not plain objects) without a `toJSON()` method that have a Node agent's shape (an `addRequest()` method and own `sockets`, `freeSockets`, and `requests` data properties), such as the agent reached through a response stream sent as `data`. Values under the agent keys that are plain objects, arrays, `Date`, `RegExp`, `URLSearchParams`, or that have a `toJSON()` method keep their usual serialization. Applications that need agent details in logs should record them from the agent directly. Next to the existing `redact` text, note that a redacted key's value is no longer read, so a getter there is not invoked.
- **Examples:** `new AxiosError('Boom', 'ECODE', { httpAgent: new http.Agent() }).toJSON().config.httpAgent` is `'[Agent]'`.
- **Notes:** Reason for the change: snapshots that walked an in-use agent grew without bound and could exhaust the heap.

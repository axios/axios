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

### Empty FormData field names

- **Change:** `axios.formToJSON()` and JSON request serialization preserve empty field names.
- **Source:** [Pre-release changelog](PRE_RELEASE_CHANGELOG.md#bug-fixes), "Empty FormData field names". Earlier proposals by [marceli1404 (#11191)](https://github.com/axios/axios/pull/11191) and [maple-pwn (#11278)](https://github.com/axios/axios/pull/11278).
- **Status:** Pending.
- **Docs targets:** The README section "Converting FormData to JSON", `docs/pages/advanced/multipart-form-data-format.md`, the `formToJSON` section of `docs/pages/advanced/api-reference.md`, and the Spanish, French, and Chinese translations of both pages.
- **Required content:** Explain that an empty field name produces the key `""`. Earlier versions used the key `"undefined"`, which could combine values from two distinct fields.
- **Examples:** Given `form.append('', 'a')` and `form.append('undefined', 'b')`, `axios.formToJSON(form)` returns `{ '': 'a', 'undefined': 'b' }`.
- **Notes:** At the root, `[]` is the array notation for an empty name. Fields named `""` and `"[]"` share the key `""`, so their values combine in insertion order. Other dot and bracket paths are unchanged.

### Agents in `AxiosError#toJSON()` snapshots

- **Change:** `AxiosError#toJSON()` replaces Node agents in the config snapshot with a `[ClassName]` label instead of serializing them.
- **Source:** [PR #11362](https://github.com/axios/axios/pull/11362), [issue #11145](https://github.com/axios/axios/issues/11145).
- **Status:** Pending.
- **Docs targets:** The `toJSON` and `redact` paragraph in the README "Handling Errors" section; `docs/pages/advanced/error-handling.md` and its Spanish, French, and Chinese translations; the `httpAgent`/`httpsAgent` entries in the request config pages if they mention logging.
- **Required content:** Say that the config in `error.toJSON()` (and `JSON.stringify(error)`) shows an agent as a label such as `[Agent]` or `[HttpsProxyAgent]`, not its fields. This applies to class instances under `httpAgent` or `httpsAgent` keys at any depth, to other references to the agent set on `config.httpAgent` or `config.httpsAgent`, and to class instances (not plain objects) without a `toJSON()` method that have a Node agent's shape (an `addRequest()` method and own `sockets`, `freeSockets`, and `requests` data properties), such as the agent reached through a response stream sent as `data`. Values under the agent keys that are plain objects, arrays, `Date`, `RegExp`, `URLSearchParams`, or that have a `toJSON()` method keep their usual serialization. Applications that need agent details in logs should record them from the agent directly. Next to the existing `redact` text, note that a redacted key's value is no longer read, so a getter there is not invoked.
- **Examples:** `new AxiosError('Boom', 'ECODE', { httpAgent: new http.Agent() }).toJSON().config.httpAgent` is `'[Agent]'`.
- **Notes:** Reason for the change: snapshots that walked an in-use agent grew without bound and could exhaust the heap.

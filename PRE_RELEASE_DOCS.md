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

### Cleanup on signals returned by `CancelToken.toAbortSignal()`

- **Change:** TypeScript callers can detach the abort listener from an existing cancel token.
- **Source:** [#11627](https://github.com/axios/axios/pull/11627).
- **Status:** Pending.
- **Docs targets:** The CancelToken signature in `docs/pages/advanced/api-reference.md` and its Spanish, French and Chinese translations.
- **Required content:** Show `toAbortSignal(): AbortSignal & { unsubscribe?(): void }`. Calling the cleanup method detaches this signal from the token. It does not cancel the token or abort other signals.
- **Examples:** `const signal = source.token.toAbortSignal()` followed by `signal.unsubscribe?.()` when the listener is no longer needed.
- **Notes:** Custom tokens can still return a plain `AbortSignal`. Keep the deprecation guidance for CancelToken.

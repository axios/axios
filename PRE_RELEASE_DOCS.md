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

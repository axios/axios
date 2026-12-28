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

### Header getter return types

- **Change:** The five existing header shortcuts now require a regular expression for the match overload.
- **Source:** [Issue #11582](https://github.com/axios/axios/issues/11582), [PR #11583](https://github.com/axios/axios/pull/11583).
- **Status:** Pending.
- **Docs targets:** The Shortcuts section of `docs/pages/advanced/header-methods.md` and its Spanish, French and Chinese translations. Check the AxiosHeaders examples in the README for consistency.
- **Required content:** The parser remains optional. Explain how TypeScript distinguishes raw values from regular expression matches for Content-Type, Content-Length, Accept, User-Agent and Authorization.
- **Examples:** With a Content-Type of `text/plain`, `headers.getContentType()` returns the string and `headers.getContentType(/text/)` returns a match array.
- **Notes:** TypeScript only. Code that assigned the raw value to a match array may need to pass a regular expression.

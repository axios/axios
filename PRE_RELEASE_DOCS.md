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

### Retry guide translations

- **Change:** The English retry guide's interceptors skip canceled requests, end a retry delay when the request's `signal` is aborted, and accept both `Retry-After` formats.
- **Source:** `docs/pages/advanced/retry.md`.
- **Status:** Pending.
- **Docs targets:** `docs/es/pages/advanced/retry.md`, `docs/fr/pages/advanced/retry.md`, and `docs/zh/pages/advanced/retry.md`.
- **Required content:** Copy the updated code samples from the English page and translate the changed prose: the `delay` helper sentence, the two `Retry-After` formats, and the "Combining retry with cancellation" section with its warning.
- **Examples:** Use the samples in the English page unchanged, apart from translated comments.
- **Notes:** The translated pages still contain the old samples, which delay cancellation until every backoff has passed and retry immediately when `Retry-After` is an HTTP date.

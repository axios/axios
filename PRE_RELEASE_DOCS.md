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

### Node fetch upload progress

- **Change:** Preserve `Content-Length` for known-size uploads with `onUploadProgress`.
- **Source:** [#11617](https://github.com/axios/axios/issues/11617), [#11619](https://github.com/axios/axios/pull/11619)
- **Status:** Pending
- **Docs targets:** README progress capturing and fetch adapter sections.
- **Required content:** In Node, enabling upload progress preserves the byte length of a buffered body. The fetch adapter still streams the upload, so fetch cannot replay it for a 307 or 308 redirect.
- **Examples:** For a redirecting endpoint, use the final upload URL directly.
- **Notes:** No change to browser header handling or the public API.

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

### Header rewrite matchers

- **Change:** Header rewrite matchers.
- **Source:** [#11247](https://github.com/axios/axios/issues/11247).
- **Status:** Pending.
- **Docs targets:** README and docs site sections for `AxiosHeaders#set` and named setters.
- **Required content:** Explain that callbacks, string substrings, and regular expressions match the current string value when setting a single named header. Bulk setters continue to accept a boolean rewrite argument. A callback receives the current value, stored header name, and headers instance, with the instance also bound as `this`. Missing or undefined headers are set without invoking the matcher. Null, false, and multi-value headers keep their existing value when a matcher is supplied. Replacing a stored `false` still requires passing `true` as the rewrite argument.

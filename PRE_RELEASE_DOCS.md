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

- **Change:** `AxiosError#toJSON()` snapshots are bounded by a shared 5000-value node budget (`[Truncated]` marker).
- **Source:** Issue #11557 (general snapshot-cost tracker; the targeted agent-labelling fix is #11362), PR #11559.
- **Status:** Pending
- **Docs targets:** README and docs-site error-handling/`AxiosError` sections that describe `toJSON()` output (and any logging guidance that stringifies errors).
- **Required content:** Explain that the plain (`utils.toJSONObject`) and redacted (`config.redact`) snapshot walkers share one budget of 5000 visited values per `toJSON()` call; that past the budget each remaining subtree is emitted as the string `[Truncated]` instead of being expanded (which also means sibling keys after an exhausted subtree can be truncated, depending on key order); that ancestor cycles, nested `toJSON` handling, and redaction masking are unchanged; and that ordinary configs produce identical output to before. State that there is no public option to raise the budget in this change.
- **Examples:** A config whose one key references the same nested object graph from many places, showing the marker in the `toJSON()` output instead of an exponentially expanded snapshot.
- **Notes:** If the agent-labelling fix (#11362) also lands in the same release, align the wording so the two mechanisms (labelling agents vs the general node budget) are not presented as alternatives. Translation follow-up applies to translated docs as usual.

## Summary

Makes the DittoCode per-run artifact panel (`AgentJobArtifacts`) clear about **where each part of a run's output lives** and **scalable to runs with 1000+ artifacts**. Pairs with backend ditto-assistant/backend#1455 (git-aware capture + `repo_stored` disposition + `storage`/`isStoredRepo`/`branch`/`commit` metadata + manifest pagination).

## 1. Storage clarity

- **Legend**: one concise line — files are saved in Ditto and open in Files; GitHub-backed repos stay on GitHub (not copied); build outputs and `.gitignore`d files are skipped.
- **Repositories section**: separates repos into "On GitHub" (link card → opens the repo on GitHub) vs "Stored in Ditto", instead of burying them in "Not saved".
- **Per-file storage badge**: each produced file shows an "In Ditto" chip ("In Ditto · repo" when it came from a stored repo).
- New disposition labels/icons for `repo_stored` ("Stored in Ditto"); repo link/store outcomes no longer appear under "Not saved".

## 2. Review fixes

- Section title no longer mixes the placeholder-excluded file count with the server total; shows a "+" when more pages exist and "Run output" for repo-only runs instead of "Files produced (0)".
- Repo cards render a clickable link only when a `repoUrl` exists — never a dead `href="#"`.
- `storedRepos` dedups against linked repos so a repo can't appear in both lists.

## 3. Scalability (1000+ artifacts)

- **Cap + virtualize**: each section renders ~20 rows inline; a "Show all N" toggle swaps in the existing `VirtualizedList` (windowed), so a run with thousands of files/manifest rows mounts ~20 DOM nodes per section instead of 12k+ on first expand.
- **Hoisted row components**: `FileRow` + new `RepoLinkRow`/`StoredRepoRow`/`NotSavedRow` and `SKIP_HIDDEN` moved to module scope so they aren't recreated on every parent render.
- **Pagination**: new `useAgentJobArtifactsInfinite` fetches artifacts (100/page) and manifest (500/page) incrementally and accumulates pages; a "Load more" button appears while `hasNextPage`. Loads on demand instead of one giant response + 2000-row zod parse.

## Testing

- `tsgo` typecheck, `oxlint`, `oxfmt --check` all clean.

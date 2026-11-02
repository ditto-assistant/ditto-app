---
name: dependency-diff-security-scan
description: Security-review dependency bump pull requests by inspecting the actual upstream package/repository diff, release metadata, and published package contents. Use when Codex is asked to scan open dependency update PRs, Dependabot/Renovate bumps, package upgrades, lockfile-only updates, or supply-chain risk from npm/GitHub dependencies.
---

# Dependency Diff Security Scan

## Overview

Review dependency bumps from the upstream source first. Do not treat a one-line `package.json` PR as the real diff; determine what code, package metadata, release automation, native binaries, and transitive packages changed between the old and new published versions.

For high-risk requests, use one subagent per dependency bump when subagents are available. Give each subagent one PR/package/version range and require upstream compare evidence.

## Workflow

1. Identify dependency bump PRs.
   - Use PR metadata, labels, author, branch names, and changed manifests.
   - Record package name, old version/range, new version/range, dependency type, PR URL, and changed files.
   - Check whether tracked lockfiles changed. Stale lockfiles are a merge blocker for reproducibility even when upstream code looks safe.

2. Resolve the upstream source of truth.
   - Use package metadata (`npm view <pkg>@<version> repository dist scripts dependencies optionalDependencies peerDependencies maintainers time --json`) to find the repo, tarball, scripts, maintainers, and dependency graph.
   - Prefer upstream GitHub tags/releases/compare ranges for code review.
   - If tags are missing, map npm versions to commits using `gitHead`, package publish timestamps, changelog entries, or package-path history. State the confidence and method.

3. Inspect the actual upstream diff.
   - Review files under the changed package path, related transitive package paths, package metadata, build/release scripts, native binding loaders, and lockfiles in the upstream repo.
   - For monorepos, separate relevant package changes from unrelated workspace churn.
   - Use commit links, compare links, and file paths as evidence.

4. Inspect published package contents when useful.
   - Compare tarball metadata and file layout for old vs new versions.
   - Look for new `preinstall`, `install`, `postinstall`, `prepare`, `bin`, native `.node` files, downloaded binaries, generated bundles, minified/obfuscated code, or unexpected files.
   - For native packages, check optional platform packages, `os`/`cpu`/`libc` selectors, binary loader behavior, provenance/signature metadata if available, and whether install-time download behavior was introduced.

5. Evaluate security-relevant behavior.
   - Runtime dependencies: auth/session/token handling, redirects, persistence, storage/network endpoints, cryptography, sandbox boundaries, request signing, data exfiltration surfaces.
   - Build/test tooling: config loading, plugin resolution, filesystem scanning, environment variables, command execution, test worker isolation, snapshot/mocking behavior.
   - Type-only packages: confirm tarball contains declarations only, no scripts/bin, and review type changes around trust boundaries such as `fs`, `child_process`, `crypto`, `process`, `fetch`, URL, streams, and test APIs.
   - Release/publish path: new workflows, changed token handling, OIDC/provenance, action pinning, new third-party actions, generated artifacts, and maintainer/publisher anomalies.

6. Report results.
   - Lead with blocking findings, then informational risk.
   - Include upstream compare/release links, commit/tag evidence, package metadata observations, published package checks, local PR state, and a clear merge recommendation.
   - Distinguish upstream security safety from local merge readiness. A bump can be upstream-safe but still not mergeable because lockfiles are stale.

## Red Flags

- New lifecycle scripts or install-time downloads.
- New or broadened command execution, dynamic `require`/`import`, `eval`, shelling out, or network access.
- Native binary loader changes, new platform packages, unpinned binary URLs, or missing provenance where the old package had it.
- Runtime auth/token/session/redirect/persistence changes without clear tests or release notes.
- Build tooling that expands filesystem scanning into secrets, follows symlinks unexpectedly, or resolves plugins from less-trusted locations.
- Maintainer, repository, package name, provenance, or tarball layout anomalies.
- Local manifest changes without corresponding tracked lockfile changes.

## Reference Checklist

For a compact audit checklist and report template, read `references/audit-checklist.md`.

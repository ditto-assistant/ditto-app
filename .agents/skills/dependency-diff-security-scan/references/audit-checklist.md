# Dependency Bump Security Audit Checklist

## Inputs

- PR URL and changed files.
- Package name, old version, new version, dependency type.
- Manifest and lockfile names.
- Upstream repository, package path, compare URL, release URL, npm tarball URLs.

## Commands

Use commands like these, adapting package manager and host as needed:

```bash
gh pr diff <pr> --name-only
gh pr diff <pr> --patch
npm view <pkg>@<old> name version repository dist scripts dependencies optionalDependencies peerDependencies maintainers time --json
npm view <pkg>@<new> name version repository dist scripts dependencies optionalDependencies peerDependencies maintainers time --json
gh api repos/<owner>/<repo>/compare/<old-tag>...<new-tag> --jq '{status, ahead_by, total_commits, files: [.files[] | {filename,status,additions,deletions}]}'
```

Prefer GitHub compare pages and release pages for human-readable evidence. Use package tarballs when generated bundles, native binaries, or absent tags make repository diffs insufficient.

## Report Template

```markdown
**PR <number>: <package> <old> -> <new>**

Verdict: <mergeable / do not merge as-is / blocked>
Severity: <none / info / low / medium / high / critical>

Upstream evidence:
- Compare: <url>
- Release/tag/commit: <url>
- Package metadata/tarball: <summary>

Security assessment:
- <changed code paths and safety read>
- <scripts/bin/native/dependency/release workflow findings>
- <runtime/build/type-only blast radius>

Local PR readiness:
- <changed files>
- <lockfile state>
- <CI/security checks if inspected>

Recommendation:
- <specific action>
```

## Decision Rules

- Block high/critical upstream risk until explained or patched.
- Treat stale tracked lockfiles as not merge-ready even when upstream code is safe.
- Do not accept "metadata looked normal" as sufficient for nontrivial bumps; cite the upstream diff or explain why no source diff exists.
- If a monorepo compare is huge, narrow the report to package paths, related transitive package paths, release/publish paths, and app-relevant runtime paths.

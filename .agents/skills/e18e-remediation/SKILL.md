---
name: e18e-remediation
description: Use when a user wants to reduce duplicate dependencies, install size, or dependency count in a Bun or JavaScript project using `bunx @e18e/cli analyze`. Runs the analyzer, captures baseline metrics, prioritizes safe high-yield dedupe changes, verifies build and tests, and reports exact before/after numbers.
---

# E18E Remediation

Use this skill when the task is to improve an `e18e` report, reduce duplicate packages, or make Bun lockfile dependency convergence more repeatable.

## Baseline

Start by measuring the current state:

- Run `bunx @e18e/cli analyze`
- Record install size, dependency counts, and duplicate dependency count
- Keep the full warning list so you can target the highest-yield families first

If the repository already has an open branch or PR for the work, preserve the existing scope and report deltas against the original analyzer output.

## Prioritization

Work from lowest risk and highest yield to highest risk and lowest yield:

1. Align direct dependencies that belong to the same toolchain or vendor family.
2. Remove unused direct dependencies and obsolete config paths.
3. Upgrade build and test tooling to newer stable releases when that collapses transitive duplicates.
4. Add targeted `overrides` only for low-risk, semver-compatible transitive packages.

Good first targets:

- Tailwind stack: `tailwindcss`, `@tailwindcss/*`
- Vite and Vitest packages
- TanStack query and persistence packages
- Type packages like `@types/node`
- Patch or minor transitive splits where the major line is already shared

Avoid forcing convergence across incompatible major versions just to reduce the warning count. Older Rollup, Workbox, Capacitor, or Babel-era transitive splits can become riskier than the analyzer gain is worth.

## Investigation

Before changing versions, inspect what is actually pulling each duplicate in:

- Run `npm view <package> version peerDependencies dependencies` for candidate upgrades
- Search `package.json`, lockfiles, and config with `rg`
- Use `bun why <package>` if the tree is unclear

Prefer decisions that remove entire dependency paths instead of only masking them with overrides.

## Change Patterns

Use these patterns in order:

- Align sibling packages to the same supported version range or exact version
- Remove unused tooling and delete the now-obsolete config file that depended on it
- Prefer stable releases over beta tooling if the beta is creating extra duplication
- Add narrow `overrides` for safe transitive packages after direct cleanup is done

Examples of good changes:

- Pinning a fragmented toolchain to one version
- Removing an unused PostCSS path after moving fully to a Vite plugin
- Aligning closely related TanStack packages so they share the same core package
- Overriding patch-level transitive packages like `@types/node` or helper libraries

## Verification

After each meaningful pass:

- Run `bun install` to refresh `bun.lock`
- Run the project build, usually `bun run build`
- Run tests when available and practical, usually `bun run test`
- Rerun `bunx @e18e/cli analyze`

The analyzer may still exit non-zero if warnings remain. Treat that as expected unless the user asked for a zero-warning result.

## Reporting

Report exact before and after numbers:

- Duplicate dependency count
- Install size
- Total dependency count

Summarize what changed in terms of risk:

- Direct dependency alignment
- Removed unused dependencies or configs
- Stable upgrades
- Low-risk transitive overrides

Call out what remains and why it was left alone. If the package is private, leave the license suggestion unresolved unless the user explicitly wants it addressed. If the package should not be published, setting `"private": true` is appropriate.

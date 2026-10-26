#!/usr/bin/env bun
/**
 * Gatekeeper between the release-notes agent and the credentialed publish
 * step in .github/workflows/release-notes.yml.
 *
 * The agent runs without GitHub credentials and may only leave two changes in
 * the working tree: the `"version"` line of package.json and the new
 * `src/components/WhatsNew/versions/<version>.json`. This script fails unless
 * that is exactly what it left, and that the JSON matches the release-notes
 * schema, so nothing the agent was talked into doing can reach a branch.
 *
 * Usage: [RELEASE_VERSION=x.y.z] bun scripts/release/check-release-notes-diff.ts
 * With RELEASE_VERSION, the notes must be for that release, and package.json
 * may stay untouched when main is already at or past it.
 * Prints `version=<x.y.z>` (for $GITHUB_OUTPUT) when there is a valid change,
 * prints nothing and exits 0 when the agent changed nothing, exits 1 otherwise.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { VersionNotesSchema } from "../../src/components/WhatsNew/versions/schema"

const VERSIONS_DIR = "src/components/WhatsNew/versions"
const SEMVER = /^\d+\.\d+\.\d+$/

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

export interface WorkingTreeChange {
  /** Path relative to the repo root. */
  path: string
  /** Porcelain status, e.g. "M", "A", "??", "D". */
  status: string
}

export type DiffVerdict =
  | { kind: "none" }
  | { kind: "ok"; version: string }
  | { kind: "rejected"; reason: string }

/**
 * Pure check over what the agent changed. `packageJsonBefore` / `After` are
 * the file contents at HEAD and in the working tree; `readNotes` reads the new
 * notes file. `releaseVersion`, when given, names the release the notes are
 * for; otherwise it is taken from package.json.
 */
export function checkReleaseNotesDiff(
  changes: WorkingTreeChange[],
  packageJsonBefore: string,
  packageJsonAfter: string,
  readNotes: (path: string) => string,
  releaseVersion?: string
): DiffVerdict {
  if (changes.length === 0) return { kind: "none" }

  let packageVersion: string
  try {
    packageVersion = JSON.parse(packageJsonAfter).version
  } catch {
    return { kind: "rejected", reason: "package.json is not valid JSON" }
  }
  if (typeof packageVersion !== "string" || !SEMVER.test(packageVersion)) {
    return {
      kind: "rejected",
      reason: `package.json version '${packageVersion}' is not x.y.z`,
    }
  }
  const version = releaseVersion ?? packageVersion
  if (!SEMVER.test(version)) {
    return {
      kind: "rejected",
      reason: `release version '${version}' is not x.y.z`,
    }
  }

  const notesPath = `${VERSIONS_DIR}/${version}.json`
  const allowed = new Set(["package.json", notesPath])
  const unexpected = changes.filter((change) => !allowed.has(change.path))
  if (unexpected.length > 0) {
    return {
      kind: "rejected",
      reason: `unexpected changes: ${unexpected.map((c) => `${c.status} ${c.path}`).join(", ")}`,
    }
  }

  const notesChange = changes.find((change) => change.path === notesPath)
  if (!notesChange || !["A", "??"].includes(notesChange.status)) {
    return {
      kind: "rejected",
      reason: `${notesPath} must be a new file`,
    }
  }

  if (changes.some((change) => change.path === "package.json")) {
    if (packageVersion !== version) {
      return {
        kind: "rejected",
        reason: `package.json may only move to the release version (${version}), not ${packageVersion}`,
      }
    }
    let previousVersion: unknown
    try {
      previousVersion = JSON.parse(packageJsonBefore).version
    } catch {
      return { kind: "rejected", reason: "HEAD package.json is not valid JSON" }
    }
    if (
      typeof previousVersion === "string" &&
      SEMVER.test(previousVersion) &&
      compareSemver(version, previousVersion) <= 0
    ) {
      return {
        kind: "rejected",
        reason: `package.json version must move forward (${previousVersion} -> ${version})`,
      }
    }
    const before = packageJsonBefore.split("\n")
    const after = packageJsonAfter.split("\n")
    const changedLines =
      before.length === after.length
        ? // Validate the replacement text, not the line it replaced.
          after.filter((line, i) => line !== before[i])
        : null
    if (
      changedLines === null ||
      changedLines.length !== 1 ||
      !/^\s*"version": "[^"]+",?$/.test(changedLines[0])
    ) {
      return {
        kind: "rejected",
        reason: "package.json may only change its version line",
      }
    }
  }

  let notes: unknown
  try {
    notes = JSON.parse(readNotes(notesPath))
  } catch {
    return { kind: "rejected", reason: `${notesPath} is not valid JSON` }
  }
  const parsed = VersionNotesSchema.safeParse(notes)
  if (!parsed.success) {
    return {
      kind: "rejected",
      reason: `${notesPath} does not match the release-notes schema`,
    }
  }

  return { kind: "ok", version }
}

function workingTreeChanges(): WorkingTreeChange[] {
  const out = execFileSync(
    "git",
    ["status", "--porcelain", "--untracked-files=all"],
    {
      encoding: "utf8",
    }
  )
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => ({ status: line.slice(0, 2).trim(), path: line.slice(3) }))
}

if (import.meta.main) {
  const verdict = checkReleaseNotesDiff(
    workingTreeChanges(),
    execFileSync("git", ["show", "HEAD:package.json"], { encoding: "utf8" }),
    readFileSync("package.json", "utf8"),
    (path) => readFileSync(path, "utf8"),
    process.env.RELEASE_VERSION || undefined
  )
  if (verdict.kind === "rejected") {
    console.error(`Refusing to publish release notes: ${verdict.reason}`)
    process.exit(1)
  }
  if (verdict.kind === "ok") console.log(`version=${verdict.version}`)
}

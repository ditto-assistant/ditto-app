#!/usr/bin/env bun
/** Plan every missing tagged release in the existing What's New archive. */
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

export const NOTES_DIR = "src/components/WhatsNew/versions"
export const DEFAULT_MAX_RELEASES_PER_RUN = 30
const SEMVER = /^\d+\.\d+\.\d+$/

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number)
  const right = b.split(".").map(Number)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return 0
}

export interface ReleaseNotesTarget {
  version: string
  sha: string
  base: string | null
  notes: string
  commits: string
}

export interface ReleaseNotesPlan {
  version: string
  releases: ReleaseNotesTarget[]
}

export function planReleaseNotes(
  cwd = process.cwd(),
  maxReleases = DEFAULT_MAX_RELEASES_PER_RUN
): ReleaseNotesPlan {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    }).trim()
  const versions = git("tag", "--merged", "HEAD", "--list", "v*")
    .split("\n")
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
    .map((tag) => tag.slice(1))
    .sort(compareVersions)
  const latestVersion = versions.at(-1) ?? ""
  const existing = new Set(
    readdirSync(join(cwd, NOTES_DIR))
      .filter(
        (name) => name.endsWith(".json") && SEMVER.test(name.slice(0, -5))
      )
      .map((name) => name.slice(0, -5))
  )
  // Older tags predate the What's New archive. Do not recreate that prehistory.
  const sortedExisting = [...existing].sort(compareVersions)
  const firstArchived = sortedExisting[0]
  const latestArchived = sortedExisting.at(-1)
  const releases: ReleaseNotesTarget[] = []
  for (let i = 0; i < versions.length; i++) {
    const current = versions[i]
    if (
      existing.has(current) ||
      (firstArchived && compareVersions(current, firstArchived) < 0)
    )
      continue
    const sha = git("rev-parse", `v${current}^{commit}`)
    // Select an ancestor, not an unrelated release branch or a later notes
    // merge: code shipped before the notes PR merged must still be covered.
    let base: string | null = null
    for (let j = i - 1; j >= 0; j--) {
      const candidate = git("rev-parse", `v${versions[j]}^{commit}`)
      if (git("rev-list", "--count", `${sha}..${candidate}`) === "0") {
        base = candidate
        break
      }
    }
    const range = base ? `${base}..${sha}` : sha
    const sourceChanges = git(
      "log",
      "--format=%H",
      range,
      "--",
      "src/",
      `:(exclude)${NOTES_DIR}/*.json`
    )
    if (!sourceChanges) continue
    releases.push({
      version: current,
      sha,
      base,
      notes: `${NOTES_DIR}/${current}.json`,
      commits: `${current}.txt`,
    })
  }
  if (maxReleases > 0 && releases.length > maxReleases) {
    // Bound each run to a reviewable, timeout-safe catch-up batch. Ensure
    // historical non-user-facing holes older than the archive tip never crowd
    // out newer unarchived releases from advancing the pipeline.
    let batch = releases.slice(0, maxReleases)
    if (latestArchived) {
      const newer = releases.filter(
        (entry) => compareVersions(entry.version, latestArchived) > 0
      )
      if (
        newer.length > 0 &&
        !batch.some(
          (entry) => compareVersions(entry.version, latestArchived) > 0
        )
      ) {
        batch = newer.slice(0, maxReleases)
      }
    }
    const batchTip = batch.at(-1)!.version
    const version =
      latestArchived &&
      versions.includes(latestArchived) &&
      compareVersions(latestArchived, batchTip) > 0
        ? latestArchived
        : batchTip
    return { version, releases: batch }
  }
  return { version: latestVersion, releases }
}

export function writeReleaseNotesInput(
  directory: string,
  cwd = process.cwd(),
  maxReleases = DEFAULT_MAX_RELEASES_PER_RUN
): ReleaseNotesPlan {
  const plan = planReleaseNotes(cwd, maxReleases)
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, "plan.json"),
    JSON.stringify(plan, null, 2) + "\n"
  )
  for (const release of plan.releases) {
    const range = release.base ? `${release.base}..${release.sha}` : release.sha
    // Only our headers start in column zero. Contributor-written bodies are
    // indented so they cannot masquerade as another commit or instructions.
    const commits = execFileSync(
      "git",
      ["log", "--stat=120", "--format=%n=== %h %s%n%n%w(0,4,4)%b", range],
      {
        cwd,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      }
    )
    writeFileSync(join(directory, release.commits), commits)
  }
  return plan
}

if (import.meta.main) {
  const directory = process.argv[2]
  if (!directory)
    throw new Error(
      "Usage: bun scripts/release/plan-release-notes.ts <input-directory>"
    )
  const plan = writeReleaseNotesInput(resolve(directory))
  console.log(`run=${plan.releases.length > 0}`)
  console.log(`version=${plan.version}`)
  console.error(
    `Missing releases with source changes: ${plan.releases.map((release) => release.version).join(", ") || "none"}`
  )
}

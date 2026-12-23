/**
 * Keep exactly one generated release-content PR moving toward the newest tag.
 *
 * The publisher used to defer every run while any generated PR was open. When
 * that PR could not merge (for example an unresolved review thread on a head
 * that main keeps refreshing), every newer release starved behind it
 * (DITTO-2247, DITTO-2115). A generated PR that is older than a newly planned
 * release is now the reuse source for a combined replacement through the
 * newest tag; the replacement retires it once it covers all of its notes.
 */
import { existsSync } from "node:fs"
import { api, eligible, RELEASE_BOT } from "./auto-merge-release-notes.mjs"
import { compareVersions, type ReleaseNotesPlan } from "./plan-release-notes"

const BRANCH = /^release-notes\/(?:backfill-)?v(\d+\.\d+\.\d+)$/
const NOTES = /^src\/components\/WhatsNew\/versions\/(\d+\.\d+\.\d+)\.json$/
const REPOSITORY = "ditto-assistant/ditto-app"

export interface OpenGeneratedPr {
  number: number
  head: { sha: string; ref: string }
  user?: { id?: number }
}

export const prVersion = (pr: { head: { ref: string } }) =>
  BRANCH.exec(pr.head.ref)?.[1] ?? null

/** True when the plan drafts a release newer than everything this PR covers. */
export function isStale(version: string, plan: ReleaseNotesPlan): boolean {
  return (
    compareVersions(version, plan.version) < 0 &&
    plan.releases.some(
      (release) => compareVersions(release.version, version) > 0
    )
  )
}

/**
 * The newest eligible generated PR that the plan has outgrown, or null when an
 * open PR already reaches the newest tag (that PR is still the one to finish).
 */
export function supersedeSource<T extends OpenGeneratedPr>(
  open: T[],
  plan: ReleaseNotesPlan,
  isEligible: (pr: T) => boolean = eligible
): T | null {
  const generated = open
    .filter(isEligible)
    .map((pr) => ({ pr, version: prVersion(pr) }))
    .filter((entry): entry is { pr: T; version: string } =>
      Boolean(entry.version)
    )
    .sort((a, b) => compareVersions(b.version, a.version))
  const newest = generated[0]
  if (!newest || !isStale(newest.version, plan)) return null
  return newest.pr
}

/**
 * An older generated PR may be closed only when the replacement is newer and
 * already contains every notes file the older PR added, so a partial draft can
 * never discard notes. The legacy rule (its own version's notes are present)
 * still applies to PRs whose top version has notes.
 */
export function supersededBy(
  olderVersion: string,
  newVersion: string,
  addedNotes: string[],
  exists: (filename: string) => boolean
): boolean {
  if (compareVersions(olderVersion, newVersion) > 0) return false
  if (exists(`src/components/WhatsNew/versions/${olderVersion}.json`))
    return true
  return (
    compareVersions(olderVersion, newVersion) < 0 &&
    addedNotes.every((filename) => exists(filename))
  )
}

/** Discover the stale generated PR to reuse, from a read-only token. */
export function discoverSupersedeSource(
  plan: ReleaseNotesPlan,
  request = api
): OpenGeneratedPr | null {
  const open = (
    request(`repos/${REPOSITORY}/pulls?state=open&base=main&per_page=100`, {
      paginate: true,
    }) as OpenGeneratedPr[][]
  ).flat()
  return supersedeSource(open, plan)
}

/** Close older generated PRs that `newPr` (checked out at HEAD) fully covers. */
export function closeSuperseded(
  newPr: number,
  newVersion: string,
  {
    request = api,
    exists = existsSync,
  }: { request?: typeof api; exists?: (filename: string) => boolean } = {}
): number[] {
  const closed: number[] = []
  const open = (
    request(`repos/${REPOSITORY}/pulls?state=open&base=main&per_page=100`, {
      paginate: true,
    }) as (OpenGeneratedPr & { state: string })[][]
  ).flat()
  for (const pr of open) {
    const version = prVersion(pr)
    // Only the publisher's own PRs; a person's notes branch is never closed.
    if (!version || pr.number === newPr || pr.user?.id !== RELEASE_BOT) continue
    const files = (
      request(`repos/${REPOSITORY}/pulls/${pr.number}/files?per_page=100`, {
        paginate: true,
      }) as { filename: string; status: string }[][]
    ).flat()
    const added = files
      .filter((file) => file.status === "added" && NOTES.test(file.filename))
      .map((file) => file.filename)
    if (!supersededBy(version, newVersion, added, exists)) {
      console.log(`#${pr.number} v${version}: kept; not fully covered`)
      continue
    }
    // The controller may have merged it meanwhile; only close what is open.
    const live = request(`repos/${REPOSITORY}/pulls/${pr.number}`) as {
      state: string
    }
    if (live.state !== "open") continue
    // Idempotent: a retry after a failed close does not comment twice.
    const marker = `<!-- release-notes-superseded-by:${newPr} -->`
    const comments = (
      request(`repos/${REPOSITORY}/issues/${pr.number}/comments?per_page=100`, {
        paginate: true,
      }) as { body?: string; user?: { id?: number } }[][]
    ).flat()
    if (
      !comments.some(
        (comment) =>
          comment.user?.id === RELEASE_BOT && comment.body?.includes(marker)
      )
    )
      request(`repos/${REPOSITORY}/issues/${pr.number}/comments`, {
        method: "POST",
        body: {
          body: `Superseded by #${newPr}: it regenerates release content through v${newVersion} and includes every notes entry this PR added. Branch history is kept.\n\n${marker}`,
        },
      })
    request(`repos/${REPOSITORY}/pulls/${pr.number}`, {
      method: "PATCH",
      body: { state: "closed" },
    })
    console.log(`#${pr.number} v${version}: closed as superseded by #${newPr}`)
    closed.push(pr.number)
  }
  return closed
}

if (import.meta.main) {
  const [command, number, version] = process.argv.slice(2)
  if (
    command !== "close" ||
    !/^\d+$/.test(number ?? "") ||
    !/^\d+\.\d+\.\d+$/.test(version ?? "")
  )
    throw new Error(
      "Usage: bun scripts/release/supersede-release-notes.ts close <new-pr> <version>"
    )
  if (!process.env.GH_TOKEN) throw new Error("Publisher App token required")
  closeSuperseded(Number(number), version)
}

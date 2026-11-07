/** Trusted checkout only: capture data, never execute a generated PR. */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  api,
  eligible,
  loadSnapshot,
  recoveryScopeProblem,
  scopeProblem,
} from "./auto-merge-release-notes.mjs"
import type { ReleaseNotesPlan } from "./plan-release-notes"
import type { RecoveryCache } from "./reuse-release-translations"
import {
  discoverSupersedeSource,
  isStale,
  prVersion,
} from "./supersede-release-notes"

export interface Recovery {
  number: number
  head: string
  branch: string
}
export function readRecoverySnapshot(number: number) {
  const snapshot = loadSnapshot(number, undefined, { gates: false })
  if (!("notes" in snapshot))
    throw new Error("Recovery PR is no longer eligible")
  return { ...snapshot, notes: snapshot.notes as Record<string, unknown> }
}
/** Live re-read of a discovered candidate; API failures stay fatal. */
export function candidateChanged(
  number: number,
  head: string,
  request = api
): boolean {
  const live = request(`repos/ditto-assistant/ditto-app/pulls/${number}`)
  return !eligible(live) || live.head.sha !== head
}
export function validateRecovery(
  snapshot: ReturnType<typeof loadSnapshot>,
  recovery: Pick<Recovery, "number" | "head">
): Recovery {
  if (
    !eligible(snapshot.pr) ||
    snapshot.pr.number !== recovery.number ||
    snapshot.pr.head.sha !== recovery.head
  )
    throw new Error("Recovery PR changed or is no longer eligible")
  if ("branch" in recovery && recovery.branch !== snapshot.pr.head.ref)
    throw new Error("Recovery branch changed")
  const problem = recoveryScopeProblem(snapshot)
  if (problem) throw new Error(`Unsafe recovery scope: ${problem}`)
  return { ...recovery, branch: snapshot.pr.head.ref }
}

if (import.meta.main) {
  const [planFile, cacheFile, preservedPlan] = process.argv.slice(2)
  const plan = JSON.parse(
    readFileSync(planFile, "utf8")
  ) as ReleaseNotesPlan & { recovery?: Recovery }
  const original = preservedPlan
    ? JSON.parse(readFileSync(preservedPlan, "utf8"))
    : null
  const regenerate = process.env.REGENERATE_PR ?? ""
  // A malformed dispatch is rejected, never silently replaced by discovery.
  if (!original?.recovery && regenerate && !/^\d+$/.test(regenerate))
    throw new Error("Invalid REGENERATE_PR")
  let number = original?.recovery?.number ?? Number(regenerate || 0)
  let head = original?.recovery?.head ?? process.env.REGENERATE_HEAD ?? ""
  let discovered = false
  // Draft time only: an open generated PR older than a newly planned release
  // is superseded through the newest tag instead of starving it. The publish
  // job keeps the draft-time identity from the preserved plan, never rediscovers.
  if (!preservedPlan && !number && !head) {
    const stale = discoverSupersedeSource(plan)
    if (stale) {
      console.error(
        `Superseding #${stale.number} (${stale.head.ref}) through v${plan.version}`
      )
      number = stale.number
      head = stale.head.sha
      discovered = true
    }
  }
  let snapshot: ReturnType<typeof readRecoverySnapshot> | undefined
  let recovery: Recovery | undefined
  if (number || head) {
    if (
      !Number.isSafeInteger(number) ||
      number < 1 ||
      !/^[a-f0-9]{40}$/.test(head)
    )
      throw new Error("Invalid recovery identity")
    try {
      snapshot = readRecoverySnapshot(number)
      recovery = validateRecovery(snapshot, { number, head })
    } catch (error) {
      // A discovered candidate that merged, closed or moved since discovery
      // falls back to normal generation (whose gate sees its new state).
      // Everything else, including any explicit dispatch, stays fatal.
      if (!discovered || !candidateChanged(number, head)) throw error
      console.error(`#${number} changed after discovery; not superseding it`)
    }
  }
  if (!snapshot || !recovery) {
    console.log("recovery=false\nrecovery_pr=0")
  } else {
    const version = prVersion(snapshot.pr)
    if (
      !preservedPlan &&
      snapshot.pr.mergeable === true &&
      !scopeProblem(snapshot) &&
      // A clean PR is only obsolete to regenerate while it is current.
      !(version && isStale(version, plan))
    ) {
      console.log("recovery=false\nrecovery_pr=0\nobsolete=true")
    } else {
      plan.recovery = recovery
      writeFileSync(planFile, JSON.stringify(plan, null, 2) + "\n")
      const cache: RecoveryCache = {
        recovery,
        config: snapshot.translationConfig,
        translations: snapshot.translations,
      }
      writeFileSync(cacheFile, JSON.stringify(cache))
      if (!preservedPlan) {
        for (const release of plan.releases) {
          if (existsSync(release.notes) || !snapshot.notes[release.notes])
            continue
          // Reuse wording only when the planned tagged release is in the old
          // head's history. The agent still must run Faircopy on every draft.
          const comparison = api(
            `repos/ditto-assistant/ditto-app/compare/${release.sha}...${head}`
          )
          if (comparison.behind_by !== 0) continue
          writeFileSync(
            join(process.cwd(), release.notes),
            JSON.stringify(snapshot.notes[release.notes], null, 2) + "\n"
          )
        }
      }
      console.log(`recovery=true\nrecovery_pr=${number}`)
    }
  }
}

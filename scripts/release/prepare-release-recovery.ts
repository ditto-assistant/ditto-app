/** Trusted checkout only: capture data, never execute a generated PR. */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  api,
  eligible,
  fetchReviewThreads,
  isReviewBotOnlyThread,
  loadSnapshot,
  rawContent,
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
import {
  localeKeyAtLine,
  parseBotTranslationSuggestion,
  translationValueProblem,
} from "./translation-quality.mjs"

const NOTES_PATH = /^src\/components\/WhatsNew\/versions\/\d+\.\d+\.\d+\.json$/
const LOCALE_PATH = /^src\/locales\/([A-Za-z0-9-]+)\.json$/

export interface Recovery {
  number: number
  head: string
  branch: string
  mode?: "regenerate" | "supersede"
}

export interface ReviewGuidance {
  unresolvedTotal: number
  unresolvedBot: number
  flaggedNotes: Set<string>
  excludedTranslations: Record<string, string[]>
  excludedLocales: string[]
  suggestedTranslations: Record<string, Record<string, string>>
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
  recovery: Pick<Recovery, "number" | "head" | "mode">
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
  return {
    ...recovery,
    branch: snapshot.pr.head.ref,
    ...(recovery.mode ? { mode: recovery.mode } : {}),
  }
}

/**
 * Inspect unresolved review threads on a recovery/supersede source PR so
 * regeneration never carries forward a review-flagged note or translation.
 * Verified single-key suggestions from ditto-code[bot] that pass deterministic
 * quality checks are adopted; all other flagged locale keys are excluded so
 * solid-translate re-translates them cleanly.
 */
export function extractReviewGuidance(
  number: number,
  head: string,
  config: { sourceLocale: string; targetLocales: string[] },
  sourceCatalog: Record<string, string>,
  request = api
): ReviewGuidance {
  const { threads } = fetchReviewThreads(number, request)
  const unresolved = threads.filter((thread) => !thread.isResolved)
  const flaggedNotes = new Set<string>()
  const excluded = new Map<string, Set<string>>()
  const excludedLocales = new Set<string>()
  const suggested: Record<string, Record<string, string>> = {}
  const targetSet = new Set(config.targetLocales)
  const rawByPath = new Map<string, string>()

  const getRaw = (filePath: string) => {
    const cached = rawByPath.get(filePath)
    if (cached !== undefined) return cached
    // Let read errors propagate so API failures never silently lose exclusions.
    const value = rawContent(head, filePath, request)
    rawByPath.set(filePath, value)
    return value
  }

  let unresolvedBot = 0
  for (const thread of unresolved) {
    const botOnly = isReviewBotOnlyThread(thread)
    if (botOnly) unresolvedBot++
    const path = thread.path ?? ""
    if (NOTES_PATH.test(path)) {
      flaggedNotes.add(path)
      continue
    }
    const localeMatch = LOCALE_PATH.exec(path)
    if (!localeMatch) continue
    const locale = localeMatch[1]
    if (!targetSet.has(locale)) continue
    const raw = getRaw(path)
    const key =
      localeKeyAtLine(raw, thread.line) ??
      localeKeyAtLine(raw, thread.originalLine)
    // Fail safe: if an unresolved thread on a locale catalog cannot be mapped
    // to a specific key (e.g. file-level comment or shifted line), exclude the
    // entire locale from cache reuse so pending keys are freshly re-translated.
    if (!key) {
      excludedLocales.add(locale)
      continue
    }
    const sourceText = sourceCatalog[key]
    if (botOnly && typeof sourceText === "string") {
      const latestBody = thread.comments?.nodes?.at(-1)?.body ?? ""
      const candidate = parseBotTranslationSuggestion(latestBody, key)
      if (
        candidate &&
        translationValueProblem(locale, sourceText, candidate) === null
      ) {
        suggested[locale] ??= {}
        suggested[locale][key] = candidate
        continue
      }
    }
    let set = excluded.get(locale)
    if (!set) {
      set = new Set()
      excluded.set(locale, set)
    }
    set.add(key)
  }

  const excludedTranslations: Record<string, string[]> = {}
  for (const [locale, keys] of excluded)
    excludedTranslations[locale] = [...keys]
  return {
    unresolvedTotal: unresolved.length,
    unresolvedBot,
    flaggedNotes,
    excludedTranslations,
    excludedLocales: [...excludedLocales],
    suggestedTranslations: suggested,
  }
}

/**
 * Check whether `ancestorSha` is an ancestor of `headSha` using local git
 * (avoiding GitHub's `/compare/` endpoint which returns HTTP 500 on large
 * multi-locale diffs under server load). Falls back to API if local fetch fails.
 */
function fetchHeadLocally(head: string, cwd = process.cwd()): boolean {
  try {
    execFileSync("git", ["cat-file", "-e", `${head}^{commit}`], {
      cwd,
      stdio: "ignore",
    })
    return true
  } catch {
    try {
      execFileSync("git", ["fetch", "--no-tags", "--quiet", "origin", head], {
        cwd,
        stdio: "ignore",
        timeout: 60_000,
      })
      return true
    } catch {
      return false
    }
  }
}

function isAncestorOfHead(
  releaseSha: string,
  head: string,
  hasLocalHead: boolean,
  cwd = process.cwd()
): boolean {
  if (hasLocalHead) {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", releaseSha, head], {
        cwd,
        stdio: "ignore",
      })
      return true
    } catch {
      return false
    }
  }
  const comparison = api(
    `repos/ditto-assistant/ditto-app/compare/${releaseSha}...${head}`
  )
  return comparison.behind_by === 0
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
  let mode: "regenerate" | "supersede" =
    original?.recovery?.mode ?? (regenerate ? "regenerate" : "supersede")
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
      mode = "supersede"
      discovered = true
    }
  }
  let snapshot: ReturnType<typeof readRecoverySnapshot> | undefined
  let recovery: Recovery | undefined
  let guidance: ReviewGuidance | undefined
  if (number || head) {
    if (
      !Number.isSafeInteger(number) ||
      number < 1 ||
      !/^[a-f0-9]{40}$/.test(head)
    )
      throw new Error("Invalid recovery identity")
    try {
      snapshot = readRecoverySnapshot(number)
      recovery = validateRecovery(snapshot, { number, head, mode })
      const translations = snapshot.translations as Record<string, unknown>
      const sourceCatalog =
        (translations[
          `src/locales/${snapshot.translationConfig.sourceLocale}.json`
        ] as Record<string, string> | undefined) ?? {}
      guidance = extractReviewGuidance(
        number,
        head,
        snapshot.translationConfig,
        sourceCatalog
      )
    } catch (error) {
      // A supersede source is only a cache seed while drafting a newer version:
      // if it merged, closed, moved, or its review guidance cannot be read, fall
      // back to clean generation from main instead of crashing draft/publish.
      // Explicit in-place regeneration stays fail-closed.
      if (discovered || mode === "supersede") {
        snapshot = undefined
        recovery = undefined
        guidance = undefined
        console.error(
          `#${number} could not be reused for supersession (${error instanceof Error ? error.message : String(error)}); continuing cleanly from main`
        )
      } else {
        throw error
      }
    }
  }
  if (!snapshot || !recovery || !guidance) {
    console.log("recovery=false\nrecovery_pr=0")
  } else {
    const version = prVersion(snapshot.pr)
    const hasUnresolvedReviewFeedback = guidance.unresolvedTotal > 0
    if (
      !preservedPlan &&
      snapshot.pr.mergeable === true &&
      !scopeProblem(snapshot) &&
      !hasUnresolvedReviewFeedback &&
      // A clean PR is only obsolete to regenerate while it is current and has
      // no unresolved review threads waiting on repair.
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
        excludedTranslations: guidance.excludedTranslations,
        excludedLocales: guidance.excludedLocales,
        suggestedTranslations: guidance.suggestedTranslations,
      }
      writeFileSync(cacheFile, JSON.stringify(cache))
      if (
        guidance.flaggedNotes.size ||
        guidance.excludedLocales.length ||
        Object.keys(guidance.excludedTranslations).length ||
        Object.keys(guidance.suggestedTranslations).length
      ) {
        console.error(
          `Review guidance from #${number}: flaggedNotes=${guidance.flaggedNotes.size}, excludedLocales=${guidance.excludedLocales.join(",") || "none"}, excludedKeys=${Object.keys(guidance.excludedTranslations).join(",") || "none"}, suggestedLocales=${Object.keys(guidance.suggestedTranslations).join(",") || "none"}`
        )
      }
      if (!preservedPlan) {
        const hasLocalHead = fetchHeadLocally(head)
        for (const release of plan.releases) {
          if (
            existsSync(release.notes) ||
            !snapshot.notes[release.notes] ||
            guidance.flaggedNotes.has(release.notes)
          )
            continue
          // Reuse wording only when the planned tagged release is in the old
          // head's history and no unresolved review thread flagged this entry.
          if (!isAncestorOfHead(release.sha, head, hasLocalHead)) continue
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

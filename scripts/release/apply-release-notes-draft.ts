#!/usr/bin/env bun
/** Overlay only new notes authorized by a plan from the trusted checkout. */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { compareVersions, type ReleaseNotesPlan } from "./plan-release-notes"
import { setPackageVersion } from "./set-package-version"

/** Bound publication to immutable, still-current ranges the agent actually saw. */
export function reconcileReleasePlans(
  plan: ReleaseNotesPlan,
  draftedPlan: ReleaseNotesPlan
): ReleaseNotesPlan {
  const semver = /^\d+\.\d+\.\d+$/
  if (
    !semver.test(plan.version) ||
    !semver.test(draftedPlan.version) ||
    draftedPlan.releases.some(
      (entry) =>
        !semver.test(entry.version) ||
        compareVersions(entry.version, draftedPlan.version) > 0
    )
  )
    throw new Error("Invalid drafted release plan")
  if (compareVersions(draftedPlan.version, plan.version) > 0)
    throw new Error("The drafted release is newer than the current release")
  if (draftedPlan.version !== plan.version) {
    // In-place PR regeneration has additional identity and branch-lease rules.
    // Auto-discovered supersession opens a new PR (never mutates the old one),
    // so it safely follows normal catch-up reconciliation if a newer tag lands.
    const isInPlaceRecovery = (value: ReleaseNotesPlan) => {
      if (!("recovery" in value)) return false
      const recovery = (value as { recovery?: { mode?: string } | null })
        .recovery
      return Boolean(recovery && recovery.mode !== "supersede")
    }
    if (isInPlaceRecovery(plan) || isInPlaceRecovery(draftedPlan))
      throw new Error(
        "The release advanced during recovery; a fresh run is required"
      )
    // Require the drafted tip itself in both plans so its tag and range are
    // checked below, even if older drafts are the only files produced.
    if (
      !plan.releases.some((entry) => entry.version === draftedPlan.version) ||
      !draftedPlan.releases.some(
        (entry) => entry.version === draftedPlan.version
      )
    )
      throw new Error("The drafted release is no longer an eligible target")
  }
  const releases = plan.releases.filter(
    (entry) => compareVersions(entry.version, draftedPlan.version) <= 0
  )
  for (const release of releases) {
    const original = draftedPlan.releases.find(
      (entry) => entry.version === release.version
    )
    if (
      !original ||
      original.sha !== release.sha ||
      original.base !== release.base
    )
      throw new Error(
        `The release range changed for ${release.version}; a fresh run is required`
      )
  }
  return { ...plan, version: draftedPlan.version, releases }
}

export function applyReleaseNotesDraft(
  plan: ReleaseNotesPlan,
  draftedPlan: ReleaseNotesPlan,
  draft: string,
  cwd = process.cwd()
): string[] {
  // This plan was uploaded as an immutable artifact before the agent ran.
  // Nothing in the agent-writable output, including package.json, attests
  // which release or tag ranges it was actually asked to summarize.
  plan = reconcileReleasePlans(plan, draftedPlan)
  const applied: string[] = []
  for (const release of plan.releases) {
    // upload-artifact strips the directory prefix before the first wildcard
    // in versions/*.json, so the downloaded artifact contains flat filenames.
    const source = join(draft, `${release.version}.json`)
    const destination = join(cwd, release.notes)
    if (existsSync(source) && !existsSync(destination)) {
      copyFileSync(source, destination)
      applied.push(release.notes)
    }
  }
  if (applied.length > 0) {
    const packageFile = join(cwd, "package.json")
    const before = readFileSync(packageFile, "utf8")
    if (compareVersions(JSON.parse(before).version, plan.version) < 0) {
      // Never copy an agent-writable package.json into the publish checkout.
      writeFileSync(packageFile, setPackageVersion(before, plan.version))
    }
  }
  return applied
}

if (import.meta.main) {
  const [planFile, draftedPlanFile, draft, effectivePlanFile] =
    process.argv.slice(2)
  if (!planFile || !draftedPlanFile || !draft || !effectivePlanFile)
    throw new Error(
      "Usage: bun scripts/release/apply-release-notes-draft.ts <plan.json> <draft-plan.json> <draft-directory> <effective-plan.json>"
    )
  const plan: ReleaseNotesPlan = JSON.parse(readFileSync(planFile, "utf8"))
  const draftedPlan: ReleaseNotesPlan = JSON.parse(
    readFileSync(draftedPlanFile, "utf8")
  )
  const effective = reconcileReleasePlans(plan, draftedPlan)
  const applied = applyReleaseNotesDraft(plan, draftedPlan, draft)
  writeFileSync(effectivePlanFile, JSON.stringify(effective, null, 2) + "\n")
  console.error(`Applied release notes: ${applied.join(", ") || "none"}`)
  console.log(`version=${effective.version}`)
}

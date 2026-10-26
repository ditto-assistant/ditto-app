#!/usr/bin/env bun
/** Overlay only new notes authorized by a plan from the trusted checkout. */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { compareVersions, type ReleaseNotesPlan } from "./plan-release-notes"
import { setPackageVersion } from "./set-package-version"

export function applyReleaseNotesDraft(
  plan: ReleaseNotesPlan,
  draftedPlan: ReleaseNotesPlan,
  draft: string,
  cwd = process.cwd()
): string[] {
  // This plan was uploaded as an immutable artifact before the agent ran.
  // Nothing in the agent-writable output, including package.json, attests
  // which release or tag ranges it was actually asked to summarize.
  if (draftedPlan.version !== plan.version) {
    throw new Error(
      "The release advanced while drafting; a fresh run is required"
    )
  }
  for (const release of plan.releases) {
    const original = draftedPlan.releases.find(
      (entry) => entry.version === release.version
    )
    if (
      !original ||
      original.sha !== release.sha ||
      original.base !== release.base
    ) {
      throw new Error(
        `The release range changed for ${release.version}; a fresh run is required`
      )
    }
  }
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
  const [planFile, draftedPlanFile, draft] = process.argv.slice(2)
  if (!planFile || !draftedPlanFile || !draft)
    throw new Error(
      "Usage: bun scripts/release/apply-release-notes-draft.ts <plan.json> <draft-plan.json> <draft-directory>"
    )
  const plan: ReleaseNotesPlan = JSON.parse(readFileSync(planFile, "utf8"))
  const draftedPlan: ReleaseNotesPlan = JSON.parse(
    readFileSync(draftedPlanFile, "utf8")
  )
  console.log(
    `Applied release notes: ${applyReleaseNotesDraft(plan, draftedPlan, draft).join(", ") || "none"}`
  )
}

#!/usr/bin/env bun
/** Overlay only new notes authorized by a plan from the trusted checkout. */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { compareVersions, type ReleaseNotesPlan } from "./plan-release-notes"
import { setPackageVersion } from "./set-package-version"

export function applyReleaseNotesDraft(
  plan: ReleaseNotesPlan,
  draft: string,
  cwd = process.cwd()
): string[] {
  const draftedVersion = JSON.parse(
    readFileSync(join(draft, "package.json"), "utf8")
  ).version
  if (draftedVersion !== plan.version) {
    throw new Error(
      "The release advanced while drafting; a fresh run is required"
    )
  }
  const applied: string[] = []
  for (const release of plan.releases) {
    const source = join(draft, release.notes)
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
  const [planFile, draft] = process.argv.slice(2)
  if (!planFile || !draft)
    throw new Error(
      "Usage: bun scripts/release/apply-release-notes-draft.ts <plan.json> <draft-directory>"
    )
  const plan: ReleaseNotesPlan = JSON.parse(readFileSync(planFile, "utf8"))
  console.log(
    `Applied release notes: ${applyReleaseNotesDraft(plan, draft).join(", ") || "none"}`
  )
}

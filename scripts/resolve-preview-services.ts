import { appendFileSync, writeFileSync } from "node:fs"
import {
  artifactFromChecks,
  type BuildCheck,
  loadBuildChecks,
  parseServiceSelection,
  type ServiceArtifact,
} from "./preview-services"

const token = process.env.PREVIEW_SERVICES_GITHUB_TOKEN
const destination = process.env.PREVIEW_SERVICES_FILE
if (!token || !destination)
  throw new Error(
    "Cross-repository preview read token and output file are required"
  )
/**
 * Backroom-only previews name their single source explicitly (the Backroom
 * PR's head SHA) instead of through an app PR title, and must not pull in the
 * console default: `{"backroom":"<sha>"}`.
 */
function explicitSelection(raw: string): Record<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error("PREVIEW_SERVICE_SELECTION must be a JSON object")
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length === 0
  )
    throw new Error("PREVIEW_SERVICE_SELECTION must name at least one service")
  const selected: Record<string, string> = {}
  for (const [name, ref] of Object.entries(parsed as Record<string, unknown>)) {
    if (!["console", "landing", "backroom"].includes(name))
      throw new Error(`Unknown preview service ${name}`)
    if (
      typeof ref !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(ref) ||
      ref.includes("..")
    )
      throw new Error(`Invalid ${name} ref`)
    selected[name] = ref
  }
  return selected
}

const selected: Record<string, string> = process.env.PREVIEW_SERVICE_SELECTION
  ? explicitSelection(process.env.PREVIEW_SERVICE_SELECTION)
  : parseServiceSelection(process.env.PR_TITLE ?? "")
const services: Record<string, ServiceArtifact> = {}
const sources: string[] = []
async function github<T>(path: string): Promise<T> {
  const response = await fetch(
    `https://api.github.com/repos/ditto-assistant/${path}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    }
  )
  if (!response.ok)
    throw new Error(
      `Preview source lookup failed (${response.status}) for ${path}; verify the GitHub App installation has contents/checks read access`
    )
  return response.json() as Promise<T>
}
for (const [key, ref] of Object.entries(selected)) {
  const repo = key === "landing" ? "landing-astro" : key
  const commit = await github<{ sha: string }>(
    `${repo}/commits/${encodeURIComponent(ref)}`
  )
  const checks = await loadBuildChecks((page) =>
    github<{ check_runs: BuildCheck[] }>(
      `${repo}/commits/${commit.sha}/check-runs?per_page=100&filter=latest&page=${page}`
    )
  )
  const targets =
    key === "console"
      ? (["platform", "admin"] as const)
      : [key as "landing" | "backroom"]
  for (const service of targets)
    services[service] = artifactFromChecks(service, commit.sha, checks)
  // A branch moving while sources are inspected could mean its Firebase channel
  // no longer serves this revision. Fail and rerun with a stable published head.
  const current = await github<{ sha: string }>(
    `${repo}/commits/${encodeURIComponent(ref)}`
  )
  if (current.sha !== commit.sha)
    throw new Error(
      `${repo}:${ref} moved while resolving preview builds; rerun`
    )
  sources.push(`- ${repo}: ${ref} at ${commit.sha}`)
}
writeFileSync(destination, JSON.stringify(services, null, 2) + "\n", {
  mode: 0o600,
})
const summary = [
  "### Unified preview sources",
  ...sources,
  ...["landing", "backroom"]
    .filter((name) => !services[name])
    .map(
      (name) =>
        `- ${name}: unlinked (${process.env.PREVIEW_SERVICE_SELECTION ? "not requested" : "no title marker"})`
    ),
  "Firebase preview channels can be updated; these are the successful deployment revisions verified at link time.",
].join("\n")
console.log(summary)
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")

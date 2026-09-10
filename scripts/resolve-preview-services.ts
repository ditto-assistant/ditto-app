import { appendFileSync, writeFileSync } from "node:fs"
import {
  artifactFromChecks,
  type BuildCheck,
  parseServiceSelection,
  type ServiceArtifact,
} from "./preview-services"

const token = process.env.PREVIEW_SERVICES_GITHUB_TOKEN
const destination = process.env.PREVIEW_SERVICES_FILE
if (!token || !destination)
  throw new Error(
    "Cross-repository preview read token and output file are required"
  )
const selected = parseServiceSelection(process.env.PR_TITLE ?? "")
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
  const checks = await github<{ check_runs: BuildCheck[] }>(
    `${repo}/commits/${commit.sha}/check-runs?per_page=100&filter=latest`
  )
  const targets =
    key === "console"
      ? (["platform", "admin"] as const)
      : [key as "landing" | "backroom"]
  for (const service of targets)
    services[service] = artifactFromChecks(
      service,
      commit.sha,
      checks.check_runs
    )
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
    .map((name) => `- ${name}: unlinked (no title marker)`),
  "Firebase preview channels can be updated; these are the successful deployment revisions verified at link time.",
].join("\n")
console.log(summary)
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")

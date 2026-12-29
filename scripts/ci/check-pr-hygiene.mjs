#!/usr/bin/env node
/**
 * Dependency-free public PR hygiene check (plain Node in CI).
 *
 * Emits GitHub Actions warnings (exit 0) when PR title or body text includes
 * temporary preview hostnames/URLs (including Firebase *.web.app preview
 * channels) or preview test account addresses/credentials. Never echoes
 * matched credentials verbatim in logs or summaries.
 */
import { appendFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

const RULES = [
  {
    id: "preview-domain",
    label: "temporary preview address",
    pattern:
      /\b(?:(?:pr|be|br)-\d+-(?:app|api|share|admin|platform|landing|backroom)|staging-(?:app|api(?:-\d+)?))\.heyditto\.ai\b/gi,
  },
  {
    id: "firebase-preview-url",
    label: "Firebase preview channel address",
    pattern: /\b(?:[a-z0-9-]+--[a-z0-9-]+|ditto-app-dev)\.web\.app\b/gi,
  },
  {
    id: "preview-worker-url",
    label: "preview worker address",
    pattern:
      /\b[a-f0-9]{8}-(?:console-platform|console-admin|backroom)\.omni-aura\.workers\.dev\b/gi,
  },
  {
    id: "preview-test-account",
    label: "preview test account address",
    pattern: /\b[a-z0-9][a-z0-9._-]*@preview-test\.heyditto\.ai\b/gi,
  },
  {
    id: "preview-password",
    label: "preview test credential",
    pattern: /\bPv-[A-Za-z0-9_-]{16,}\b/g,
  },
]

/**
 * Scan PR text fields for preview URLs or test account details.
 * Returns deduplicated finding categories per field without echoing raw values.
 */
export function scanPrHygiene({ title = "", body = "" } = {}) {
  const findings = []
  for (const [field, text] of [
    ["title", title ?? ""],
    ["body", body ?? ""],
  ]) {
    if (!text) continue
    for (const rule of RULES) {
      const matches = text.match(rule.pattern)
      if (matches && matches.length > 0) {
        findings.push({
          field,
          id: rule.id,
          label: rule.label,
          count: matches.length,
        })
      }
    }
  }
  return findings
}

export function formatHygieneWarning(findings) {
  if (!findings.length) return ""
  const parts = findings.map(
    (f) =>
      `${f.label} in PR ${f.field} (${f.count} match${f.count === 1 ? "" : "es"})`
  )
  return (
    "PR text appears to include temporary preview addresses or test account details (" +
    parts.join("; ") +
    "). Keep preview URLs and test credentials out of public pull requests."
  )
}

function main() {
  const findings = scanPrHygiene({
    title: process.env.PR_TITLE ?? "",
    body: process.env.PR_BODY ?? "",
  })
  if (findings.length === 0) {
    console.log(
      "PR hygiene check passed: no preview addresses or test accounts found."
    )
    return
  }
  const warning = formatHygieneWarning(findings)
  console.log(`::warning title=PR Hygiene::${warning}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### PR Hygiene Warning\n\n${warning}\n`
    )
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
}

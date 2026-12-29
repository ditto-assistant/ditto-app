import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { formatHygieneWarning, scanPrHygiene } from "./check-pr-hygiene.mjs"

test("passes normal PR titles, backend pinning markers, and roster override blocks", () => {
  const findings = scanPrHygiene({
    title: "[backend:main] feat(chat): improve keyboard focus [DITTO-123]",
    body: [
      "## Summary",
      "Updates focus handling on https://app.heyditto.ai and https://api.heyditto.ai.",
      '<!-- preview-accounts {"accounts":[{"handle":"qa","planTier":"hero"}]} -->',
      "Also tested with [backend:preview/pr-42] in mind.",
    ].join("\n"),
  })
  assert.deepEqual(findings, [])
  assert.equal(formatHygieneWarning(findings), "")
})

test("flags preview heyditto.ai hosts, Firebase .web.app preview channels, and worker preview URLs", () => {
  const findings = scanPrHygiene({
    title: "fix: check https://pr-1234-app.heyditto.ai",
    body: [
      "Tested against https://ditto-app-dev--pr-1234-abcd1234.web.app and https://pr-1234-api.heyditto.ai",
      "Staging fallback: https://staging-app.heyditto.ai/login?apiBase=https://be-99-api.heyditto.ai",
      "Worker: https://deadbeef-console-admin.omni-aura.workers.dev",
    ].join("\n"),
  })
  const ids = findings.map((f) => `${f.field}:${f.id}`)
  assert.ok(ids.includes("title:preview-domain"))
  assert.ok(ids.includes("body:preview-domain"))
  assert.ok(ids.includes("body:firebase-preview-url"))
  assert.ok(ids.includes("body:preview-worker-url"))
})

test("flags preview test account emails and derived passwords without echoing them", () => {
  const secretLike = "Pv-AbCdEf0123456789_-ab"
  const email = "pr999-hero@preview-test.heyditto.ai"
  const findings = scanPrHygiene({
    title: "fix(auth): login flow",
    body: `Signed in as ${email} with ${secretLike}`,
  })
  assert.deepEqual(
    findings.map((f) => f.id),
    ["preview-test-account", "preview-password"]
  )
  const warning = formatHygieneWarning(findings)
  assert.match(warning, /preview test account address/)
  assert.match(warning, /preview test credential/)
  assert.ok(!warning.includes(secretLike))
  assert.ok(!warning.includes(email))
})

test("CLI emits a neutral warning and exits 0 without echoing credentials", () => {
  const dir = mkdtempSync(join(tmpdir(), "pr-hygiene-"))
  const summary = join(dir, "summary.md")
  const secretLike = "Pv-SecretValue1234567890"
  try {
    const result = spawnSync("node", ["scripts/ci/check-pr-hygiene.mjs"], {
      cwd: new URL("../..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        PR_TITLE: "feat: demo",
        PR_BODY: `Preview: https://ditto-app-dev--pr-7-xyz.web.app pw ${secretLike}`,
        GITHUB_STEP_SUMMARY: summary,
      },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^::warning title=PR Hygiene::/)
    assert.ok(!result.stdout.includes(secretLike))
    assert.ok(!result.stdout.includes("ditto-app-dev--pr-7-xyz.web.app"))
    const written = readFileSync(summary, "utf8")
    assert.match(written, /PR Hygiene Warning/)
    assert.ok(!written.includes(secretLike))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("PR Hygiene workflow uses pull_request and checks out default_branch", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/pr-hygiene.yml", import.meta.url),
    "utf8"
  )
  assert.doesNotMatch(workflow, /^\s*pull_request_target:/m)
  assert.match(workflow, /^\s*pull_request:/m)
  assert.match(
    workflow,
    /ref:\s*\$\{\{\s*github\.event\.repository\.default_branch\s*\}\}/
  )
})

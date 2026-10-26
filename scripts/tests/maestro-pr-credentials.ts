#!/usr/bin/env bun
/**
 * Resolve Maestro login credentials from a PR's preview test-accounts comment.
 *
 *   bun scripts/tests/maestro-pr-credentials.ts <pr-number|pr-url> [--handle hero]
 *
 * Prints shell assignments for APP_URL, DITTO_TEST_EMAIL and DITTO_TEST_PASSWORD,
 * read from the sticky `<!-- preview-test-accounts -->` comment the preview
 * workflow posts. maestro-runner.sh evals the output with `--pr`. Uses the
 * caller's `gh` login; nothing is written to disk.
 */
import { spawnSync } from "node:child_process"
import { COMMENT_MARKER } from "../preview-test-accounts"

export const DEFAULT_REPO = "ditto-assistant/ditto-app"
export const DEFAULT_HANDLE = "hero"

export interface PrRef {
  repo: string
  pr: number
}

export interface PreviewCredentials {
  appURL: string
  email: string
  password: string
}

export function parsePrRef(input: string): PrRef {
  const trimmed = input.trim()
  if (/^#?\d+$/.test(trimmed)) {
    return { repo: DEFAULT_REPO, pr: Number(trimmed.replace("#", "")) }
  }
  const match = trimmed.match(
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/
  )
  if (!match) {
    throw new Error(
      `Expected a PR number or https://github.com/<owner>/<repo>/pull/<n>, got: ${input}`
    )
  }
  return { repo: match[1], pr: Number(match[2]) }
}

interface StateOutcome {
  handle?: unknown
  email?: unknown
  status?: unknown
}

export function parseCredentials(
  body: string,
  handle: string
): PreviewCredentials {
  if (!body.startsWith(COMMENT_MARKER)) {
    throw new Error("Not a preview test-accounts comment")
  }
  const password = body.match(/\n```\n([^\n`]+)\n```\n/)?.[1]?.trim()
  if (!password) throw new Error("Comment has no password block")

  const loginURL = body.match(
    /^Sign in at (https:\/\/\S+) with any email/m
  )?.[1]
  if (!loginURL) {
    throw new Error(
      "Comment has no preview login URL (the frontend preview may not be deployed yet)"
    )
  }
  const appURL = loginURL.replace(/\/login(?=$|[?#])/, "")

  const stateJSON = body.match(
    /<!-- preview-test-accounts-state (\{.*\}) -->/
  )?.[1]
  const outcomes: StateOutcome[] = stateJSON
    ? ((JSON.parse(stateJSON) as { outcomes?: StateOutcome[] }).outcomes ?? [])
    : []
  const ready = outcomes.filter(
    (o) => o.status === "ready" && typeof o.email === "string"
  )
  const account = ready.find((o) => o.handle === handle)
  if (!account) {
    const available = ready.map((o) => String(o.handle)).join(", ") || "none"
    throw new Error(
      `No ready account with handle "${handle}" (ready: ${available})`
    )
  }
  return { appURL, email: account.email as string, password }
}

export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'"
}

function fetchStickyComment({ repo, pr }: PrRef): string {
  const result = spawnSync(
    "gh",
    [
      "api",
      "--paginate",
      `repos/${repo}/issues/${pr}/comments?per_page=100`,
      "--jq",
      `[.[] | select(.body | startswith(${JSON.stringify(COMMENT_MARKER)})) | .body] | last // empty`,
    ],
    { encoding: "utf8" }
  )
  if (result.status !== 0) {
    throw new Error(`gh api failed: ${result.stderr.trim() || "unknown error"}`)
  }
  // --paginate runs --jq per page; the sticky comment is edited in place, so the
  // last non-empty page result is the current one.
  const bodies = result.stdout
    .split(/\n(?=<!-- preview-test-accounts -->)/)
    .map((b) => b.trim())
    .filter(Boolean)
  const body = bodies.at(-1)
  if (!body) {
    throw new Error(
      `No preview test-accounts comment on ${repo}#${pr}. Wait for the "Mint preview test accounts" step.`
    )
  }
  return body
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const handleIdx = args.indexOf("--handle")
  const handle = handleIdx >= 0 ? args[handleIdx + 1] : DEFAULT_HANDLE
  const target = args.find(
    (a, i) => !a.startsWith("--") && args[i - 1] !== "--handle"
  )
  try {
    if (!target || !handle) {
      throw new Error(
        "Usage: maestro-pr-credentials.ts <pr-number|pr-url> [--handle hero]"
      )
    }
    const creds = parseCredentials(
      fetchStickyComment(parsePrRef(target)),
      handle
    )
    console.log(`APP_URL=${shellQuote(creds.appURL)}`)
    console.log(`DITTO_TEST_EMAIL=${shellQuote(creds.email)}`)
    console.log(`DITTO_TEST_PASSWORD=${shellQuote(creds.password)}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

#!/usr/bin/env bun
/**
 * Resolve Maestro login credentials from a PR's preview test-accounts comment.
 *
 *   DITTO_TEST_PASSWORD=<from Backroom> \
 *     bun scripts/tests/maestro-pr-credentials.ts <pr-number|pr-url> [--handle hero]
 *
 * Prints shell assignments for APP_URL, DITTO_TEST_EMAIL and DITTO_TEST_PASSWORD.
 * The URL and the handle's email come from the sticky
 * `<!-- preview-test-accounts -->` comment the preview workflow posts. The
 * repository is public, so the comment carries no password: staff read it in
 * Backroom → Preview logins or with the Backroom MCP tool `get_preview_login`
 * and pass it in DITTO_TEST_PASSWORD. maestro-runner.sh evals the output with
 * `--pr`. Uses the caller's `gh` login; nothing is written to disk.
 */
import { spawnSync } from "node:child_process"
import {
  backroomPreviewLoginsLink,
  COMMENT_MARKER,
  isAppPreviewScope,
  previewTestEmail,
} from "../preview-test-accounts"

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
  handle: string,
  suppliedPassword?: string
): PreviewCredentials {
  if (!body.startsWith(COMMENT_MARKER)) {
    throw new Error("Not a preview test-accounts comment")
  }
  // Comments posted before the repository went public still carry the
  // password in a fenced block; newer ones never do.
  const password =
    suppliedPassword?.trim() ||
    body.match(/\n```\n([^\n`]+)\n```\n/)?.[1]?.trim()
  if (!password) {
    // The state block records the real scope (pr<N>, be<N>, br<N>); a be/br
    // comment sits on another repository's PR with a different number.
    const state = body.match(/<!-- preview-test-accounts-state (\{.*\}) -->/)
    let scope = "pr<N>"
    try {
      const parsed = state
        ? (JSON.parse(state[1]) as { scope?: unknown; pr?: unknown })
        : {}
      if (typeof parsed.scope === "string") scope = parsed.scope
      else if (typeof parsed.pr === "number") scope = "pr" + parsed.pr
    } catch {
      // Fall through to the placeholder; the error still names Backroom.
    }
    throw new Error(
      "The preview comment carries no password (ditto-app is public). " +
        "Get it from " +
        backroomPreviewLoginsLink(scope) +
        " or the Backroom MCP tool get_preview_login, then set DITTO_TEST_PASSWORD."
    )
  }

  const stateJSON = body.match(
    /<!-- preview-test-accounts-state (\{.*\}) -->/
  )?.[1]
  const parsedState = stateJSON
    ? (JSON.parse(stateJSON) as {
        pr?: unknown
        scope?: unknown
        outcomes?: StateOutcome[]
      })
    : {}
  const scope =
    typeof parsedState.scope === "string"
      ? parsedState.scope
      : typeof parsedState.pr === "number"
        ? "pr" + parsedState.pr
        : ""

  const loginURL = body.match(
    /^Sign in at (https:\/\/\S+) with any email/m
  )?.[1]
  const appURL = loginURL
    ? loginURL.replace(/\/login(?=$|[?#])/, "")
    : isAppPreviewScope(scope)
      ? `https://pr-${scope.slice(2)}-app.heyditto.ai`
      : null
  if (!appURL) {
    throw new Error(
      "Comment has no preview login URL (the frontend preview may not be deployed yet)"
    )
  }

  const outcomes: StateOutcome[] = parsedState.outcomes ?? []
  const ready = outcomes.filter(
    (o) =>
      o.status === "ready" &&
      typeof o.handle === "string" &&
      (typeof o.email === "string" || scope !== "")
  )
  const account = ready.find((o) => o.handle === handle)
  if (!account) {
    const available = ready.map((o) => String(o.handle)).join(", ") || "none"
    throw new Error(
      `No ready account with handle "${handle}" (ready: ${available})`
    )
  }
  const email =
    typeof account.email === "string"
      ? account.email
      : previewTestEmail(scope, account.handle as string)
  return { appURL, email, password }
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
      handle,
      process.env.DITTO_TEST_PASSWORD
    )
    console.log(`APP_URL=${shellQuote(creds.appURL)}`)
    console.log(`DITTO_TEST_EMAIL=${shellQuote(creds.email)}`)
    console.log(`DITTO_TEST_PASSWORD=${shellQuote(creds.password)}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

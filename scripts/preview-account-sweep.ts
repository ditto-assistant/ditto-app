/**
 * Delete preview QA logins that outlived their preview (DITTO-1051).
 *
 *   bun scripts/preview-account-sweep.ts                 # dry run: report only
 *   bun scripts/preview-account-sweep.ts --apply         # delete what it reports
 *   bun scripts/preview-account-sweep.ts --scope pr123   # one scope only
 *
 * Selects `<scope>-<handle>@preview-test.heyditto.ai` logins whose PR
 * (pr<N> ditto-app, be<N> backend, br<N> Backroom) GitHub reports as CLOSED or
 * MERGED right now, and `local-*` logins older than --local-max-age-days
 * (default 30). OPEN and unreadable PRs are spared; nothing off the reserved
 * domain is ever selected. The rules live in preview-account-sweep-core.ts.
 *
 * Env:
 *   FIREBASE_ADMIN_ACCESS_TOKEN | FIREBASE_SERVICE_ACCOUNT | local gcloud login
 *   FIREBASE_PROJECT_ID           default ditto-app-dev
 *   PREVIEW_SWEEP_GITHUB_TOKEN    Pull requests: read on ditto-app, backend and
 *                                 backroom; falls back to GITHUB_TOKEN, then to
 *                                 `gh auth token`. A repository the token cannot
 *                                 read leaves its scopes UNKNOWN, i.e. spared.
 */
import { appendFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import {
  deleteFirebaseUsers,
  firebaseAdminFromEnv,
  listFirebaseUsers,
} from "./firebase-auth-users"
import {
  LOCAL_MAX_AGE_DAYS,
  planSweep,
  type PRState,
  pullRequestState,
  scopePR,
  scopesToResolve,
  type SweepPlan,
} from "./preview-account-sweep-core"

const DEFAULT_MAX_DELETE = 300
const LOOKUP_CONCURRENCY = 8

interface Args {
  apply: boolean
  scope?: string
  localMaxAgeDays: number
  maxDelete: number
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    apply: false,
    localMaxAgeDays: LOCAL_MAX_AGE_DAYS,
    maxDelete: DEFAULT_MAX_DELETE,
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined) throw new Error(flag + " needs a value")
      return next
    }
    if (flag === "--apply") args.apply = true
    else if (flag === "--dry-run") args.apply = false
    else if (flag === "--scope") args.scope = value()
    else if (flag === "--local-max-age-days")
      args.localMaxAgeDays = Number(value())
    else if (flag === "--max-delete") args.maxDelete = Number(value())
    else throw new Error("unknown argument " + flag)
  }
  if (args.scope !== undefined && !scopePR(args.scope))
    throw new Error("--scope must be pr<N>, be<N> or br<N>")
  if (!Number.isFinite(args.localMaxAgeDays) || args.localMaxAgeDays < 1)
    throw new Error("--local-max-age-days must be at least 1")
  if (!Number.isSafeInteger(args.maxDelete) || args.maxDelete < 0)
    throw new Error("--max-delete must be a non-negative integer")
  return args
}

function githubToken(): string | undefined {
  const token =
    process.env.PREVIEW_SWEEP_GITHUB_TOKEN || process.env.GITHUB_TOKEN
  if (token) return token
  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
  } catch {
    return undefined
  }
}

/** Live PR state per scope. Any failure is UNKNOWN, which the plan spares. */
async function resolveStates(
  scopes: string[],
  token: string | undefined
): Promise<{ states: Map<string, PRState>; failures: Map<string, string[]> }> {
  const states = new Map<string, PRState>()
  // repo -> "<scope>: <reason>" for every lookup that failed.
  const failures = new Map<string, string[]>()
  const fail = (repo: string, scope: string, reason: string) =>
    failures.set(repo, [...(failures.get(repo) ?? []), scope + ": " + reason])
  const queue = [...scopes]
  const worker = async () => {
    for (let scope = queue.shift(); scope; scope = queue.shift()) {
      const target = scopePR(scope)!
      let state: PRState = "UNKNOWN"
      try {
        const response = await fetch(
          `https://api.github.com/repos/${target.repo}/pulls/${target.number}`,
          {
            headers: {
              Accept: "application/vnd.github+json",
              ...(token ? { Authorization: "Bearer " + token } : {}),
            },
            // A stalled lookup would hold Promise.all forever; time it out
            // so the scope lands in the catch below as UNKNOWN (spared).
            signal: AbortSignal.timeout(30_000),
          }
        )
        if (response.ok)
          state = pullRequestState(
            await response.json(),
            target.repo,
            target.number
          )
        else fail(target.repo, scope, "HTTP " + response.status)
      } catch (error) {
        fail(target.repo, scope, String(error))
      }
      states.set(scope, state)
    }
  }
  await Promise.all(Array.from({ length: LOOKUP_CONCURRENCY }, worker))
  return { states, failures }
}

function counts(map: Map<string, number>): string {
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join(" ")
}

function report(
  plan: SweepPlan,
  args: Args,
  deleted: number,
  failed: number
): string[] {
  const spared = plan.preview - plan.selected.length
  return [
    `mode=${args.apply ? "apply" : "dry-run"} scope=${args.scope ?? "all"} local_max_age_days=${args.localMaxAgeDays}`,
    `inspected=${plan.inspected} preview=${plan.preview} selected=${plan.selected.length} deleted=${deleted} spared=${spared} failed=${failed}`,
    `spared by reason: ${counts(plan.spared) || "(none)"}`,
    `selected by scope: ${counts(plan.selectedByScope) || "(none)"}`,
    `unknown-state scopes (spared): ${plan.unknownScopes.join(" ") || "(none)"}`,
  ]
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const admin = firebaseAdminFromEnv()
  console.log(`preview-account-sweep: project=${admin.projectId}`)
  const users = await listFirebaseUsers(admin)
  const scopes = scopesToResolve(users, args.scope)
  const { states, failures } = await resolveStates(scopes, githubToken())
  for (const [repo, reasons] of failures)
    console.log(
      `::warning::Could not read ${reasons.length} PR state(s) from ${repo}; those scopes are spared (${reasons.slice(0, 5).join(", ")})`
    )
  const plan = planSweep(users, states, {
    now: Date.now(),
    localMaxAgeDays: args.localMaxAgeDays,
    onlyScope: args.scope,
  })

  let deleted = 0
  let failed = 0
  if (args.apply && plan.selected.length > 0) {
    if (plan.selected.length > args.maxDelete)
      throw new Error(
        `Refusing to delete ${plan.selected.length} logins (more than --max-delete ${args.maxDelete}); inspect the dry run first`
      )
    const result = await deleteFirebaseUsers(
      admin,
      plan.selected.map((user) => user.uid)
    )
    deleted = result.deleted
    failed = result.failed.length
    for (const failure of result.failed)
      console.log(`failed to delete ${failure.uid}: ${failure.message}`)
  }

  const lines = report(plan, args, deleted, failed)
  for (const line of lines) console.log(line)
  if (!args.apply && plan.selected.length > 0)
    console.log(
      `dry run: would delete ${plan.selected.length}; rerun with --apply`
    )
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      "### Preview account sweep\n\n```\n" + lines.join("\n") + "\n```\n"
    )
  if (failed > 0) process.exit(1)
}

if (import.meta.main) await main()
